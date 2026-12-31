import db from "@server/services/db";
import { STAGING } from "@server/lib/config";
import { projectLocks, projects, projectShips, projectStats, timeEntries, timeShipSnapshots } from "@server/services/db/schema";
import { and, desc, eq, getTableColumns, gt, isNull, ne, sum } from "drizzle-orm";
import { Hono } from "hono";
import { shipReviewsRoute } from "./reviews";
import type { Env } from "..";
import { getShipTime } from "@server/services/db/helpers/time";
import { internalServerError, messageResponse, missingPermissionsError, notFoundError, successResponse, unauthorizedError } from "@server/lib/responses";
import { describeRoute } from "hono-openapi";
import { NewShipResponseSchema, ProjectShipsResponseSchema, ShipByIdResponseSchema, UserShipsResponseSchema } from "@shared/validation";
import { notifyShipCreate } from "@server/services/slack/notify";
import { eligibleOrReviewer, loggedInAndEligible } from "@server/middleware/auth";
import { HTTPException } from "hono/http-exception";

export const shipsRoute = new Hono<Env>()
	.get(
		"/:id",
		describeRoute({
			responses: {
				200: successResponse(ShipByIdResponseSchema),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError,
				500: internalServerError
			}
		}),
		eligibleOrReviewer,
		async (c) => {
			const logger = c.get("logger")
			const id = c.req.param("id")

			const [ship] = await db.select({
				ship: getTableColumns(projectShips),
				creatorId: projects.creatorId
			}).from(projectShips)
				.where(eq(projectShips.id, id))
				.innerJoin(projects, eq(projects.id, projectShips.projectId))
			if (!ship) {
				return c.json({ message: "Resource not found" }, 404)
			}

			const time = await getShipTime(id, db, { logger })
			if (!time.ok) {
				logger.error({ ship }, "Could not get time for ship")
				return c.json({ message: "Something went wrong" }, 500)
			}

			return c.json({ ship: { ...ship.ship, timeShipped: time.data.timeSpent } }, 200)
		})

	.get(
		"/",
		describeRoute({
			responses: {
				200: successResponse(UserShipsResponseSchema),
				401: unauthorizedError,
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")

			const ships = await db
				.select({ ...getTableColumns(projectShips), projectName: projects.name })
				.from(projectShips)
				.innerJoin(projects, eq(projects.id, projectShips.projectId))
				.where(eq(projects.creatorId, user.id))

			return c.json({ ships }, 200)
		}
	)
	.route("/:id/reviews", shipReviewsRoute)



export const projectShipRoute = new Hono<Env>()
	.post(
		"/",
		describeRoute({
			responses: {
				200: successResponse(NewShipResponseSchema),
				400: messageResponse("Bad request", ["Bad request", "This project has other unfinished ships", "Hackatime account needs to be linked!", "You need to have time logged to ship", "Project banner for ship required"]),
				401: unauthorizedError,
				403: messageResponse("Missing permissions", ["Project locked.", "Forbidden"]),
				404: notFoundError,
				500: internalServerError
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")

			const id = c.req.param("id")
			if (!id) {
				return c.json({ message: "Bad request" }, 400)
			}

			return await db.transaction(async (tx) => {
				const [project] = await tx
					.select()
					.from(projects)
					.where(eq(projects.id, id))
					.for("update")
				if (!project) {
					throw new HTTPException(404, { message: "Resource not found" })
				} else if (project.creatorId != user.id) {
					throw new HTTPException(403, { message: "Forbidden" })
				} else if (!STAGING && !project.banner) {
					throw new HTTPException(400, { message: "Project banner for ship required" })
				} else if (!project.demoLink) {
					throw new HTTPException(400, { message: "Demo link required for ship" })
				}

				const [lock] = await tx
					.select()
					.from(projectLocks)
					.where(and(
						eq(projectLocks.projectId, id),
						isNull(projectLocks.unlockedAt)
					))
				if (lock) {
					throw new HTTPException(403, { message: "Project locked." })
				}


				const [ongoingShip] = await tx
					.select()
					.from(projectShips)
					.where(and(
						eq(projectShips.projectId, project.id),
						ne(projectShips.state, "failed"),
						ne(projectShips.state, "finished"),
						ne(projectShips.state, "changes-requested"),
					))
					.orderBy(desc(projectShips.createdAt))
					.limit(1)
				if (ongoingShip) {
					throw new HTTPException(400, { message: "This project has other unfinished ships" })
				}

				const [previousAttempt] = await tx.select({ id: projectShips.id, state: projectShips.state })
					.from(projectShips)
					.where(eq(projectShips.projectId, id))
					.orderBy(desc(projectShips.createdAt))
					.limit(1)

				const [lastSuccessfulShip] = await tx
					.select()
					.from(projectShips)
					.where(and(
						eq(projectShips.projectId, project.id),
						eq(projectShips.state, "finished")
					))
					.orderBy(desc(projectShips.createdAt))
					.limit(1)

				const [lastEntry] = await tx
					.select({ id: timeEntries.id })
					.from(timeEntries)
					.where(and(
						eq(timeEntries.projectId, id)))
					.orderBy(desc(timeEntries.createdAt))
					.limit(1)
				if (!lastEntry) {
					throw new HTTPException(400, { message: "You need to have time logged to ship" })
				}

				const [timeSinceLastShip] = await tx
					.select({ duration: sum(timeEntries.duration).mapWith(Number) })
					.from(timeEntries)
					.where(and(
						lastSuccessfulShip ? gt(timeEntries.createdAt, lastSuccessfulShip.createdAt) : undefined,
						eq(timeEntries.projectId, id)))
				if (!timeSinceLastShip || !(timeSinceLastShip?.duration > 0)) {
					throw new HTTPException(400, { message: "You need to have time logged to ship" })
				}



				const [ship] = await tx
					.insert(projectShips)
					.values({
						projectId: id,
						state: "pre-initial",
						createdAt: new Date(),
						previousAttemptId: previousAttempt?.state === "changes-requested" ? previousAttempt.id : null,
					}).returning()
				if (!ship) {
					logger.error({ projectId: id }, "Couldnt create ship")
					throw new HTTPException(500, { message: "Something went wrong" })
				}

				await tx.insert(timeShipSnapshots).values({
					timeEntryId: lastEntry.id,
					shipId: ship.id
				})

				const pStats = await tx.select().from(projectStats).where(eq(projectStats.projectId, id))
				if (pStats.length == 0) {
					await tx.insert(projectStats).values({ projectId: id })
				} else {
					//reset uncertainty -> multiplier instead of full-reset doesn't make sense as projects can only be reshipped once already below threshold and would therefore collapse to roughly the same sigma
					await tx.update(projectStats).set({ sigma: 25 / 3, ordinal: pStats[0]!.mu - 3 * (25 / 3) }).where(eq(projectStats.projectId, id))
				}


				const res = await notifyShipCreate({
					slackUserId: user.slackId,
					projectId: project.id,
					projectName: project.name
				})
				if (!res.ok) {
					logger.warn({ res, shipId: ship.id, userId: user.id }, "could not notify ship creation")
				}

				return c.json({
					ship
				}, 201)
			})
		})
	.get(
		"/",
		describeRoute({
			responses: {
				200: successResponse(ProjectShipsResponseSchema),
				400: messageResponse("Bad request"),
				401: unauthorizedError,
				500: internalServerError
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const logger = c.get("logger")
			const id = c.req.param("id")
			if (!id) {
				return c.json({ message: "Bad request" }, 400)
			}

			const ships = await db
				.select()
				.from(projectShips)
				.where(eq(projectShips.projectId, id))
				.orderBy(desc(projectShips.createdAt))


			try {
				return c.json({
					ships: await Promise.all(ships.map(async (s) => {
						const time = await getShipTime(s.id, db, { logger })
						if (!time.ok) {
							throw new Error(time.error.message)
						}
						return { ...s, timeShipped: time.data.timeSpent }
					}))
				}, 200)
			} catch (e) {
				return c.json({ message: "Something went wrong" }, 500)
			}
		})
	.post(
		"/payout",
		describeRoute({
			responses: {
				400: messageResponse("Currently disabled", ["Currently disabled while we gather data to make payout amounts fair!"]),
				401: unauthorizedError
			}
		}),
		loggedInAndEligible,
		async (c) => {
			return c.json({ message: "Currently disabled while we gather data to make payout amounts fair!" }, 400)
			// const user = c.get("user")
			// const logger = c.get("logger")
			// const id = c.req.param("id")
			// if (!id) {
			// 	return c.json({ message: "Bad request" }, 400)
			// }
			//
			// const [project] = await db
			// 	.select()
			// 	.from(projects)
			// 	.where(eq(projects.id, id))
			// if (!project) {
			// 	return c.json({ message: "Not found" }, 404)
			// } else if (project.creatorId != user.id) {
			// 	return c.json({ message: "Forbidden" }, 403)
			// }
			//
			// const [lock] = await db
			// 	.select()
			// 	.from(projectLocks)
			// 	.where(and(
			// 		eq(projectLocks.projectId, id),
			// 		isNull(projectLocks.unlockedAt)
			// 	))
			// if (lock) {
			// 	return c.json({ message: "Project locked." }, 403)
			//
			// }
			//
			// const [ship] = await db
			// 	.select()
			// 	.from(projectShips)
			// 	.where(
			// 		and(
			// 			eq(projectShips.projectId, id),
			// 			eq(projectShips.state, "pre-payout")
			// 		)
			// 	)
			// if (!ship) {
			// 	return c.json({ message: "No active pre-payout ships found" }, 404)
			// }
			//
			// const [uStats] = await db.select().from(userStats).where(eq(userStats.userId, user.id))
			// if (!uStats) {
			// 	logger.error({ ship, project }, "Couldnt find user stats")
			// 	return c.json({ message: "Something went wrong" }, 500)
			// }
			//
			// return await db.transaction(async (tx) => {
			// 	const [nRes] = await db
			// 		.select({ nFinishedShips: count() })
			// 		.from(projectShips)
			// 		.innerJoin(projects,
			// 			eq(projects.id, projectShips.projectId))
			// 		.where(and(
			// 			eq(projects.creatorId, user.id),
			// 			eq(projectShips.state, "finished")
			// 		))
			// 	if (!nRes) {
			// 		tx.rollback()
			// 		return c.json({ message: "Bad request" }, 400)
			// 	}
			// 	const REQUIRED_VOTES = (nRes.nFinishedShips + 1) * VOTES_FOR_PAYOUT_PER_SHIP
			// 	if (REQUIRED_VOTES > uStats.votesCast) {
			// 		tx.rollback()
			// 		return c.json({ message: "More votes needed to unlock payment" }, 400)
			// 	}
			//
			//
			// 	const [shipRes] = await db
			// 		.update(projectShips)
			// 		.set({ state: bumpStatus("pre-payout") })
			// 		.where(and(
			// 			eq(projectShips.id, ship.id),
			// 			eq(projectShips.state, "pre-payout")
			// 		)).returning()
			// 	if (!shipRes || !shipRes.payout) {
			// 		tx.rollback()
			// 		return c.json({ message: "Bad request" }, 400)
			// 	}
			//
			// 	await db
			// 		.update(users)
			// 		.set({ coins: sql<number>`${users.coins} + ${shipRes.payout}` })
			// 		.where(eq(users.id, user.id))
			//
			// 	return c.json({ message: "Coins awarded", amount: shipRes.payout }, 201)

		})
