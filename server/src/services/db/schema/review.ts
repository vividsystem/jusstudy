import { boolean, foreignKey, integer, jsonb, pgEnum, pgTable, primaryKey, real, text, timestamp, uuid } from "drizzle-orm/pg-core"
import { reviewStageValues } from "@shared/vars"
import type { ReviewDraft, ReviewEvidence, SubmittedT1Decision } from "@shared/validation"
import { users } from "./auth"
import { projectReviews, projectShips, reviewDecision } from "./main"

export const reviewStage = pgEnum("review_stage", reviewStageValues)

export const reviewFixes = pgTable("review_fixes", {
	id: uuid().defaultRandom().primaryKey(),
	reviewShipId: uuid().references(() => projectReviews.shipId, { onDelete: "cascade" }).notNull(),
	position: integer().notNull(),
	description: text().notNull(),
})

export const reviewFixVerifications = pgTable("review_fix_verifications", {
	fixId: uuid().references(() => reviewFixes.id, { onDelete: "cascade" }).notNull(),
	attemptId: uuid().references(() => projectReviews.shipId, { onDelete: "cascade" }).notNull(),
	verifiedAt: timestamp().defaultNow().notNull(),
}, (t) => [primaryKey({ columns: [t.fixId, t.attemptId] })])

export const reviewDrafts = pgTable("review_drafts", {
	shipId: uuid().references(() => projectShips.id, { onDelete: "cascade" }).notNull(),
	stage: reviewStage().notNull(),
	reviewerId: text().references(() => users.id, { onDelete: "cascade" }).notNull(),
	revision: integer().notNull(),
	content: jsonb().$type<ReviewDraft>().notNull(),
	updatedAt: timestamp().defaultNow().notNull(),
}, (t) => [primaryKey({ columns: [t.shipId, t.stage, t.reviewerId] })])

export const reviewHours = pgTable("review_hours", {
	shipId: uuid().references(() => projectShips.id, { onDelete: "cascade" }).notNull(),
	revision: integer().notNull(),
	windowStart: timestamp().notNull(),
	windowEnd: timestamp().notNull(),
	claimedSeconds: integer().notNull(),
	aiSeconds: integer(),
	aiDeductionSeconds: integer(),
	fraudDeductionSeconds: integer().default(0).notNull(),
	otherDeductionSeconds: integer().default(0).notNull(),
	reviewerDeductionSeconds: integer().default(0).notNull(),
	overlapSeconds: integer().default(0).notNull(),
	finalSeconds: integer(),
	justification: text().notNull(),
	evidence: jsonb().$type<ReviewEvidence>().notNull(),
}, (t) => [primaryKey({ columns: [t.shipId, t.revision] })])

export const reviewT1Decisions = pgTable("review_t1_decisions", {
	shipId: uuid().notNull(),
	revision: integer().notNull(),
	reviewerId: text().references(() => users.id).notNull(),
	content: jsonb().$type<SubmittedT1Decision>().notNull(),
	createdAt: timestamp().defaultNow().notNull(),
}, (t) => [
	primaryKey({ columns: [t.shipId, t.revision] }),
	foreignKey({
		columns: [t.shipId, t.revision],
		foreignColumns: [reviewHours.shipId, reviewHours.revision],
	}).onDelete("cascade"),
])

export const reviewT2Decisions = pgTable("review_t2_decisions", {
	shipId: uuid().notNull(),
	revision: integer().notNull(),
	adminId: text().references(() => users.id).notNull(),
	decision: reviewDecision().notNull(),
	reason: text().notNull(),
	payoutOrdinal: real(),
	payout: integer(),
	confirmedMissingAi: boolean().default(false).notNull(),
	returnedToQueue: boolean().default(false).notNull(),
	createdAt: timestamp().defaultNow().notNull(),
}, (t) => [
	primaryKey({ columns: [t.shipId, t.revision] }),
	foreignKey({
		columns: [t.shipId, t.revision],
		foreignColumns: [reviewHours.shipId, reviewHours.revision],
	}).onDelete("cascade"),
])
