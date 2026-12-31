import { Hono } from "hono"
import { validator } from "hono-openapi"
import { HTTPException } from "hono/http-exception"
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm"
import { z } from "zod"
import { fulfilmentStatuses, hasPermission } from "@shared/staff"
import type { Env } from ".."
import db from "@server/services/db"
import { addresses, fulfilmentActivity, itemVariants, orderVariantSelection, regionalItemAvailabilities, shopItemOptions, shopItems, shopOrders, shopRegions, users } from "@server/services/db/schema"
import { requireStaff } from "@server/middleware/auth"
import { changeBooks } from "@server/lib/books"
import { requireFulfilmentUnlock } from "./fulfilment-auth"

const reason = z.string().trim().min(1).max(500)
const cents = z.number().int().nonnegative().max(100_000_000)
const trackingUrl = z.url({ protocol: /^https?$/ })
const actions = z.discriminatedUnion("action", [
	z.object({ action: z.literal("claim") }),
	z.object({ action: z.literal("release") }),
	z.object({ action: z.literal("block"), reason }),
	z.object({ action: z.literal("resume") }),
	z.object({ action: z.literal("request_budget"), amount: cents }),
	z.object({ action: z.literal("approve_budget"), amount: cents, reason }),
	z.object({ action: z.literal("purchase"), vendor: z.string().trim().min(1).max(200),
		reference: z.string().trim().max(150).optional(), amount: cents,
		local: z.object({ currency: z.string().regex(/^[A-Z]{3}$/), amount: cents }).optional() }),
	z.object({ action: z.literal("fulfil"), carrier: z.string().trim().max(100).optional(),
		trackingUrl: trackingUrl.optional(), trackingNumber: z.string().trim().max(150).optional() }),
	z.object({ action: z.literal("note"), reason }),
	z.object({ action: z.literal("request_cancel"), reason }),
	z.object({ action: z.literal("cancel"), reason, vendorOutcome: z.string().trim().min(1).max(300).optional(),
		restoreStock: z.boolean().optional() }),
])

const queueColumns = {
	id: shopOrders.id, placedAt: shopOrders.placedAt, status: shopOrders.fulfilmentStatus,
	bookCost: shopOrders.totalPrice, budget: shopOrders.budgetUsdCents, quantity: shopOrders.quantity,
	approved: shopOrders.approvedUsdCents, requested: shopOrders.requestedUsdCents, actual: shopOrders.actualUsdCents,
	item: shopItems.name, region: shopRegions.name, assignee: users.nickname, assigneeId: shopOrders.assigneeId,
}
const queue = () => db.select(queueColumns).from(shopOrders).innerJoin(shopItems, eq(shopOrders.itemId, shopItems.id))
	.innerJoin(shopRegions, eq(shopOrders.regionId, shopRegions.id)).leftJoin(users, eq(shopOrders.assigneeId, users.id))

