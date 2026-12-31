import { describeRoute, validator as zValidator } from "hono-openapi";
import db from "@server/services/db";
import { projectReviews, projects, projectShips, projectLocks, users, reviewFixes, reviewFixVerifications, reviewHours, reviewDrafts, reviewT1Decisions, reviewT2Decisions, externalFraudReviews, projectStats, devlogs, devlogAttachments } from "@server/services/db/schema";
import { and, asc, desc, eq, getTableColumns, inArray, ne } from "drizzle-orm";
import { calculateExtraDeflation, T1DecisionSchema, T2DecisionSchema, ReviewDraftWriteSchema, LockReviewSchema, type T1Decision, PendingShipsResponseSchema, ProjectReviewsResponseSchema, ShipReviewsResponseSchema } from "@shared/validation"
import { Hono } from "hono";
import { bumpStatus } from "@server/lib/ships";
import type { Env } from "..";
import { getShipTime } from "@server/services/db/helpers/time";
import { internalServerError, messageResponse, missingPermissionsError, notFoundError, successResponse, unauthorizedError } from "@server/lib/responses";
import { notifyReviewAccept, notifyReviewReject } from "@server/services/slack/notify";
import { HTTPException } from "hono/http-exception";
import { hasStaffPermission, eligibleOrReviewer, requireStaff } from "@server/middleware/auth";
import z from "zod"
import { projectCategoryValues } from "@shared/vars";

import { getReviewFixes, getReviewHours, prepareReviewHours } from "@server/services/db/helpers/reviews";
import { calculateFinalSeconds, getAiDeduction } from "@server/lib/review-hours";
import { calculatePayout } from "@server/lib/voting";

import { hasPermission, reviewPermissions } from "@shared/staff"
const staleReview = () => new HTTPException(409, { message: "This review has already been decided or changed. Reload the ship." })

async function submitT1Review(id: string, reviewerId: string, data: Omit<T1Decision, "revision">, revision?: number) {
	await db.transaction(async tx => {
		const [row] = await tx.select().from(projectShips)
			.innerJoin(projects, eq(projects.id, projectShips.projectId))
			.where(eq(projectShips.id, id)).for("update", { of: projectShips })
		if (!row) throw new HTTPException(404, { message: "Ship not found." })
		if (row.projects.creatorId === reviewerId) throw new HTTPException(403, { message: "Forbidden" })
		const ship = row.project_ships
		if (ship.state !== "pre-initial" || (revision !== undefined && ship.reviewRevision !== revision)) throw staleReview()
		const hours = await getReviewHours(id, ship.reviewRevision, tx)
		if (!hours) throw staleReview()

		const approving = data.decision === "approve"
		const outstanding = (await getReviewFixes(ship, tx)).filter(fix => !fix.verifications.length)
		const verified = new Set(data.verifiedFixIds)
		if ([...verified].some(fixId => !outstanding.some(fix => fix.id === fixId))) throw staleReview()
		if (approving && outstanding.some(fix => !verified.has(fix.id))) {
			throw new HTTPException(400, { message: "Verify every outstanding fix before approving." })
		}
		const aiDeductionSeconds = approving && data.deflateAi
			? getAiDeduction(hours.claimedSeconds, hours.aiSeconds) : 0
		const remaining = calculateFinalSeconds(hours.claimedSeconds, aiDeductionSeconds, hours.fraudDeductionSeconds, 0, hours.otherDeductionSeconds)
		const extraDeflationPercent = approving ? data.extraDeflationPercent : 0
		const reviewerDeductionSeconds = calculateExtraDeflation(remaining, extraDeflationPercent)
		await tx.insert(reviewT1Decisions).values({
			shipId: id, revision: ship.reviewRevision, reviewerId,
			content: {
				...data,
				revision: ship.reviewRevision,
				justification: approving ? data.justification : "",
				fixes: data.decision === "request-changes" ? data.fixes : [],
				deflateAi: approving && data.deflateAi,
				extraDeflationPercent,
				extraDeflationSeconds: reviewerDeductionSeconds,
				deflationReason: extraDeflationPercent ? data.deflationReason : "",
			},
		})
		await tx.update(reviewHours).set({
			justification: approving ? data.justification : "",
			aiDeductionSeconds, reviewerDeductionSeconds, overlapSeconds: 0, finalSeconds: null,
		}).where(and(eq(reviewHours.shipId, id), eq(reviewHours.revision, ship.reviewRevision)))
		await tx.update(projectShips).set({ state: bumpStatus("pre-initial") }).where(eq(projectShips.id, id))
	})
}

