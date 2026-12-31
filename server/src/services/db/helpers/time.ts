import { type QueryObject } from "@server/services/db"
import { projectShips, timeCorrections, timeEntries } from "../schema"
import { and, desc, eq, gt, isNull, lt, notInArray, or, sum } from "drizzle-orm"
import type { HelperCfg } from "@server/lib"
import { ENV } from "@server/lib/config"

type Error = {
	message: string
	code: number
}

export const CODE_NOT_FOUND = 404

type HelperReturn<T> = { ok: true, data: T } | { ok: false, error: Error }


export async function getCurrentShipTime(projectId: string, tx: QueryObject, cfg?: HelperCfg): Promise<HelperReturn<{ timeSpent: number, startDate: Date }>> {
	const ships = await tx
		.select()
		.from(projectShips)
		.where(and(
			eq(projectShips.projectId, projectId),
			notInArray(projectShips.state, ["failed", "changes-requested"]),

		))
		.orderBy(desc(projectShips.createdAt))
		.limit(2) // current and last

	if (ships.length === 0) {
		cfg?.logger?.error({ projectId, ships }, "Could not get past ships")
		return { ok: false, error: { message: "Ship not found", code: CODE_NOT_FOUND } }
	}

	const startDate = ships[1]?.createdAt || ENV.START_DATE

	const [entry] = await tx
		.select({ timeSpent: sum(timeEntries.duration).mapWith(Number) })
		.from(timeEntries)
		.leftJoin(timeCorrections, eq(timeCorrections.timeEntryId, timeEntries.id))
		.where(and(
			isNull(timeCorrections.shipId),
			eq(timeEntries.projectId, projectId),
			gt(timeEntries.createdAt, startDate),
			or(
				eq(timeEntries.type, "manual"),
				lt(timeEntries.createdAt, ships[0]!.createdAt)
			)
		))
	if (!entry) {
		cfg?.logger?.error({ projectId: projectId, ships, startDate }, "Could not get time spent for ship")
		return { ok: false, error: { message: "Could not get time spent on ship", code: CODE_NOT_FOUND } }
	}

	return {
		ok: true, data: { timeSpent: entry.timeSpent, startDate }
	}
}


export async function getShipTime(shipId: string, tx: QueryObject, cfg?: HelperCfg): Promise<HelperReturn<{ timeSpent: number, startDate: Date }>> {
	const [ship] = await tx
		.select()
		.from(projectShips)
		.where(eq(projectShips.id, shipId))
		.orderBy(desc(projectShips.createdAt))
		.limit(1)
	if (!ship) {
		return { ok: false, error: { message: "Ship not found", code: CODE_NOT_FOUND } }
	}
	const [prevShip] = await tx
		.select()
		.from(projectShips)
		.where(and(
			eq(projectShips.projectId, ship.projectId),
			lt(projectShips.createdAt, ship.createdAt),
			eq(projectShips.state, "finished")
		))
		.orderBy(desc(projectShips.createdAt))
		.limit(1)

	const startDate = prevShip?.createdAt || ENV.START_DATE

	const [entry] = await tx
		.select({ timeSpent: sum(timeEntries.duration).mapWith(Number) })
		.from(timeEntries)
		.leftJoin(timeCorrections, eq(timeCorrections.timeEntryId, timeEntries.id))
		.where(and(
			isNull(timeCorrections.shipId),
			eq(timeEntries.projectId, ship.projectId),
			gt(timeEntries.createdAt, startDate),
			lt(timeEntries.createdAt, ship.createdAt)
		))
	if (!entry) {
		cfg?.logger?.error({ ship, prevShip, startDate }, "Could not get time spent for ship")
		return { ok: false, error: { message: "Could not get time spent on ship", code: CODE_NOT_FOUND } }
	}

	return {
		ok: true, data: { timeSpent: entry.timeSpent ?? 0 /* if the number of rows is 0 entry will return null*/, startDate }
	}
}
