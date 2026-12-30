import { boolean, check, foreignKey, integer, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth";
import { isNull, relations, sql } from "drizzle-orm";
import { shopOrders } from "./shop";
import { timeEntries, timeHackatimeLinks } from "./time";
import { devlogTypeValues, projectCategoryValues, reviewDecisionValues, shipStatusValues } from "@shared/vars";

export const categoryEnum = pgEnum("category", projectCategoryValues)

export type ProjectCategories = typeof categoryEnum.enumValues[number]

export const projects = pgTable("projects", {
	id: uuid().defaultRandom().primaryKey(),
	createdAt: timestamp().defaultNow().notNull(),
	name: text().notNull(),
	description: text(),
	demoLink: text(),
	repository: text().notNull(),
	readmeLink: text(),
	banner: text(),
	category: categoryEnum().notNull(),
	totalTime: integer().default(0).notNull(), // cache for aggregate sum in time entries
	creatorId: text().references(() => users.id, { onDelete: "cascade" }).notNull()
})

export const projectsRelations = relations(projects, ({ many }) => ({
	devlogs: many(devlogs),
	ships: many(projectShips),
	timeEntries: many(timeEntries),
	hackatimeLinks: many(timeHackatimeLinks)
}));

export const devlogTypes = pgEnum("devlog_types", devlogTypeValues)

export const devlogs = pgTable("project_devlogs", {
	id: uuid().defaultRandom().primaryKey(),
	createdAt: timestamp().defaultNow().notNull(),
	projectId: uuid().references(() => projects.id, { onDelete: "cascade" }).notNull(),
	timeEntryId: uuid().references(() => timeEntries.id).notNull(),
	type: devlogTypes().notNull().default("software"),
	content: text().notNull(),
})

export const devlogAttachments = pgTable("devlog_attachments", {
	id: uuid().defaultRandom().primaryKey(),
	createdAt: timestamp().defaultNow().notNull(),
	cdnURL: text().notNull(),
	devlogId: uuid().references(() => devlogs.id, { onDelete: "cascade" }).notNull()
})
export const devlogAttachmentsRelations = relations(devlogAttachments, ({ one }) => ({
	devlog: one(devlogs, {
		fields: [devlogAttachments.devlogId],
		references: [devlogs.id]
	})
}))

export const devlogsRelations = relations(devlogs, ({ one, many }) => ({
	project: one(projects, {
		fields: [devlogs.projectId],
		references: [projects.id]
	}),
	attachments: many(devlogAttachments)
}))

export const addresses = pgTable("addresses", {
	id: uuid().defaultRandom().primaryKey(),
	firstname: text().notNull(),
	lastname: text().notNull(),
	address_first_line: text().notNull(),
	address_second_line: text(),
	city: text().notNull(),
	state: text().notNull(),
	postal_code: text().notNull(),
	country: text().notNull(),
	userId: text().references(() => users.id).notNull()

	//telephone number also part in hackclub auth?
})

export const addressesRelations = relations(addresses, ({ one, many }) => ({
	user: one(users, {
		fields: [addresses.userId],
		references: [users.id]
	}),
	orders: many(shopOrders)
}))


export const projectLocks = pgTable("project_locks", {
	projectId: uuid().references(() => projects.id).notNull(),
	shipId: uuid().references(() => projectShips.id).notNull(),
	lockedAt: timestamp().defaultNow().notNull(),
	unlockedAt: timestamp(),
}, (table) => [
	primaryKey({ columns: [table.projectId, table.shipId] }),
	uniqueIndex("one_locked_project_lock_per_project")
		.on(table.projectId)
		.where(isNull(table.unlockedAt))
])

export const reviewDecision = pgEnum("review_decision", reviewDecisionValues)

export const projectReviews = pgTable("project_reviews", {
	createdAt: timestamp().defaultNow().notNull(),
	passed: boolean().default(false).notNull(),
	decision: reviewDecision(),
	shipId: uuid().references(() => projectShips.id, { onDelete: "cascade" }).primaryKey(),
	comment: text().notNull(),
	note: text(),
	reviewerId: text().references(() => users.id).notNull()
})


export const externalFraudReviews = pgTable("external_fraud_reviews", {
	createdAt: timestamp().defaultNow().notNull(),
	finishedAt: timestamp(),
	lastClearedAt: timestamp(),
	shipId: uuid().references(() => projectShips.id, { onDelete: "cascade" }).primaryKey(),
	externalProjectId: uuid().notNull(),
	confidence: integer(),
	passed: boolean()
})

export const projectReviewRelations = relations(projectReviews, ({ one }) => ({
	ship: one(projectShips, {
		fields: [projectReviews.shipId],
		references: [projectShips.id],
	}),
	reviewer: one(users, {
		fields: [projectReviews.reviewerId],
		references: [users.id]
	})
}))


export const shipStatus = pgEnum("ship_status", shipStatusValues)
export type ProjectShipStatus = typeof shipStatus.enumValues[number]

export const projectShips = pgTable("project_ships", {
	id: uuid().defaultRandom().primaryKey(),
	createdAt: timestamp().defaultNow().notNull(),
	state: shipStatus().notNull().default("pre-initial").notNull(),
	payout: integer(),
	previousAttemptId: uuid(),
	reviewRevision: integer().default(1).notNull(),
	requiresT2: boolean().default(true).notNull(),
	projectId: uuid().references(() => projects.id, { onDelete: "cascade" }).notNull()
}, (t) => [
	unique("project_ships_id_project_id_unique").on(t.id, t.projectId),
	unique("project_ships_previous_attempt_unique").on(t.previousAttemptId),
	foreignKey({
		columns: [t.previousAttemptId, t.projectId],
		foreignColumns: [t.id, t.projectId],
	}).onDelete("cascade"),
	check("project_ships_no_self_reference", sql`${t.previousAttemptId} <> ${t.id}`),
	// The enum places active states before finished and returned attempts after it.
	uniqueIndex("one_active_ship_per_project")
		.on(t.projectId)
		.where(sql`${t.state} < 'finished' AND ${t.state} <> 'failed'`)
])

export const projectShipRelations = relations(projectShips, ({ one, many }) => ({
	project: one(projects, {
		fields: [projectShips.projectId],
		references: [projects.id]
	}),
	reviews: many(projectReviews),
}))
