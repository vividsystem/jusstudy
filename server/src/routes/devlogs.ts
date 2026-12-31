import { describeRoute, validator as zValidator } from "hono-openapi";
import db from "@server/services/db";
import { STAGING } from "@server/lib/config";
import { devlogAttachments, devlogs, projects, timeEntries, users } from "@server/services/db/schema";
import { DevlogResponseSchema, NewDevlogRequestSchema, NewDevlogResponseSchema, RecentDevlogsResponseSchema, isHardware } from "@shared/validation";
import { desc, eq, getTableColumns, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { Env } from "..";
import { uploadDevlogAttachmentToCDN, validImageFormats } from "@server/services/cdn";
import { bodyLimit } from "hono/body-limit";
import { MAX_FILE_SIZE } from "@shared/vars";
import z from "zod";
import { mapAttachmentsToDevlogs } from "@server/lib/devlogs";
import { internalServerError, messageResponse, missingPermissionsError, notFoundError, successResponse, unauthorizedError } from "@server/lib/responses";
import { loggedInAndEligible } from "@server/middleware/auth";
import { createHardwareDevlog, createSoftwareDevlog } from "@server/services/db/helpers/devlogs";
import { getProjectHackatimeTime } from "@server/lib/time";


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
		async (c) => {
			const q = c.req.valid("query")

			const { timeEntryId, ...rest } = getTableColumns(devlogs)
			const dlogs = await db
				.select({
					...rest,
					timeLogged: timeEntries.duration,
					creator: {
						id: users.id,
						nickname: users.nickname,
						image: users.image,
					},
					project: {
						id: projects.id,
						name: projects.name,
					},
					attachments: sql<string[]>`array(
			select ${devlogAttachments.cdnURL}
			from ${devlogAttachments}
			where ${devlogAttachments.devlogId} = ${devlogs.id}
		)`,
				})
				.from(devlogs)
				.innerJoin(timeEntries, eq(devlogs.timeEntryId, timeEntries.id))
				.innerJoin(projects, eq(devlogs.projectId, projects.id))
				.innerJoin(users, eq(projects.creatorId, users.id))
				.orderBy(desc(devlogs.createdAt))
				.limit(q.limit)
				.offset(q.offset)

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
					"No time that could be logged",
					"You must specify hours to log for hardware projects",
				"You must specify test hours to log in staging"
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

			if (!isHardware(project.category)) {
				if (STAGING) {
					if (!data.hoursJournaled) return c.json({ message: "You must specify test hours to log in staging" }, 400)
					const devlog = await createSoftwareDevlog(project.id, user.id, {
						journaledSeconds: Math.round(data.hoursJournaled * 3600),
					}, data.content, { logger })
					return c.json({ devlog }, 201)
				}

				const stats = await getProjectHackatimeTime(projectId, c.req.raw.headers, { logger })
				if (stats === null) {
					return c.json({ message: "Hackatime projects need to be linked!" }, 400)
				}

				const devlog = await createSoftwareDevlog(project.id, user.id, { anchorSeconds: stats.time }, data.content, { logger })

				return c.json({ devlog: devlog }, 201)
			} else {
				if (!data.hoursJournaled) return c.json({ message: "You must specify hours to log for hardware projects" }, 400)

				const devlog = await createHardwareDevlog(project.id, user.id, data.hoursJournaled, data.content, { logger })

				return c.json({ devlog: devlog }, 201)
			}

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
