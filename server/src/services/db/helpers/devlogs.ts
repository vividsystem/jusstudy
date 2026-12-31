import { and, desc, eq, sql } from "drizzle-orm"
import db from ".."
import { devlogs, projects, timeEntries } from "../schema"
import { HTTPException } from "hono/http-exception"
import type { HelperCfg } from "@server/lib"
import { isHardware } from "@shared/validation/projects"

export async function createSoftwareDevlog(projectId: string, userId: string, time: { anchorSeconds: number } | { journaledSeconds: number }, content: string, cfg: HelperCfg) {
	return await db.transaction(async (tx) => {
		// lock project
		const [project] = await tx
			.select({ id: projects.id, category: projects.category })
			.from(projects)
			.where(eq(projects.id, projectId))
			.for("update")
		const [lastEntry] = await tx
			.select()
			.from(timeEntries)
			.where(eq(timeEntries.projectId, projectId))
			.orderBy(desc(timeEntries.createdAt))
			.limit(1)

		if (!project) throw new HTTPException(404, { message: "Resource not found" })
		if (isHardware(project.category)) throw new HTTPException(400, { message: "Bad request" })



		const offsetTime = lastEntry?.timeAnchor || 0
		const anchorTimeInSeconds = "anchorSeconds" in time ? time.anchorSeconds : offsetTime + time.journaledSeconds
		if (anchorTimeInSeconds <= offsetTime) {
			throw new HTTPException(400, { message: "No time that could be logged" })
		}

		const duration = (anchorTimeInSeconds - offsetTime)

		const [entry] = await tx.insert(timeEntries).values({
			projectId: projectId,
			createdBy: userId,
			duration,
			timeAnchor: anchorTimeInSeconds,
			type: "software-devlog"
		}).returning()
		if (!entry) {
			cfg.logger.error({ projectId, entry }, "Coudnt insert time entry for devlog")
			throw new HTTPException(500, { message: "Something went wrong" })
		}

		const [devlog] = await tx.insert(devlogs).values({
			content,
			type: "software",
			timeEntryId: entry.id,
			projectId: projectId,
		}).returning()
		if (!devlog) {
			cfg.logger.error({ projectId, entry, devlog }, "Couldnt insert devlog")
			throw new HTTPException(500, { message: "Something went wrong" })
		}

		await tx
			.update(projects)
			.set({
				totalTime: sql`${projects.totalTime} + ${duration}`
			})
			.from(timeEntries)
			.where(and(
				eq(projects.id, projectId),
				eq(timeEntries.projectId, projectId)
			))

		return devlog
	})
}

export async function createHardwareDevlog(projectId: string, userId: string, hoursJournaled: number, content: string, cfg: HelperCfg) {
	return await db.transaction(async (tx) => {
		// lock project
		const [project] = await tx
			.select({ id: projects.id, category: projects.category })
			.from(projects)
			.where(eq(projects.id, projectId))
			.for("update")
		const [lastEntry] = await tx
			.select()
			.from(timeEntries)
			.where(eq(timeEntries.projectId, projectId))
			.orderBy(desc(timeEntries.createdAt))
			.limit(1)

		if (!project) throw new HTTPException(404, { message: "Resource not found" })
		if (!isHardware(project.category)) throw new HTTPException(400, { message: "Bad request" })

		const lastAnchor = lastEntry?.timeAnchor ?? 0

		const duration = Math.round(hoursJournaled * 3600)

		const [entry] = await tx.insert(timeEntries).values({
			projectId: projectId,
			createdBy: userId,
			duration,
			timeAnchor: lastAnchor + duration,
			type: "hardware-devlog"
		}).returning()
		if (!entry) {
			cfg.logger.error({ projectId, entry }, "Coudnt insert time entry for devlog")
			throw new HTTPException(500, { message: "Something went wrong" })
		}

		const [devlog] = await tx.insert(devlogs).values({
			content,
			type: "hardware",
			timeEntryId: entry.id,
			projectId: projectId,
		}).returning()
		if (!devlog) {
			cfg.logger.error({ projectId, entry, devlog }, "Couldnt insert devlog")
			throw new HTTPException(500, { message: "Something went wrong" })
		}

		await tx
			.update(projects)
			.set({
				totalTime: sql`${projects.totalTime} + ${duration}`
			})
			.from(timeEntries)
			.where(and(
				eq(projects.id, projectId),
				eq(timeEntries.projectId, projectId)
			))

		return devlog
	})

}
