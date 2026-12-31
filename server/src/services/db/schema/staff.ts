import { bigint, doublePrecision, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core"
import { staffPermissions } from "@shared/staff"
import { sessions, users } from "./auth"
import { shopOrders } from "./shop"

export const staffPermission = pgEnum("staff_permission", staffPermissions)
export const staffGrants = pgTable("staff_grants", {
	userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
	permission: staffPermission().notNull(),
	grantedBy: text(),
	grantedAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, table => [primaryKey({ columns: [table.userId, table.permission] })])

export const staffAudit = pgTable("staff_audit", {
	id: uuid().defaultRandom().primaryKey(),
	actorId: text().notNull(),
	action: text().notNull(),
	targetId: text().notNull(),
	details: jsonb().$type<Record<string, unknown>>().default({}).notNull(),
	createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, table => [index("staff_audit_target_idx").on(table.targetId, table.createdAt)])

export const bookLedger = pgTable("book_ledger", {
	id: uuid().defaultRandom().primaryKey(),
	userId: text().notNull(),
	actorId: text().notNull(),
	kind: text().$type<"adjustment" | "purchase" | "refund">().notNull(),
	orderId: uuid().references(() => shopOrders.id),
	delta: doublePrecision().notNull(),
	before: doublePrecision().notNull(),
	after: doublePrecision().notNull(),
	reason: text().notNull(),
	createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, table => [index("book_ledger_user_idx").on(table.userId, table.createdAt)])

export const fulfilmentPasskeys = pgTable("fulfilment_passkeys", {
	userId: text().primaryKey().references(() => users.id, { onDelete: "cascade" }),
	credentialId: text().unique().notNull(),
	publicKey: text().notNull(),
	counter: bigint({ mode: "number" }).notNull(),
})

export const fulfilmentInvites = pgTable("fulfilment_invites", {
	userId: text().primaryKey().references(() => users.id, { onDelete: "cascade" }),
	codeDigest: text().notNull(),
	expiresAt: timestamp({ withTimezone: true }).notNull(),
})

export const fulfilmentSessions = pgTable("fulfilment_sessions", {
	sessionId: text().primaryKey().references(() => sessions.id, { onDelete: "cascade" }),
	challenge: text(),
	challengeKind: text().$type<"registration" | "authentication">(),
	challengeExpiresAt: timestamp({ withTimezone: true }),
	unlockedUntil: timestamp({ withTimezone: true }),
})

export const fulfilmentActivity = pgTable("fulfilment_activity", {
	id: uuid().defaultRandom().primaryKey(),
	orderId: uuid().notNull().references(() => shopOrders.id),
	actorId: text().notNull(),
	action: text().notNull(),
	note: text(),
	amountUsdCents: integer(),
	createdAt: timestamp({ withTimezone: true }).defaultNow().notNull(),
}, table => [index("fulfilment_activity_order_idx").on(table.orderId, table.createdAt)])