export const reviewsRoute = new Hono<Env>()
	.get(
		"/pending",
		describeRoute({
			responses: {
				401: unauthorizedError,
				403: missingPermissionsError,
				500: internalServerError,
				200: successResponse(PendingShipsResponseSchema)
			}
		}),
		requireStaff(...reviewPermissions),
		zValidator("query", z.object({
			category: z.union([
				z.enum(projectCategoryValues),
				z.array(z.enum(projectCategoryValues))
			]).transform(value => typeof value === "string" ? [value] : value).optional()
		}).optional()),
		async (c) => {
			const logger = c.get("logger")

			const q = c.req.valid("query")

			const pending = await db
				.select()
				.from(projectShips)
				.innerJoin(projects, eq(projectShips.projectId, projects.id))
				.where(and(
					inArray(projectShips.state, [...(hasPermission(c.get("staffGrants"), "review_t1") ? ["pre-initial" as const] : []), ...(hasPermission(c.get("staffGrants"), "review_t2") ? ["pre-t2" as const] : [])]),
					ne(projects.creatorId, c.get("user").id),
					q?.category && q.category.length > 0 ? inArray(projects.category, q.category) : undefined
				))
				.orderBy(asc(projectShips.createdAt))

			type PendingWithTime = typeof pending[number] & { timeShipped: number }
			let pendingWithTime: PendingWithTime[] = []
			for (const ship of pending) {
				const time = await getShipTime(ship.project_ships.id, db, { logger })
				if (!time.ok) {
					logger.error({ project: ship.projects, ship: ship.project_ships, timeErr: time.error }, "Could not get time of current ship for pending reviews")
					return c.json({ message: "Something went wrong" }, 500)
				}

				pendingWithTime.push({ ...ship, timeShipped: time.data.timeSpent })
			}

			return c.json({
				pendingProjects: pendingWithTime
			}, 200)
		})
export const projectReviewsRoute = new Hono<Env>()
	.get(
		"/",
		describeRoute({
			responses: {
				400: messageResponse("Bad request"),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError,
				200: successResponse(ProjectReviewsResponseSchema)
			}
		}),
		eligibleOrReviewer,
		async (c) => {
			const user = c.get("user")
			const id = c.req.param("id")
			if (!id) {
				return c.json({ message: "Bad request" }, 400)
			}

			const [project] = await db.select().from(projects).where(eq(projects.id, id))
			if (!project) {
				return c.json({ message: "Resource not found" }, 404)
			}
			const staff = user.id !== project.creatorId && await hasStaffPermission(user, ...reviewPermissions)
			if (project.creatorId != user.id && !staff) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const { note, ...reviewCols } = getTableColumns(projectReviews)
			const reviews = (await db.select({
				review: {
					...(staff ? { note } : {}),
					...reviewCols
				}
			}).from(projectShips)
				.where(eq(projectShips.projectId, id))
				.leftJoin(projectReviews, eq(projectReviews.shipId, projectShips.id)))
				.map(r => r.review)
				.filter((r): r is NonNullable<typeof r> => r !== null);

			return c.json({ reviews: (reviews as (typeof projectReviews.$inferSelect)[]) }, 200)
		})

