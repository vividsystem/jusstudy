import db from "@server/services/db";
import { Hono } from "hono";
import { describeRoute, validator as zValidator } from "hono-openapi"
import { projectLocks, projects, projectShips, timeEntries, timeHackatimeLinks } from "@server/services/db/schema";
import { and, desc, eq, getTableColumns, isNull, ne, notInArray } from "drizzle-orm";
import { HackatimeLinkRequestSchema, NewProjectRequestSchema, UpdateProjectRequestSchema, ProjectsResponseSchema, LocksResponseSchema, ProjectByIdResponseSchema, LocksByProjectIdResponseSchema, ActiveProjectLockResponseSchema, NewProjectResponseSchema, UpdateProjectResponseSchema, isHardware } from "@shared/validation";
import { projectDevlogsRoute } from "./devlogs";
import { projectShipRoute } from "./ships";
import { projectReviewsRoute } from "./reviews";
import { singleProjectTime } from "@server/services/hackatime/client";
import type { Env } from "..";
import { projectRatingsRoute } from "./vote";
import { internalServerError, messageResponse, missingPermissionsError, notFoundError, successResponse, unauthorizedError } from "@server/lib/responses";
import { getHackatimeAccessToken } from "@server/lib/auth";
import { HTTPException } from "hono/http-exception";
import { hasStaffPermission, loggedInAndEligible, requireStaff } from "@server/middleware/auth";
import { bodyLimit } from "hono/body-limit";
import { MAX_FILE_SIZE } from "@shared/vars";
import { z } from "zod";
import { uploadProjectBannerToCDN, validImageFormats } from "@server/services/cdn";
import { getProjectHackatimeTime } from "@server/lib/time";


