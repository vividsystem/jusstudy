import { validator } from "hono-openapi";
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { ENV } from "@server/lib/config";
import z from "zod"
import type { Env } from "@server/index";
import db from "@server/services/db";
import { externalFraudReviews, projectLocks, projects, projectShips, shopOrders, users } from "@server/services/db/schema";
import { and, eq, isNull, lt, notInArray, or } from "drizzle-orm";
import { bumpStatus } from "@server/lib/ships";

const TOLERANCE_SECONDS = 300

const reviewFields = z.object({})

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
			const expected =
				'sha256=' + createHmac('sha256', ENV.FRAUD_SIGNING_SECRET).update(`${timestamp}.${c.req.raw.body}`).digest('hex')
			const a = Buffer.from(expected)
			const b = Buffer.from(signature)
			if (a.length !== b.length || !timingSafeEqual(a, b)) return c.json({ message: "Bad request" }, 400)

			const payload = c.req.valid("json")
			if (payload.event === "ping") {
				logger.info({ sentAt: payload.sentAt }, "Pinged by fraud tooling")
				return c.json({ message: "Pong!" }, 200)
			}

			if (payload.event === "outcome.set") {
				const finishedAt = new Date(payload.outcome.reviewedAt)
				const [externalRecord] = await db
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

				const [ship] = await db
					.update(projectShips)
					.set({ state: externalRecord.passed ? bumpStatus("pre-fraud") : "failed" })
					.where(and(
						eq(projectShips.id, externalRecord.shipId),
						eq(projectShips.state, "pre-fraud")
					)).returning()
				if (!ship) {
					logger.error({ shipId: externalRecord.shipId, payload }, "Ship state mismatch in fraud webhook")
					return c.json({ message: "Something went wrong" }, 500)
				}

				if (!externalRecord.passed) {
					await db
						.insert(projectLocks)
						.values({ shipId: externalRecord.shipId, projectId: ship.projectId })

					const [creator] = await db.select({ id: projects.creatorId }).from(projects).where(eq(projects.id, ship.projectId))
					if (!creator) {
						logger.error({ shipId: externalRecord.shipId, projectId: ship.projectId, payload }, "Could not find project creator on failed fraud review")
						return c.json({ message: "Something went wrong" }, 500)
					}
					await db
						.update(users)
						.set({ banned: true, yswsEligible: false })
						.where(eq(users.id, creator.id))

					await db
						.delete(shopOrders)
						.where(eq(shopOrders.userId, creator.id))
				}


				return c.json({ message: "Success" }, 200)
			}

			const clearedAt = new Date(payload.clearedAt)
			const [externalRecord] = await db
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

			const [ship] = await db
				.select()
				.from(projectShips)
				.where(eq(projectShips.id, externalRecord.shipId))
			if (!ship) {
				logger.error({ externalRecord, payload }, "Could not get ship on outcome clear")
				return c.json({ message: "Something went wrong" }, 500)
			}

			await db
				.update(projectShips)
				.set({ state: "failed" })
				.where(and(
					eq(projectShips.projectId, ship.projectId),
					notInArray(projectShips.state, ["failed", "finished"])
				))

			await db
				.update(projectShips)
				.set({ state: "pre-fraud" })
				.where(eq(projectShips.id, ship.id))

			return c.json({ message: "Success" }, 200)
		})

export default robertIntegrationRoute;