export const fulfilmentRoute = new Hono<Env>()
	.use("*", requireStaff("fulfiller"))
	.use("*", requireFulfilmentUnlock)
	.get("/", validator("query", z.object({
		q: z.string().trim().max(80).optional(), status: z.enum(fulfilmentStatuses).optional(), region: z.uuid().optional(),
		mine: z.enum(["true", "false"]).optional(), page: z.coerce.number().int().min(1).max(10000).default(1),
	})), async c => {
		const { q, status, region, mine, page } = c.req.valid("query")
		const results = await queue().where(and(
			q ? or(sql`strpos(lower(${shopItems.name}), lower(${q})) > 0`, sql`strpos(${shopOrders.id}::text, lower(${q})) > 0`) : undefined,
			status ? eq(shopOrders.fulfilmentStatus, status) : undefined, region ? eq(shopOrders.regionId, region) : undefined,
			mine === "true" ? eq(shopOrders.assigneeId, c.get("user")!.id) : undefined,
		)).orderBy(asc(shopOrders.placedAt), asc(shopOrders.id)).limit(51).offset((page - 1) * 50)
		const orders = results.slice(0, 50)
		const variants = orders.length ? await db.select({
			orderId: orderVariantSelection.orderId, option: shopItemOptions.name, value: itemVariants.name,
		}).from(orderVariantSelection).innerJoin(itemVariants, eq(orderVariantSelection.variantId, itemVariants.id))
			.innerJoin(shopItemOptions, eq(itemVariants.optionId, shopItemOptions.id))
			.where(inArray(orderVariantSelection.orderId, orders.map(order => order.id))) : []
		const regions = await db.select({ id: shopRegions.id, name: shopRegions.name }).from(shopRegions).orderBy(asc(shopRegions.name))
		return c.json({ orders: orders.map(order => ({ ...order, variants: variants.filter(variant => variant.orderId === order.id) })),
			hasNext: results.length > 50, regions, viewer: c.get("user")!.id, canManage: hasPermission(c.get("staffGrants"), "supa_admin") })
	})
	.get("/:id", validator("param", z.object({ id: z.uuid() })), async c => {
		const { id } = c.req.valid("param")
		const [order] = await db.select({
			id: shopOrders.id, vendor: shopOrders.vendor, reference: shopOrders.purchaseReference, carrier: shopOrders.carrier,
			trackingUrl: shopOrders.trackingId, trackingNumber: shopOrders.trackingNumber,
			localAmount: shopOrders.actualLocalMinor, currency: shopOrders.currency,
		}).from(shopOrders).where(eq(shopOrders.id, id))
		if (!order) return c.json({ message: "Order not found." }, 404)
		const activity = await db.select({
			id: fulfilmentActivity.id, action: fulfilmentActivity.action, note: fulfilmentActivity.note, actor: users.nickname,
			amount: fulfilmentActivity.amountUsdCents, at: fulfilmentActivity.createdAt,
		}).from(fulfilmentActivity).leftJoin(users, eq(fulfilmentActivity.actorId, users.id))
			.where(eq(fulfilmentActivity.orderId, id)).orderBy(desc(fulfilmentActivity.createdAt))
		return c.json({ order, activity }, 200)
	})
	.post("/:id/address", validator("param", z.object({ id: z.uuid() })), async c => {
		const { id } = c.req.valid("param")
		const userId = c.get("user")!.id
		const admin = hasPermission(c.get("staffGrants"), "supa_admin")
		const shipping = await db.transaction(async tx => {
			const [order] = await tx.select().from(shopOrders).where(eq(shopOrders.id, id)).for("update")
			if (!order) throw new HTTPException(404, { message: "Order not found." })
			if ((!admin && order.assigneeId !== userId) || !["claimed", "blocked", "purchased"].includes(order.fulfilmentStatus)) {
				throw new HTTPException(403, { message: "Claim an active order before revealing its address." })
			}
			const [address] = await tx.select({
				firstName: addresses.firstname, lastName: addresses.lastname, line1: addresses.address_first_line,
				line2: addresses.address_second_line, city: addresses.city, state: addresses.state,
				postalCode: addresses.postal_code, country: addresses.country,
			}).from(addresses).where(eq(addresses.id, order.addressId))
			if (!address) throw new HTTPException(404, { message: "Address not found." })
			await tx.insert(fulfilmentActivity).values({ orderId: id, actorId: userId, action: "address_viewed" })
			return { address, instructions: order.orderNotes }
		})
		return c.json(shipping, 200)
	})
	.post("/:id/action", validator("param", z.object({ id: z.uuid() })), validator("json", actions), async c => {
		const { id } = c.req.valid("param")
		const input = c.req.valid("json")
		const userId = c.get("user")!.id
		const admin = hasPermission(c.get("staffGrants"), "supa_admin")
		await db.transaction(async tx => {
			const [order] = await tx.select().from(shopOrders).where(eq(shopOrders.id, id)).for("update")
			if (!order) throw new HTTPException(404, { message: "Order not found." })
			const status = order.fulfilmentStatus
			const conflict = () => new HTTPException(409, { message: "This action is unavailable at the current order status. Refresh the order." })
			const update: Partial<typeof shopOrders.$inferInsert> = {}
			let note: string | undefined
			let amount: number | undefined
			if ((input.action === "approve_budget" || input.action === "cancel") && !admin) {
				throw new HTTPException(403, { message: "Supa Admin permission required." })
			}
			if (input.action !== "claim" && !admin && order.assigneeId !== userId) {
				throw new HTTPException(403, { message: "Claim the order before working on it." })
			}
			switch (input.action) {
				case "claim":
					if (status !== "new" || order.assigneeId) throw conflict()
					update.assigneeId = userId
					update.fulfilmentStatus = "claimed"
					break
				case "release":
					if (status !== "claimed" || order.vendor) throw conflict()
					update.assigneeId = null
					update.fulfilmentStatus = "new"
					break
				case "block":
					if (status !== "claimed" && status !== "purchased") throw conflict()
					update.fulfilmentStatus = "blocked"
					note = input.reason
					break
				case "resume":
					if (status !== "blocked") throw conflict()
					update.fulfilmentStatus = order.vendor ? "purchased" : "claimed"
					break
				case "request_budget":
					if ((status !== "claimed" && status !== "blocked") || order.vendor || input.amount <= (order.approvedUsdCents ?? order.budgetUsdCents)) throw conflict()
					update.requestedUsdCents = input.amount
					amount = input.amount
					break
				case "approve_budget":
					if ((status !== "claimed" && status !== "blocked") || order.vendor || order.requestedUsdCents !== input.amount) throw conflict()
					update.approvedUsdCents = input.amount
					update.requestedUsdCents = null
					amount = input.amount
					note = input.reason
					break
				case "purchase": {
					if (status !== "claimed" || order.vendor) throw conflict()
					if (input.amount > (order.approvedUsdCents ?? order.budgetUsdCents)) {
						throw new HTTPException(409, { message: "Request budget approval before buying." })
					}
					const [buyer] = await tx.select({ banned: users.banned }).from(users).where(eq(users.id, order.userId)).for("update")
					if (buyer?.banned) throw new HTTPException(409, { message: "This participant is banned. Ask Supa Admin to review the order." })
					update.fulfilmentStatus = "purchased"
					update.vendor = input.vendor
					update.purchaseReference = input.reference || null
					update.actualUsdCents = input.amount
					update.actualLocalMinor = input.local?.amount ?? null
					update.currency = input.local?.currency ?? null
					update.requestedUsdCents = null
					amount = input.amount
					break
				}
				case "fulfil":
					if (status !== "purchased") throw conflict()
					update.fulfilmentStatus = "fulfilled"
					update.fulfilledAt = new Date()
					update.trackingId = input.trackingUrl || null
					update.trackingNumber = input.trackingNumber || null
					update.carrier = input.carrier || null
					break
				case "request_cancel":
					if (status !== "claimed" && status !== "blocked" && status !== "purchased") throw conflict()
					update.fulfilmentStatus = "blocked"
					note = input.reason
					break
				case "note":
					note = input.reason
					break
				case "cancel":
					if (status === "cancelled" || status === "fulfilled") throw conflict()
					if (order.vendor && !input.vendorOutcome) throw new HTTPException(400, { message: "Record what happened with the vendor." })
					if (order.vendor && typeof input.restoreStock !== "boolean") throw new HTTPException(400, { message: "Choose whether to restore stock." })
					note = input.vendorOutcome ? `${input.reason}\nVendor outcome — ${input.vendorOutcome}` : input.reason
					await changeBooks(tx, { userId: order.userId, actorId: userId, delta: order.totalPrice, reason: note, orderId: id, kind: "refund" })
					if (!order.vendor || input.restoreStock) {
						await tx.update(regionalItemAvailabilities).set({ quantity: sql`${regionalItemAvailabilities.quantity} + ${order.quantity}` })
							.where(and(eq(regionalItemAvailabilities.itemId, order.itemId), eq(regionalItemAvailabilities.regionId, order.regionId)))
					}
					update.fulfilmentStatus = "cancelled"
					update.requestedUsdCents = null
					break
			}
			if (Object.keys(update).length) await tx.update(shopOrders).set(update).where(eq(shopOrders.id, id))
			await tx.insert(fulfilmentActivity).values({ orderId: id, actorId: userId, action: input.action, note, amountUsdCents: amount })
		})
		return c.json({ message: "Order updated." }, 200)
	})