export const projectsRoute = new Hono<Env>()
	//get all projects
	.get(
		"/",
		describeRoute({
			responses: {
				401: unauthorizedError,
				200: successResponse(ProjectsResponseSchema)
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")

			const res = await db.select().from(projects).where(eq(projects.creatorId, user.id))

			return c.json({ projects: res }, 200)
		})
	.get(
		"/locks",
		describeRoute({
			responses: {
				200: successResponse(LocksResponseSchema),
				401: unauthorizedError
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")

			const locks = await db
				.select(getTableColumns(projectLocks))
				.from(projectLocks)
				.innerJoin(projects, eq(projects.id, projectLocks.projectId))
				.where(eq(projects.creatorId, user.id))
			return c.json({ locks }, 200)

		})

	// get project by id
	.get(
		"/:id",
		describeRoute({
			responses: {
				200: successResponse(ProjectByIdResponseSchema),
				404: notFoundError,
				400: messageResponse("Bad request", ["Hackatime account needs to be linked!"]),
				500: internalServerError
			}
		}),
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")
			const id = c.req.param("id")

			const [project] = await db.select().from(projects).where(eq(projects.id, id))
			if (!project) {
				return c.json({ message: "Resource not found" }, 404)
			}

			if (!user || user.id !== project.creatorId) {
				return c.json({ project: { unloggedTime: null, ...project } }, 200)
			}

			const stats = await getProjectHackatimeTime(project.id, c.req.raw.headers, { logger })

			return c.json({
				project: {
					...project, unloggedTime: stats ? stats.time - project.totalTime : null
				}
			}, 200)
		})
	.get(
		"/:id/locks",
		describeRoute({
			responses: {
				200: successResponse(LocksByProjectIdResponseSchema),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError,
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")

			const id = c.req.param("id")

			const [project] = await db.select({ creatorId: projects.creatorId }).from(projects).where(eq(projects.id, id))
			if (!project) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (!await hasStaffPermission(user, "supa_admin") && user.id !== project.creatorId) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const locks = await db.select().from(projectLocks).where(eq(projectLocks.projectId, id))

			return c.json({ locks: locks }, 200)
		})
	.get(
		"/:id/locks/active",
		describeRoute({
			responses: {
				200: successResponse(ActiveProjectLockResponseSchema),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: messageResponse("Not found", ["Resource not found", "Not locked"]),
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")

			const id = c.req.param("id")

			const [project] = await db.select({ creatorId: projects.creatorId }).from(projects).where(eq(projects.id, id))
			if (!project) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (!await hasStaffPermission(user, "supa_admin") && user.id !== project.creatorId) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const [lock] = await db
				.select()
				.from(projectLocks)
				.where(and(
					eq(projectLocks.projectId, id),
					isNull(projectLocks.unlockedAt)
				))
			if (!lock) {
				return c.json({ message: "Not locked" }, 404)
			}

			return c.json({ lock: lock }, 200)
		})
	.post(
		"/:id/unlock",
		describeRoute({
			responses: {
				200: messageResponse("Success", ["Project unlocked."]),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError,
				400: messageResponse("Bad request", ["Project not locked"])
			}
		}),
		requireStaff("supa_admin"),
		async (c) => {
			const id = c.req.param("id")
			const user = c.get("user")

			const [project] = await db
				.select({ id: projects.id, creatorId: projects.creatorId })
				.from(projects)
				.where(eq(projects.id, id))
			if (!project) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (project.creatorId == user.id) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const [lock] = await db
				.select()
				.from(projectLocks)
				.where(and(
					eq(projectLocks.projectId, id),
					isNull(projectLocks.unlockedAt),
				))
			if (!lock) {
				return c.json({ message: "Project not locked" }, 400)
			}


			await db.update(projectLocks)
				.set({ unlockedAt: new Date() })
				.where(and(eq(projectLocks.projectId, lock.projectId), eq(projectLocks.shipId, lock.shipId)))

			return c.json({ message: "Project unlocked." }, 200)

		})
	//create a new project
	.post(
		"/",
		describeRoute({
			responses: {
				401: unauthorizedError,
				500: internalServerError,
				201: successResponse(NewProjectResponseSchema),
			}
		}),
		zValidator("json", NewProjectRequestSchema),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")

			const data = c.req.valid("json")

			// TODO: add auto readmeLink generation

			const [project] = await db.insert(projects).values({
				...data,
				creatorId: user.id
			}).returning()
			if (!project) {
				logger.error({ data }, "Couldnt insert new project")
				return c.json({ message: "Something went wrong" }, 500)
			}

			return c.json({ project }, 201)
		})


	.patch(
		"/:id",
		describeRoute({
			responses: {
				400: messageResponse("Bad request", ["Bad request", "Cannot change project category once it has a hardware category"]),
				401: unauthorizedError,
				404: notFoundError,
				403: messageResponse("Missing permissions", ["Forbidden", "Project locked.", "You cannot edit a project while its ship is ongoing"]),
				500: internalServerError,
				200: successResponse(UpdateProjectResponseSchema)
			}
		}),
		zValidator("json", UpdateProjectRequestSchema),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")
			const id = c.req.param("id")

			const data = c.req.valid('json')
			const hasChanges = Object.values(data).some(v => v !== undefined)
			if (!hasChanges) {
				return c.json({ message: "Bad request" }, 400)
			}

			const [project] = await db
				.select()
				.from(projects)
				.where(eq(projects.id, id))
			if (!project) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (project.creatorId != user.id) {
				return c.json({ message: "Forbidden" }, 403)
			} else if (isHardware(project.category) && data.category && !isHardware(data.category)) {
				return c.json({ message: "Cannot change project category once it has a hardware category" }, 400)
			}

			const [ongoingShip] = await db
				.select()
				.from(projectShips)
				.where(and(
					notInArray(projectShips.state, ["finished", "failed", "changes-requested"]),
					eq(projectShips.projectId, project.id)
				))
			if (ongoingShip) {
				return c.json({ message: "You cannot edit a project while its ship is ongoing" }, 403)
			}

			const [lock] = await db
				.select()
				.from(projectLocks)
				.where(and(
					eq(projectLocks.projectId, id),
					isNull(projectLocks.unlockedAt)
				))
			if (lock) {
				return c.json({ message: "Project locked." }, 403)
			}


			// TODO: add auto readmeLink generation

			const [updatedProject] = await db
				.update(projects)
				.set({
					...data,
				})
				.where(and(
					eq(projects.id, id),
					data.category && !isHardware(data.category) ? and(
						ne(projects.category, "CAD"),
						ne(projects.category, "PCB Design")
					) : undefined
				))
				.returning()
			if (!updatedProject) {
				logger.error({ projectId: id }, "Couldn't update project")
				return c.json({ message: "Something went wrong" }, 500)
			}

			return c.json({ updatedProject }, 200)
		})

	//link a hackatime project
	.post(
		"/:id/link",
		describeRoute({
			responses: {
				401: unauthorizedError,
				404: notFoundError,
				403: messageResponse("Missing permissions", ["Forbidden", "Project locked."]),
				400: messageResponse("Bad request", ["This hackatime project has already been linked to another project!", "Hackatime account needs to be linked!", "Bad request", "You cannot link hackatime on hardware projects"]),
				500: internalServerError,
				201: messageResponse("Success", ["Successfully linked"])
			}
		}),
		zValidator("json", HackatimeLinkRequestSchema),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")
			const id = c.req.param("id")

			const [project] = await db.select().from(projects).where(eq(projects.id, id))
			if (!project) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (project.creatorId != user.id) {
				return c.json({ message: "Forbidden" }, 403)
			} else if (isHardware(project.category)) {
				return c.json({ message: "You cannot link hackatime on hardware projects" }, 400)
			}

			const [lock] = await db
				.select()
				.from(projectLocks)
				.where(and(
					eq(projectLocks.projectId, id),
					isNull(projectLocks.unlockedAt)
				))
			if (lock) {
				return c.json({ message: "Project locked." }, 403)
			}

			const data = c.req.valid('json')

			const token = await getHackatimeAccessToken(c.req.raw.headers)
			if (!token) {
				return c.json({ message: "Hackatime account needs to be linked!" }, 400)
			}

			const time = await singleProjectTime(token.accessToken, [data.id])
			if (!time.ok) {
				if (time.error == "Could not find hackatime projects") {
					return c.json({ message: "Resource not found" }, 404)
				} else {
					logger.error(time.error)
					return c.json({ message: "Something went wrong" }, 500)
				}
			} else if (time.data.names.length !== 1 || time.data.names[0] != data.id) {
				return c.json({ message: "Bad request" }, 400)
			}

			return await db.transaction(async (tx) => {
				const alreadyExisting = await tx
					.select()
					.from(timeHackatimeLinks)
					.where(and(
						eq(timeHackatimeLinks.hackatimeProjectName, data.id),
						eq(timeHackatimeLinks.userId, user.id)
					))
				if (alreadyExisting.length != 0) {
					throw new HTTPException(400, { message: "This hackatime project has already been linked to another project!" })
				}
				// lock project
				const [p] = await tx
					.select({ id: projects.id, category: projects.category })
					.from(projects)
					.where(eq(projects.id, project.id))
					.for("update")
				if (!p) throw new HTTPException(400, { message: "Resource not found" })
				if (isHardware(p.category)) throw new HTTPException(400, { message: "You cannot link hackatime on hardware projects" })
				const [prevEntry] = await tx
					.select()
					.from(timeEntries)
					.where(eq(timeEntries.projectId, project.id))
					.orderBy(desc(timeEntries.createdAt))
					.limit(1)

				const [entry] = await tx
					.insert(timeEntries)
					.values({
						projectId: project.id,
						duration: 0,
						timeAnchor: (prevEntry?.timeAnchor || 0),
						createdBy: user.id,
						type: "htlink"
					})
					.returning()
				if (!entry) {
					logger.error({ entry, prevEntry, project, new_ht_project: data.id }, "Couldnt create new time entry")
					throw new HTTPException(500, { message: "Something went wrong" })
				}

				const [newLink] = await tx.insert(timeHackatimeLinks).values({
					projectId: project.id,
					link: true,
					hackatimeProjectName: data.id,
					timeEntryId: entry.id,
					userId: user.id
				}).returning()
				if (!newLink) {
					logger.error({ entry, prevEntry, project, new_ht_project: data.id }, "Couldnt create ht link")
					throw new HTTPException(500, { message: "Something went wrong" })
				}

				return c.json({ message: "Successfully linked" }, 201)
			})
		})
	.put(
		"/:id/banner",
		describeRoute({
			responses: {
				200: messageResponse("Banner uploaded"),
				400: messageResponse("Invalid filetypes"),
				401: unauthorizedError,
				403: messageResponse("Forbidden", ["You cannot edit a project while its ship is ongoing", "Project locked."]),
				404: notFoundError,
				413: messageResponse("File too large")
			}
		}),
		bodyLimit({
			maxSize: MAX_FILE_SIZE,
			onError: (c) => {
				return c.json({ message: "File too large" }, 413)
			}
		}),
		zValidator(
			"form",
			z.object({
				banner: z.instanceof(File),
			})
		),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")
			const projectId = c.req.param("id")

			const [project] = await db
				.select({ id: projects.id, creatorId: projects.creatorId })
				.from(projects)
				.where(eq(projects.id, projectId))
			if (!project) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (project.creatorId != user.id) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const [ongoingShip] = await db
				.select()
				.from(projectShips)
				.where(and(
					notInArray(projectShips.state, ["finished", "failed", "changes-requested"]),
					eq(projectShips.projectId, project.id)
				))
			if (ongoingShip) {
				return c.json({ message: "You cannot edit a project while its ship is ongoing" }, 403)
			}

			const [lock] = await db
				.select()
				.from(projectLocks)
				.where(and(
					eq(projectLocks.projectId, projectId),
					isNull(projectLocks.unlockedAt)
				))
			if (lock) {
				return c.json({ message: "Project locked." }, 403)
			}


			const { banner } = c.req.valid("form")

			if (!validImageFormats([banner])) {
				return c.json({ message: "Invalid file types" }, 400)
			}
			const res = await uploadProjectBannerToCDN(banner)

			await db.update(projects).set({ banner: res.url }).where(eq(projects.id, projectId))

			return c.json({ message: "Banner uploaded" })

		}
	)
	.route("/:id/devlogs", projectDevlogsRoute)
	.route("/:id/ships", projectShipRoute)
	.route("/:id/reviews", projectReviewsRoute)
	.route("/:id/ratings", projectRatingsRoute)

export { projectsRoute as default }
