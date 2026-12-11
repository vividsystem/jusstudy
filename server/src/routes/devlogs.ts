import { describeRoute, validator as zValidator } from "hono-openapi";
import db from "@server/services/db";
import { devlogAttachments, devlogs, projects, timeEntries, timeHackatimeLinks, users } from "@server/services/db/schema";
import { singleProjectTime } from "@server/services/hackatime/client";
import { DevlogResponseSchema, NewDevlogRequestSchema, NewDevlogResponseSchema, RecentDevlogsResponseSchema } from "@shared/validation";
import { and, desc, eq, getTableColumns, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { Env } from "..";
import { uploadDevlogAttachmentToCDN, validImageFormats } from "@server/services/cdn";
import { bodyLimit } from "hono/body-limit";
import { MAX_FILE_SIZE } from "@shared/vars";
import z from "zod";
import { mapAttachmentsToDevlogs } from "@server/lib/devlogs";
import { internalServerError, messageResponse, missingPermissionsError, notFoundError, successResponse, unauthorizedError } from "@server/lib/responses";
import { getHackatimeAccessToken } from "@server/lib/auth";
import { HTTPException } from "hono/http-exception";
import { loggedInAndEligible } from "@server/middleware/auth";


const recentDevlogQuerySchema = z.object({
	limit: z.coerce.number().int().min(1).max(50).default(50),
	offset: z.coerce.number().int().min(0).default(0),
});

export const devlogsRoute = new Hono<Env>()
	.get(
		"/recents",
		describeRoute({
			responses: {
				401: unauthorizedError,
				500: internalServerError,
				200: successResponse(RecentDevlogsResponseSchema)
			}
		}),
		zValidator("query", recentDevlogQuerySchema),
		loggedInAndEligible,
		async (c) => {
			const logger = c.get("logger")
			const q = c.req.valid("query")

			const { timeEntryId, ...rest } = getTableColumns(devlogs)
			const d = await db
				.select({ ...rest, timeLogged: timeEntries.duration })
				.from(devlogs)
				.innerJoin(timeEntries, eq(devlogs.timeEntryId, timeEntries.id))
				.offset(q.offset)
				.limit(q.limit)
				.orderBy(desc(devlogs.createdAt))

			const dlogs: (typeof d[number] & { attachments: string[], creator: { id: string, nickname: string, image: string | null }, project: { id: string, name: string } })[] = []
			for (const log of d) {
				const attachments = await db
					.select({ cdnURL: devlogAttachments.cdnURL })
					.from(devlogAttachments)
					.where(eq(devlogAttachments.devlogId, log.id))

				const [creator] = await db
					.select({
						creator: {
							id: users.id,
							nickname: users.nickname,
							image: users.image
						},
						project: {
							id: projects.id,
							name: projects.name
						}
					})
					.from(users)
					.innerJoin(projects, eq(projects.creatorId, users.id))
					.where(eq(projects.id, log.projectId))
					.limit(1)
				if (!creator) {
					logger.error({ projectId: log.projectId, devlogId: log.id }, "Could not find devlog project owner")
					return c.json({ message: "Something went wrong" }, 500)
				}
				dlogs.push({
					...log,
					attachments: attachments.map((a) => a.cdnURL),
					...creator,
				})
			}

			return c.json({ devlogs: dlogs }, 200)
		}
	)
	.post("/:id/attachment", bodyLimit({
		maxSize: MAX_FILE_SIZE,
		onError: (c) => {
			return c.json({ message: "File too large" }, 413)
		}
	}),
		describeRoute({
			responses: {
				201: messageResponse("Success", ["Attachments uploaded successfully"]),
				400: messageResponse("Invalid filetypes"),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError,
				413: messageResponse("File too large")
			}
		}),
		zValidator(
			"form",
			z.object({
				images: z.union([z.instanceof(File), z.array(z.instanceof(File))]),
			})
		),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user");
			const id = c.req.param("id")

			const [devlog] = await db
				.select({
					d: getTableColumns(devlogs),
					ownerId: projects.creatorId
				})
				.from(devlogs)
				.innerJoin(projects, eq(projects.id, devlogs.projectId))
				.where(eq(devlogs.id, id))
			if (!devlog) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (devlog.ownerId != user.id) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const { images } = c.req.valid("form")

			const files = Array.isArray(images) ? images : [images]

			if (!validImageFormats(files)) {
				return c.json({ message: "Invalid file types" }, 400)
			}

			const res = await uploadDevlogAttachmentToCDN(files)

			await db.insert(devlogAttachments).values(res.map((cdnFile) => ({
				cdnURL: cdnFile.url,
				devlogId: devlog.d.id
			})))

			return c.json({ message: "Attachments uploaded successfully" }, 201)
		})


