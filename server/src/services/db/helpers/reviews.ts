import db, { type QueryObject } from "@server/services/db"
import { devlogs, projectShips, projects, reviewFixes, reviewFixVerifications, reviewHours, timeCorrections, timeEntries, timeHackatimeLinks } from "../schema"
import { and, asc, eq, gt, inArray, lt, lte, sum } from "drizzle-orm"
import { getShipTime } from "./time"
import { getHackatimeEvidence, lookupReadme } from "@server/services/review-evidence"
import { calculateReviewHours } from "@server/lib/review-hours"
import { HTTPException } from "hono/http-exception"

export async function getReviewFixes(ship: typeof projectShips.$inferSelect, tx: QueryObject) {
	const attempts = await tx.select({ id: projectShips.id, previousAttemptId: projectShips.previousAttemptId })
		.from(projectShips).where(eq(projectShips.projectId, ship.projectId))
	const predecessors = new Map(attempts.map(attempt => [attempt.id, attempt.previousAttemptId]))
	const ancestors: string[] = []
	for (let id = ship.previousAttemptId; id && !ancestors.includes(id); id = predecessors.get(id) ?? null) {
		ancestors.push(id)
	}
	const ids = [ship.id, ...ancestors]
	const [fixes, verifications] = await Promise.all([
		tx.select().from(reviewFixes).where(inArray(reviewFixes.reviewShipId, ids)).orderBy(asc(reviewFixes.position)),
		tx.select().from(reviewFixVerifications).where(inArray(reviewFixVerifications.attemptId, ids)),
	])
	return fixes.map(fix => ({
		...fix,
		verifications: verifications.filter(verification => verification.fixId === fix.id),
	}))
}

async function currentDeduction(shipId: string, externalFraudCorrection: boolean, tx: QueryObject) {
	const [result] = await tx.select({ seconds: sum(timeEntries.duration).mapWith(Number) })
		.from(timeCorrections).innerJoin(timeEntries, eq(timeEntries.id, timeCorrections.timeEntryId))
		.where(and(eq(timeCorrections.shipId, shipId), eq(timeCorrections.externalFraudCorrection, externalFraudCorrection)))
	return Math.max(0, -(result?.seconds ?? 0))
}

export function currentFraudDeduction(shipId: string, tx: QueryObject) {
	return currentDeduction(shipId, true, tx)
}

export async function getReviewHours(shipId: string, revision: number, tx: QueryObject) {
	const [hours] = await tx.select().from(reviewHours)
		.where(and(eq(reviewHours.shipId, shipId), eq(reviewHours.revision, revision)))
	return hours ?? null
}

export async function prepareReviewHours(ship: typeof projectShips.$inferSelect, project: typeof projects.$inferSelect) {
	const saved = await getReviewHours(ship.id, ship.reviewRevision, db)
	if (saved || !["pre-initial", "pre-t2"].includes(ship.state)) return saved

	const time = await getShipTime(ship.id, db)
	if (!time.ok) throw new HTTPException(404, { message: time.error.message })
	const start = time.data.startDate

	const [links, logs, readme, fraudDeductionSeconds, otherDeductionSeconds] = await Promise.all([
		db.select({ name: timeHackatimeLinks.hackatimeProjectName })
			.from(timeHackatimeLinks).innerJoin(timeEntries, eq(timeEntries.id, timeHackatimeLinks.timeEntryId))
			.where(and(
				eq(timeHackatimeLinks.projectId, project.id),
				eq(timeHackatimeLinks.link, true),
				lte(timeEntries.createdAt, ship.createdAt),
			)),
		db.select({ id: devlogs.id }).from(devlogs)
			.where(and(eq(devlogs.projectId, project.id), gt(devlogs.createdAt, start), lt(devlogs.createdAt, ship.createdAt))),
		lookupReadme(project.repository, ship.createdAt),
		currentFraudDeduction(ship.id, db),
		currentDeduction(ship.id, false, db),
	])
	const hackatime = await getHackatimeEvidence(project, links.map(link => link.name), start, ship.createdAt)

	return db.transaction(async tx => {
		const [current] = await tx.select().from(projectShips).where(eq(projectShips.id, ship.id)).for("update")
		if (current?.state !== ship.state || current.reviewRevision !== ship.reviewRevision) {
			throw new HTTPException(409, { message: "The review changed. Reload the ship before continuing." })
		}
		const claimedSeconds = Math.max(0, time.data.timeSpent)
		await tx.insert(reviewHours).values({
			shipId: ship.id,
			revision: ship.reviewRevision,
			windowStart: start,
			windowEnd: ship.createdAt,
			claimedSeconds,
			aiSeconds: hackatime.aiSeconds,
			aiDeductionSeconds: calculateReviewHours(claimedSeconds, hackatime.aiSeconds, 0, 0).aiDeductionSeconds,
			fraudDeductionSeconds,
			otherDeductionSeconds,
			justification: "",
			evidence: {
				repository: project.repository, demoLink: project.demoLink, banner: project.banner,
				readme, devlogIds: logs.map(log => log.id), hackatime,
			},
		}).onConflictDoNothing()
		return getReviewHours(ship.id, ship.reviewRevision, tx)
	})
}