export const shipReviewsRoute = new Hono<Env>()
	.get(
		"/",
		describeRoute({
			responses: {
				200: successResponse(ShipReviewsResponseSchema),
				400: messageResponse("Bad request"),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError
			}
		}),
		eligibleOrReviewer,
		async (c) => {
			const user = c.get("user")
			const id = c.req.param("id")
			if (!id) {
				return c.json({ message: "Bad request" }, 400)
			}
			const [ship] = await db.select({
				ship: getTableColumns(projectShips),
				creatorId: projects.creatorId
			}).from(projectShips).where(eq(projectShips.id, id)).innerJoin(projects, eq(projects.id, projectShips.projectId))
			if (!ship) {
				return c.json({ message: "Resource not found" }, 404)
			}
			const staff = user.id !== ship.creatorId && await hasStaffPermission(user, ...reviewPermissions)
			if (ship.creatorId != user.id && !staff) {
				return c.json({ message: "Forbidden" }, 403)
			}
			const { note, ...reviewCols } = getTableColumns(projectReviews)
			const reviews = await db.select({
				...(staff ? { note } : {}),
				...reviewCols
			}).from(projectReviews).where(eq(projectReviews.shipId, id))

			return c.json({ state: ship.ship.state, reviews, fixes: await getReviewFixes(ship.ship, db) }, 200)
		})
	.get("/workspace", requireStaff(...reviewPermissions), async (c) => {
		const id = c.req.param("id")
		if (!z.uuid().safeParse(id).success || !id) return c.json({ message: "Ship not found." }, 404)
		const [row] = await db.select().from(projectShips)
			.innerJoin(projects, eq(projects.id, projectShips.projectId)).where(eq(projectShips.id, id))
		if (!row) return c.json({ message: "Ship not found." }, 404)
		const { project_ships: ship, projects: project } = row
		const user = c.get("user")
		if (project.creatorId === user.id) return c.json({ message: "You cannot review your own ship." }, 403)
		const stage: "t1" | "t2" = ship.state === "pre-t2" ? "t2" : "t1"
		if (!hasPermission(c.get("staffGrants"), stage === "t2" ? "review_t2" : "review_t1")) {
			return c.json({ message: "This review permission is required." }, 403)
		}
		const canDecide = ship.state === "pre-initial" || ship.state === "pre-t2"
		const [hours, fixes, drafts, t2History, fraud, t1Reviews] = await Promise.all([
			canDecide ? prepareReviewHours(ship, project) : getReviewHours(id, ship.reviewRevision, db),
			getReviewFixes(ship, db),
			db.select().from(reviewDrafts).where(and(
				eq(reviewDrafts.shipId, id), eq(reviewDrafts.stage, stage),
				eq(reviewDrafts.reviewerId, user.id), eq(reviewDrafts.revision, ship.reviewRevision),
			)),
			db.select().from(reviewT2Decisions).where(eq(reviewT2Decisions.shipId, id)).orderBy(desc(reviewT2Decisions.revision)),
			db.select({ passed: externalFraudReviews.passed, finishedAt: externalFraudReviews.finishedAt })
				.from(externalFraudReviews).where(eq(externalFraudReviews.shipId, id)),
			db.select({ ...getTableColumns(reviewT1Decisions), reviewerName: users.nickname })
				.from(reviewT1Decisions).innerJoin(users, eq(users.id, reviewT1Decisions.reviewerId))
				.where(eq(reviewT1Decisions.shipId, id)).orderBy(desc(reviewT1Decisions.revision)),
		])
		const logIds = hours?.evidence.devlogIds ?? []
		const logs = !logIds.length ? [] : await db.select().from(devlogs)
			.where(and(eq(devlogs.projectId, project.id), inArray(devlogs.id, logIds))).orderBy(asc(devlogs.createdAt))
		const attachments = !logIds.length ? [] : await db.select().from(devlogAttachments)
			.where(inArray(devlogAttachments.devlogId, logIds))
		return c.json({
			hours: hours && ship.state === "pre-initial"
				? { ...hours, aiDeductionSeconds: getAiDeduction(hours.claimedSeconds, hours.aiSeconds) }
				: hours,
			fixes, stage, canDecide, t2History, t1Review: t1Reviews[0] ?? null, fraud: fraud[0] ?? null, draft: drafts[0]?.content ?? null,
			logs: logs.map(log => ({ ...log, attachments: attachments.filter(attachment => attachment.devlogId === log.id) })),
		}, 200)
	})
	.put("/draft", requireStaff(...reviewPermissions), zValidator("json", ReviewDraftWriteSchema), async (c) => {
		const id = c.req.param("id")
		if (!id || !z.uuid().safeParse(id).success) return c.json({ message: "Ship not found." }, 404)
		const user = c.get("user")
		const data = c.req.valid("json")
		if (!hasPermission(c.get("staffGrants"), data.stage === "t2" ? "review_t2" : "review_t1")) return c.json({ message: "This review permission is required." }, 403)
		await db.transaction(async tx => {
			const [row] = await tx.select().from(projectShips)
				.innerJoin(projects, eq(projects.id, projectShips.projectId)).where(eq(projectShips.id, id))
				.for("update", { of: projectShips })
			if (!row || row.projects.creatorId === user.id) throw new HTTPException(403, { message: "Forbidden" })
			const state = data.stage === "t1" ? "pre-initial" : "pre-t2"
			if (row.project_ships.state !== state || row.project_ships.reviewRevision !== data.revision) throw staleReview()
			await tx.insert(reviewDrafts).values({
				shipId: id, reviewerId: user.id, ...data,
			}).onConflictDoUpdate({
				target: [reviewDrafts.shipId, reviewDrafts.stage, reviewDrafts.reviewerId],
				set: { content: data.content, revision: data.revision, updatedAt: new Date() },
			})
		})
		return c.json({ message: "Draft saved." }, 200)
	})
	.post("/t2", requireStaff("review_t2"), zValidator("json", T2DecisionSchema), async (c) => {
		const id = c.req.param("id")
		if (!id || !z.uuid().safeParse(id).success) return c.json({ message: "Ship not found." }, 404)
		const user = c.get("user")
		const data = c.req.valid("json")
		const notification = await db.transaction(async tx => {
			const [fraud] = await tx.select().from(externalFraudReviews)
				.where(eq(externalFraudReviews.shipId, id)).for("update")
			const [row] = await tx.select().from(projectShips)
				.innerJoin(projects, eq(projects.id, projectShips.projectId))
				.where(eq(projectShips.id, id)).for("update", { of: projectShips })
			if (!row || row.projects.creatorId === user.id) throw new HTTPException(403, { message: "Forbidden" })
			const ship = row.project_ships
			if (ship.state !== "pre-t2" || ship.reviewRevision !== data.revision) throw staleReview()
			const hours = await getReviewHours(id, data.revision, tx)
			if (!hours) throw staleReview()
			const [pending] = await tx.select().from(reviewT1Decisions)
				.where(and(eq(reviewT1Decisions.shipId, id), eq(reviewT1Decisions.revision, data.revision)))
			if (!pending && !fraud?.passed) throw staleReview()

			if (data.decision === "return-to-queue") {
				await tx.insert(reviewT2Decisions).values({
					shipId: id, revision: data.revision, adminId: user.id, decision: "request-changes",
					reason: data.reason, returnedToQueue: true,
				})
				const revision = data.revision + 1
				await tx.insert(reviewHours).values({
					...hours, revision, justification: "", aiDeductionSeconds: getAiDeduction(hours.claimedSeconds, hours.aiSeconds),
					reviewerDeductionSeconds: 0, overlapSeconds: 0, finalSeconds: null,
				})
				await tx.update(projectShips).set({ state: "pre-initial", reviewRevision: revision, payout: null })
					.where(eq(projectShips.id, id))
				return null
			}

			const submitted = pending?.content
			if (pending?.reviewerId === user.id && submitted?.lockProject) {
				throw new HTTPException(403, { message: "A different T2 reviewer must approve a project lock." })
			}
			const acceptsHours = !submitted || submitted.decision === "approve"
			const releasesPayout = acceptsHours && fraud?.passed === true
			if (releasesPayout && hours.aiSeconds === null && (!data.confirmedMissingAi || !data.reason)) {
				throw new HTTPException(400, { message: "Address and confirm the unavailable AI breakdown before releasing payout." })
			}
			if (releasesPayout && data.overlapSeconds > Math.min(hours.aiDeductionSeconds ?? 0, hours.fraudDeductionSeconds)) {
				throw new HTTPException(400, { message: "Overlap exceeds the recorded deductions." })
			}

			if (pending && submitted) {
				const record = {
					decision: submitted.decision, passed: acceptsHours, comment: submitted.comment,
					note: submitted.note ?? null, reviewerId: pending.reviewerId, createdAt: pending.createdAt,
				}
				await tx.insert(projectReviews).values({ ...record, shipId: id })
					.onConflictDoUpdate({ target: projectReviews.shipId, set: record })
				const verified = [...new Set(submitted.verifiedFixIds)]
				if (verified.length) {
					await tx.insert(reviewFixVerifications)
						.values(verified.map(fixId => ({ fixId, attemptId: id }))).onConflictDoNothing()
				}
				if (submitted.decision === "request-changes") {
					await tx.insert(reviewFixes).values(submitted.fixes
						.map((description, position) => ({ description, position, reviewShipId: id })))
				}
				if (submitted.decision === "reject" && submitted.lockProject) {
					await tx.insert(projectLocks).values({ projectId: ship.projectId, shipId: id }).onConflictDoNothing()
				}
			}

			const overlapSeconds = releasesPayout ? data.overlapSeconds : 0
			const finalSeconds = releasesPayout ? calculateFinalSeconds(
				hours.claimedSeconds, hours.aiDeductionSeconds, hours.fraudDeductionSeconds,
				overlapSeconds, hours.otherDeductionSeconds + hours.reviewerDeductionSeconds,
			) : null
			let payoutOrdinal: number | null = null
			if (releasesPayout) {
				const [stats] = await tx.select({ ordinal: projectStats.ordinal }).from(projectStats)
					.where(eq(projectStats.projectId, ship.projectId))
				if (!stats) throw new HTTPException(409, { message: "Voting results are unavailable." })
				payoutOrdinal = stats.ordinal
			}
			const payout = payoutOrdinal === null || finalSeconds === null ? null : calculatePayout(payoutOrdinal, 0, finalSeconds)
			await tx.insert(reviewT2Decisions).values({
				shipId: id, revision: data.revision, adminId: user.id, decision: "approve", reason: data.reason,
				payoutOrdinal, payout, confirmedMissingAi: releasesPayout && hours.aiSeconds === null && data.confirmedMissingAi,
			})
			await tx.update(reviewHours).set({ overlapSeconds, finalSeconds })
				.where(and(eq(reviewHours.shipId, id), eq(reviewHours.revision, data.revision)))
			const state = !acceptsHours ? (submitted?.decision === "request-changes" ? "changes-requested" : "failed")
				: releasesPayout ? "pre-payout" : fraud ? "pre-fraud" : "voting"
			await tx.update(projectShips).set({ state, payout }).where(eq(projectShips.id, id))

			if (!pending || !submitted || submitted.decision === "request-changes" || fraud) return null
			const [creator, reviewer] = await tx.select({ id: users.id, slackId: users.slackId }).from(users)
				.where(inArray(users.id, [row.projects.creatorId, pending.reviewerId]))
				.then(matches => [matches.find(match => match.id === row.projects.creatorId), matches.find(match => match.id === pending.reviewerId)])
			if (!creator || !reviewer) return null
			return {
				approved: acceptsHours,
				slackUserId: creator.slackId, slackReviewerId: reviewer.slackId, comment: submitted.comment,
				projectId: row.projects.id, projectName: row.projects.name,
			}
		})
		if (notification) {
			const result = await (notification.approved ? notifyReviewAccept(notification) : notifyReviewReject(notification))
			if (!result.ok) c.get("logger").warn({ shipId: id, adminId: user.id }, "review notification failed")
		}
		return c.json({ message: data.decision === "approve" ? "Admin approval recorded." : "Returned to the review queue." }, 201)
	})
	.post("/", requireStaff("review_t1"), zValidator("json", T1DecisionSchema), async (c) => {
		const id = c.req.param("id")
		if (!id || !z.uuid().safeParse(id).success) return c.json({ message: "Ship not found." }, 404)
		const { revision, ...decision } = c.req.valid("json")
		await submitT1Review(id, c.get("user").id, decision, revision)
		return c.json({ message: "Review sent to admin T2." }, 201)
	})
	.post("/lock", requireStaff("review_t1"), zValidator("json", LockReviewSchema), async (c) => {
		const id = c.req.param("id")
		if (!id || !z.uuid().safeParse(id).success) return c.json({ message: "Ship not found." }, 404)
		await submitT1Review(id, c.get("user").id, {
			...c.req.valid("json"), decision: "reject", lockProject: true, justification: "",
			fixes: [], verifiedFixIds: [], deflateAi: false, extraDeflationPercent: 0, deflationReason: "",
		})
		return c.json({ message: "Rejection and lock sent to admin T2." }, 201)
	})