export const projectDevlogsRoute = new Hono<Env>()
	.post(
		"/",
		describeRoute({
			responses: {
				201: successResponse(NewDevlogResponseSchema),
				401: unauthorizedError,
				400: messageResponse("Bad request", [
					"Bad request",
					"Hackatime account needs to be linked!",
					"Hackatime projects need to be linked!",
					"No time that could be logged"
				]),
				500: internalServerError
			}
		}),
		zValidator("json", NewDevlogRequestSchema),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")

			const projectId = c.req.param("id")
			if (!projectId) {
				return c.json({ message: "Bad request" }, 400)
			}
			const data = c.req.valid("json")

			const [project] = await db.select().from(projects).where(eq(projects.id, projectId))
			if (!project) {
				return c.json({ message: "Not found" }, 404)
			} else if (project.creatorId != user.id) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const token = await getHackatimeAccessToken(c.req.raw.headers)
			if (!token) {
				return c.json({ message: "Hackatime account needs to be linked!" }, 400)
			}

			const links = await db
				.select({ name: timeHackatimeLinks.hackatimeProjectName })
				.from(timeHackatimeLinks)
				.where(eq(timeHackatimeLinks.projectId, projectId))

			if (links.length === 0) {
				return c.json({ message: "Hackatime projects need to be linked!" }, 400)
			}

			const stats = await singleProjectTime(token.accessToken, links.map((l) => l.name))
			if (!stats.ok) {
				logger.error({ project, data, links }, stats.error)
				return c.json({ message: "Hackatime fetching went wrong" }, 500)
			}


			const devlog = await db.transaction(async (tx) => {
				// lock project
				await tx
					.select({ id: projects.id })
					.from(projects)
					.where(eq(projects.id, project.id))
					.for("update")
				const [lastEntry] = await tx
					.select()
					.from(timeEntries)
					.where(eq(timeEntries.projectId, project.id))
					.orderBy(desc(timeEntries.createdAt))
					.limit(1)


				const offsetTime = lastEntry?.timeAnchor || 0
				if (stats.data.time <= offsetTime) {
					throw new HTTPException(400, { message: "No time that could be logged" })
				}

				const duration = (stats.data.time - offsetTime)

				const [entry] = await tx.insert(timeEntries).values({
					projectId: project.id,
					createdBy: user.id,
					duration,
					timeAnchor: stats.data.time,
					type: "devlog"
				}).returning()
				if (!entry) {
					logger.error({ project, data, links, stats, entry }, "Coudnt insert time entry for devlog")
					throw new HTTPException(500, { message: "Something went wrong" })
				}

				const [devlog] = await tx.insert(devlogs).values({
					...data,
					timeEntryId: entry.id,
					projectId: projectId,
				}).returning()
				if (!devlog) {
					logger.error({ project, data, links, entry, devlog }, "Couldnt insert devlog")
					throw new HTTPException(500, { message: "Something went wrong" })
				}

				await tx
					.update(projects)
					.set({
						totalTime: sql`${projects.totalTime} + ${duration}`
					})
					.from(timeEntries)
					.where(and(
						eq(projects.id, project.id),
						eq(timeEntries.projectId, project.id)
					))

				return devlog
			})


			return c.json({ devlog: devlog }, 201)
		})
	.get(
		"/",
		describeRoute({
			responses: {
				200: successResponse(DevlogResponseSchema),
				401: unauthorizedError,
				400: messageResponse("Bad request")
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const projectId = c.req.param("id")
			if (!projectId) {
				return c.json({ message: "Bad request" }, 400)
			}

			const res = await db
				.select()
				.from(devlogs)
				.where(eq(devlogs.projectId, projectId))
				.innerJoin(timeEntries, eq(devlogs.timeEntryId, timeEntries.id))
				.leftJoin(devlogAttachments, eq(devlogs.id, devlogAttachments.devlogId))
				.orderBy(desc(devlogs.createdAt))


			const mapped = mapAttachmentsToDevlogs(res)

			return c.json({
				devlogs: mapped
			}, 200)
		})
