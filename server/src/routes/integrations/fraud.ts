import { validator } from "hono-openapi";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { ENV } from "@server/lib/config";
import z from "zod"
import type { Env } from "@server/index";
import db from "@server/services/db";
import { externalFraudReviews, projectLocks, projects, projectShips, projectStats, shopOrders, timeCorrections, timeEntries, users } from "@server/services/db/schema";
import { and, desc, eq, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { bumpStatus } from "@server/lib/ships";
import { HTTPException } from "hono/http-exception";
import { getShipTime } from "@server/services/db/helpers/time";
import { calculatePayout } from "@server/lib/voting";

const TOLERANCE_SECONDS = 300

const reviewFields = z.object({
	deflateHours: z.number().nonnegative(),
	deflationReason: z.string()
})

const baseOutcomeSchema = z.object({
	deliveryId: z.uuid(),
	eventId: z.string().nonempty(),
	projectId: z.uuid(),
	projectName: z.string(),
	submitter: z.object({
		profileId: z.uuid(),
		slackId: z.string().nullable(),
		hackatimeId: z.number().nullable()
	}),
})
const outcomeSetSchema = baseOutcomeSchema.extend({
	event: z.literal("outcome.set"),
	outcome: z.object({
		status: z.enum(["approved", "rejected"]),
		reason: z.string(),
		trustScore: z.number(),
		reviewedAt: z.iso.datetime(),
		reviewerName: z.string().nullable(),
		reviewFields: reviewFields
	})
})

const outcomeClearedSchema = baseOutcomeSchema.extend({
	event: z.literal("outcome.cleared"),
	previousStatus: z.enum(["approved", "rejected"]),
	clearedAt: z.iso.datetime(),
})

const pingSchema = z.object({
	event: z.literal("ping"),
	deliveryId: z.uuid(),
	eventId: z.string(),
	sentAt: z.iso.datetime()

})

const robertIntegrationRoute = new Hono<Env>()
	.post("/webhook",
		validator("json", z.discriminatedUnion("event", [pingSchema, outcomeClearedSchema, outcomeSetSchema])),
		async (c) => {
			const logger = c.get("logger")
			const timestamp = c.req.header("X-Robert-Timestamp")
			const signature = c.req.header("X-Robert-Signature")
			if (!timestamp || !signature) return c.json({ message: "Unauthenticated" }, 401)
			const nowSeconds = Date.now() / 1000
			if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return c.json({ message: "Unauthenticated" }, 401)
			const textBody = await c.req.text()
			const expected =
				'sha256=' + createHmac('sha256', ENV.FRAUD_SIGNING_SECRET).update(`${timestamp}.${textBody}`).digest('hex')
			const a = Buffer.from(expected)
			const b = Buffer.from(signature)
			if (a.length !== b.length || !timingSafeEqual(a, b)) return c.json({ message: "Bad request" }, 401)

			const payload = c.req.valid("json")
			if (payload.event === "ping") {
				logger.info({ sentAt: payload.sentAt }, "Pinged by fraud tooling")
				return c.json({ message: "Pong!" }, 200)
			}

			return await db.transaction(async (tx) => {
				if (payload.event === "outcome.set") {
					const finishedAt = new Date(payload.outcome.reviewedAt)
					const [externalRecord] = await tx
						.update(externalFraudReviews)
						.set({
							finishedAt: finishedAt,
							passed: payload.outcome.status === "approved",
							confidence: payload.outcome.trustScore
						})
						.where(and(
							eq(externalFraudReviews.externalProjectId, payload.projectId),
							or(
								lt(externalFraudReviews.finishedAt, finishedAt),
								and(
									or(
										lt(externalFraudReviews.lastClearedAt, finishedAt),
										isNull(externalFraudReviews.lastClearedAt)
									),
									isNull(externalFraudReviews.finishedAt)
								)
							)
						)).returning()
					if (!externalRecord) return c.json({ message: "Outdated" }, 200)


					const [ship] = await tx
						.update(projectShips)
						.set({ state: externalRecord.passed ? bumpStatus("pre-fraud") : "failed" })
						.where(and(
							eq(projectShips.id, externalRecord.shipId),
							eq(projectShips.state, "pre-fraud")
						)).returning()
					if (!ship) {
						logger.error({ shipId: externalRecord.shipId, payload }, "Ship state mismatch in fraud webhook")
						throw new HTTPException(500, { message: "Something went wrong" })
					}

					const [creator] = await tx
						.select({ id: users.id, slackId: users.slackId })
						.from(users)
						.innerJoin(projects, eq(projects.creatorId, users.id))
						.where(eq(projects.id, ship.projectId))
					if (!creator) {
						logger.error({ shipId: externalRecord.shipId, projectId: ship.projectId, payload }, "Could not find project creator on failed fraud review")
						throw new HTTPException(500, { message: "Something went wrong" })
					}


					if (payload.outcome.reviewFields.deflateHours > 0) {
						const [lastEntry] = await tx.select().from(timeEntries)
							.where(
								eq(timeEntries.projectId, ship.projectId),
							)
							.orderBy(desc(timeEntries.createdAt))
							.limit(1)
						if (!lastEntry) {
							logger.error({ ship, payload }, "Cannot get last entry in fraud webhook")
							throw new HTTPException(500, { message: "Something went wrong" })
						}

						const deflateSeconds = Math.round((-3600) * payload.outcome.reviewFields.deflateHours)

						const [entry] = await tx
							.insert(timeEntries)
							.values({
								type: "manual",
								duration: deflateSeconds,
								projectId: ship.projectId,
								timeAnchor: lastEntry.timeAnchor,
							}).returning()
						if (!entry) {
							logger.error({ creator, projectId: ship.projectId, payload }, "Could not insert time entry in fraud webhook")
							throw new HTTPException(500, { message: "Something went wrong" })
						}
						await tx
							.insert(timeCorrections)
							.values({
								timeEntryId: entry.id,
								externalFraudCorrection: true,
								shipId: ship.id,
								reason: payload.outcome.reviewFields.deflationReason,
							})

						await tx
							.update(projects)
							.set({
								totalTime: sql<number>`${projects.totalTime} - ${deflateSeconds}`
							})
							.from(timeEntries)
							.where(and(
								eq(projects.id, ship.projectId),
								eq(timeEntries.projectId, ship.projectId)
							)).returning()

						const [pStats] = await tx.select().from(projectStats).where(eq(projectStats.projectId, ship.projectId))
						if (!pStats) {
							logger.error({ ship }, "Could not get project stats in fraud integration")
							throw new HTTPException(500, { message: "Something went wrong" })
						}

						const t = await getShipTime(ship.id, tx)
						if (!t.ok) throw new HTTPException()

						const newPayout = calculatePayout(pStats.ordinal, 0, t.data.timeSpent)

						await tx
							.update(projectShips)
							.set({ payout: newPayout })
							.where(eq(projectShips.id, ship.id))
					}

					if (!externalRecord.passed) {
						await tx
							.insert(projectLocks)
							.values({ shipId: externalRecord.shipId, projectId: ship.projectId })
							.onConflictDoNothing()

						await tx
							.update(users)
							.set({ banned: true, yswsEligible: false, type: "participant" })
							.where(eq(users.id, creator.id))

						await tx
							.delete(shopOrders)
							.where(and(
								eq(shopOrders.userId, creator.id),
								isNull(shopOrders.fulfilledAt)
							))
					}


					return c.json({ message: "Success" }, 200)
				}

				const clearedAt = new Date(payload.clearedAt)
				const [externalRecord] = await tx
					.update(externalFraudReviews)
					.set({
						finishedAt: null,
						passed: null,
						confidence: null,
						lastClearedAt: clearedAt
					})
					.where(and(
						eq(externalFraudReviews.externalProjectId, payload.projectId),
						or(
							lt(externalFraudReviews.finishedAt, clearedAt),
							and(
								or(
									lt(externalFraudReviews.lastClearedAt, clearedAt),
									isNull(externalFraudReviews.lastClearedAt)
								),
								isNull(externalFraudReviews.finishedAt)
							)

						)
					)).returning()
				if (!externalRecord) return c.json({ message: "Outdated" }, 200)

				const [ship] = await tx
					.select()
					.from(projectShips)
					.where(eq(projectShips.id, externalRecord.shipId))
				if (!ship) {
					logger.error({ externalRecord, payload }, "Could not get ship on outcome clear")
					throw new HTTPException(500, { message: "Something went wrong" })
				}

				await tx
					.update(projectShips)
					.set({ state: "failed" })
					.where(and(
						eq(projectShips.projectId, ship.projectId),
						notInArray(projectShips.state, ["failed", "finished"])
					))

				await tx
					.update(projectShips)
					.set({ state: "pre-fraud" })
					.where(eq(projectShips.id, ship.id))

				return c.json({ message: "Success" }, 200)
			})
		})

export default robertIntegrationRoute;
