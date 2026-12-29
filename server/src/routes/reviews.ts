import { describeRoute, validator as zValidator } from "hono-openapi";
import db from "@server/services/db";
import { projectReviews, projects, projectShips, projectLocks, users } from "@server/services/db/schema";
import { and, asc, eq, getTableColumns, inArray } from "drizzle-orm";
import { NewReviewSchema, LockReviewSchema, PendingShipsResponseSchema, ProjectReviewsResponseSchema, ShipReviewsResponseSchema } from "@shared/validation"
import { Hono } from "hono";
import { bumpStatus } from "@server/lib/ships";
import type { Env } from "..";
import { getCurrentShipTime } from "@server/services/db/helpers/time";
import { internalServerError, messageResponse, missingPermissionsError, notFoundError, successResponse, unauthorizedError } from "@server/lib/responses";
import { notifyReviewAccept, notifyReviewReject } from "@server/services/slack/notify";
import { HTTPException } from "hono/http-exception";
import { loggedInAndEligible, loggedInAsType } from "@server/middleware/auth";
import z from "zod"
import { projectCategoryValues } from "@shared/vars";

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
		loggedInAsType(["admin", "reviewer", "fraud"]),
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
					eq(projectShips.state, "pre-initial"),
					q?.category && q.category.length > 0 ? inArray(projects.category, q.category) : undefined
				))
				.orderBy(asc(projectShips.createdAt))

			type PendingWithTime = typeof pending[number] & { timeShipped: number }
			let pendingWithTime: PendingWithTime[] = []
			for (const ship of pending) {
				const time = await getCurrentShipTime(ship.projects.id, db, { logger })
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
		loggedInAndEligible,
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
			if (project.creatorId != user.id && user.type == "participant") {
				return c.json({ message: "Forbidden" }, 403)
			}

			const { note, ...reviewCols } = getTableColumns(projectReviews)
			const reviews = (await db.select({
				review: {
					...(user.type != "participant" && user.id != project.creatorId ? { note } : {}),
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
		loggedInAndEligible,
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
			} else if (ship.creatorId != user.id && user.type == "participant") {
				return c.json({ message: "Forbidden" }, 403)
			}
			const staff = user.type != "participant" && user.id != ship.creatorId
			const { note, ...reviewCols } = getTableColumns(projectReviews)
			const reviews = await db.select({
				...(staff ? { note } : {}),
				...reviewCols
			}).from(projectReviews).where(eq(projectReviews.shipId, id))

			return c.json({ reviews }, 200)
		})
	.post(
		"/",
		describeRoute({
			responses: {
				201: messageResponse("Success", ["Review created"]),
				400: messageResponse("Bad request"),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError,
				409: messageResponse("Already reviewed")
			}
		}),
		loggedInAndEligible,
		zValidator("json", NewReviewSchema),
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")

			const id = c.req.param("id")
			if (!id) {
				return c.json({ message: "Bad request" }, 400)
			}
			const [res] = await db.select()
				.from(projectShips)
				.where(eq(projectShips.id, id))
				.innerJoin(projects, eq(projects.id, projectShips.projectId))
			if (!res) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (res.project_ships.state != "pre-initial") {
				return c.json({ message: "Bad request" }, 400)
			}
			const staff = user.type != "participant" && res.projects.creatorId != user.id

			if (!staff) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const data = c.req.valid("json")

			const result = await db.transaction(async (tx) => {
				const [claimed] = await tx
					.update(projectShips)
					.set({ state: data.passed ? bumpStatus("pre-initial") : "failed" })
					.where(and(eq(projectShips.id, id), eq(projectShips.state, "pre-initial")))
					.returning({ id: projectShips.id })
				if (!claimed) throw new HTTPException(409, { message: "Already reviewed" })
				await tx.insert(projectReviews).values({ ...data, shipId: id, reviewerId: user.id })
				return claimed
			})

			const [creator] = await db
				.select({ id: users.id, slackId: users.slackId })
				.from(users)
				.where(eq(users.id, res.projects.creatorId))

			if (!creator) {
				logger.warn({ shipId: id, projectId: res.projects.id, creatorId: res.projects.creatorId, reviewerId: user.id }, "creator of reviewed project does not exist")
			} else {

				const b = {
					slackUserId: creator.slackId,
					slackReviewerId: user.slackId,
					comment: data.comment,
					projectId: res.projects.id,
					projectName: res.projects.name
				}
				const nRes = data.passed ? await notifyReviewAccept(b) : await notifyReviewReject(b)

				if (!nRes.ok) {
					logger.warn({ nRes, shipId: result.id, userId: user.id }, "notification review failed")
				}
			}

			return c.json({ message: "Review created" }, 201)

		})
	.post(
		"/lock",
		describeRoute({
			responses: {
				201: messageResponse("Success", ["Project locked"]),
				400: messageResponse("Bad request"),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError,
				409: messageResponse("Already reviewed")
			}
		}),
		loggedInAsType(["admin", "fraud", "reviewer"]),
		zValidator("json", LockReviewSchema),
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")
			const id = c.req.param("id")
			if (!id) {
				return c.json({ message: "Bad request" }, 400)
			}

			const [res] = await db
				.select()
				.from(projectShips)
				.where(eq(projectShips.id, id))
				.innerJoin(projects, eq(projects.id, projectShips.projectId))
			if (!res) {
				return c.json({ message: "Resource not found" }, 404)
			}
			const data = c.req.valid("json")

			await db.transaction(async (tx) => {
				const [bumped] = await tx
					.update(projectShips)
					.set({ state: "failed" })
					.where(and(
						eq(projectShips.id, id),
						eq(projectShips.state, "pre-initial")
					))
					.returning({ id: projectShips.id })
				if (!bumped) throw new HTTPException(409, { message: "Already reviewed" })

				await tx
					.insert(projectReviews)
					.values({ ...data, passed: false, shipId: bumped.id, reviewerId: user.id })

				await tx.insert(projectLocks)
					.values({ projectId: res.projects.id, shipId: id })

				return bumped
			})

			const [creator] = await db
				.select({ id: users.id, slackId: users.slackId })
				.from(users)
				.where(eq(users.id, res.projects.creatorId))
			if (!creator) {
				logger.warn({ shipId: id, projectId: res.projects.id, creatorId: res.projects.creatorId, reviewerId: user.id }, "creator of now locked project does not exist")
			} else {
				const nRes = await notifyReviewReject({
					slackUserId: creator.slackId,
					slackReviewerId: user.slackId,
					comment: data.comment,
					projectId: res.projects.id,
					projectName: res.projects.name
				})

				if (!nRes.ok) {
					logger.warn({ res: nRes, shipId: id, projectId: res.projects.id, reviewerId: user.id, creatorId: creator.id }, "notification review reject on lock failed")

				}
			}

			return c.json({ message: "Project locked" }, 201)
		})
