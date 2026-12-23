import { boolean, foreignKey, integer, pgEnum, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { projects, projectShips } from "./main";
import { users } from "./auth";
import { timeEntryTypeValues } from "@shared/vars";

export const timeEntryTypes = pgEnum("entry_types", timeEntryTypeValues)

export const timeEntries = pgTable("time_entries", {
	id: uuid().defaultRandom().primaryKey(),
	projectId: uuid().references(() => projects.id).notNull(),
	duration: integer().notNull(),
	timeAnchor: integer().notNull(),
	createdAt: timestamp().defaultNow().notNull(),
	createdBy: text().references(() => users.id),
	type: timeEntryTypes().notNull(),
})

export const timeCorrections = pgTable("time_corrections", {
	timeEntryId: uuid().references(() => timeEntries.id).primaryKey(),
	externalFraudCorrection: boolean().notNull().default(false),
	shipId: uuid().references(() => projectShips.id),
	reason: text().notNull()
})

export const timeShipSnapshots = pgTable("time_ship_snapshots", {
	timeEntryId: uuid().references(() => timeEntries.id),
	shipId: uuid().references(() => projectShips.id).primaryKey(),
	// shipState: shipStatus().notNull()
})

export const timeHackatimeLinks = pgTable("time_hackatime_links", {
	timeEntryId: uuid().references(() => timeEntries.id).primaryKey(),
	hackatimeProjectName: text().notNull(),
	link: boolean().notNull(),
	projectId: uuid().notNull(), // this probably isn't optimal but should make queries way easier
	userId: text().notNull()
}, (t) => [
	foreignKey({
		columns: [t.projectId, t.userId],
		foreignColumns: [projects.id, projects.creatorId]
	}).onUpdate("cascade"), // keeps projects owner and hackatime links user syncec
	unique("hackatime_project_name_user_id_uq").on(t.hackatimeProjectName, t.userId)
])
