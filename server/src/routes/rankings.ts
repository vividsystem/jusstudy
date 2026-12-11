import db from "@server/services/db";
import { projectLocks, projects, projectStats, users } from "@server/services/db/schema";
import { and, avg, count, desc, eq, getTableColumns, isNull, ne, notExists, sql, sum } from "drizzle-orm";
import { Hono } from "hono";
import type { Env } from "..";
import { successResponse, unauthorizedError } from "@server/lib/responses";
import { RankingProjectsResponseSchema, RankingUsersResponseSchema } from "@shared/validation"
import { describeRoute } from "hono-openapi";
import { loggedInAndEligible } from "@server/middleware/auth";

export const rankingsRoute = new Hono<Env>()
	.get(
		"/projects",
		describeRoute({
			responses: {
				401: unauthorizedError,
				200: successResponse(RankingProjectsResponseSchema)
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const projectCols = getTableColumns(projects)
			const res = await db.select({
				...projectCols,
				mu: projectStats.mu,
				sigma: projectStats.sigma,
				ordinal: projectStats.ordinal,
				matchups: projectStats.matchups,
				creator: {
					id: users.id,
					name: users.nickname,
					avatar: users.image
				}
			}).from(projects)
				.innerJoin(projectStats, eq(projectStats.projectId, projects.id))
				.innerJoin(users, eq(projects.creatorId, users.id))
				.where(and(
					ne(projectStats.matchups, 0),
					eq(users.banned, false),
					notExists(db
						.select({ projectId: projectLocks.projectId })
						.from(projectLocks)
						.where(and(eq(projects.id, projectLocks.projectId), isNull(projectLocks.unlockedAt)))
					)
				))
				.orderBy(desc(projectStats.ordinal)).limit(50)


			return c.json({
				ranking: res.map((res, i) => ({ ...res, position: i + 1 }))
			}, 200)

		})
	.get(
		"/users",
		describeRoute({
			responses: {
				401: unauthorizedError,
				200: successResponse(RankingUsersResponseSchema)
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const res = await db.select({
				avgOrdinals: avg(projectStats.ordinal).mapWith(Number),
				nProjects: count(),
				matchups: sum(projectStats.matchups).mapWith(Number),
				userScore: sql<number>`${avg(projectStats.ordinal)} * ln(1 + ${count()})`.mapWith(Number),
				creator: {
					id: users.id,
					name: users.nickname,
					avatar: users.image
				}
			}).from(projects)
				.innerJoin(projectStats, eq(projectStats.projectId, projects.id))
				.innerJoin(users, eq(projects.creatorId, users.id))
				.where(and(
					ne(projectStats.matchups, 0),
					notExists(db
						.select({ projectId: projectLocks.projectId })
						.from(projectLocks)
						.where(and(eq(projects.id, projectLocks.projectId), isNull(projectLocks.unlockedAt)))
					),
					eq(users.banned, false)
				))
				.groupBy(users.id)
				.orderBy(desc(sql<number>`${avg(projectStats.ordinal)} * ln(1 + ${count()})`)).limit(50)

			return c.json({
				ranking: res.map((res, i) => ({ ...res, position: i + 1 }))
			}, 200)
		})
