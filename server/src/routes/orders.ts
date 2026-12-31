import { describeRoute, validator as zValidator } from "hono-openapi";
import type { Env } from "..";
import { Hono } from "hono";
import { successResponse, messageResponse, unauthorizedError, missingPermissionsError, internalServerError, notFoundError } from "@server/lib/responses";
import { OrderByIdResponseSchema, PlaceOrderRequest, PlaceOrderResponseSchema, UserOrdersResponseSchema } from "@shared/validation";
import db from "@server/services/db";
import { addresses, itemVariants, orderVariantSelection, shopItemOptions, shopItems, shopOrders, shopRegions, users, regionalItemAvailabilities, regionalItemVariantAvailabilities } from "@server/services/db/schema";
import { and, count, desc, eq, getTableColumns, gte, inArray, sql } from "drizzle-orm";
import { notifyOrderCreated } from "@server/services/slack/notify";
import { HTTPException } from "hono/http-exception";
import { budgetForBooks, changeBooks } from "@server/lib/books";
import { loggedInAndEligible } from "@server/middleware/auth";

const participantOrderColumns = {
	id: shopOrders.id, userId: shopOrders.userId, regionId: shopOrders.regionId, quantity: shopOrders.quantity,
	placedAt: shopOrders.placedAt, fulfilledAt: shopOrders.fulfilledAt, unitPrice: shopOrders.unitPrice,
	totalPrice: shopOrders.totalPrice, status: shopOrders.fulfilmentStatus, trackingId: shopOrders.trackingId,
	trackingNumber: shopOrders.trackingNumber, carrier: shopOrders.carrier,
}

export const orderRoutes = new Hono<Env>()
	.post(
		"/",
		describeRoute({
			responses: {
				201: successResponse(PlaceOrderResponseSchema),
				400: messageResponse("Bad request", [
					"You need to specify options and their variants!",
					"Not all options (or too many) given",
					"Not all options exist",
					"Some options do not correspond to the item to be ordered",
					"Not all variants exist",
					"Some variants are not valid",
					"Order too expensive",
					"Order too large",
					"Item not available"
				]),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: messageResponse("Not found", ["Item not found or not available", "Address not found", "Region not found", "User not found"]),
				500: internalServerError
			}
		}),
		zValidator("json", PlaceOrderRequest),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")
			const logger = c.get("logger")

			const data = c.req.valid("json")

			const [address] = await db
				.select()
				.from(addresses)
				.where(eq(addresses.id, data.addressId))
			if (!address) {
				return c.json({ message: "Address not found" }, 404)
			} else if (address.userId != user.id) {
				return c.json({ message: "Forbidden" }, 403)
			}

			const [region] = await db
				.select()
				.from(shopRegions)
				.where(eq(shopRegions.id, data.regionId))
			if (!region) {
				return c.json({ message: "Region not found" }, 404)
			}

			const { placedOrder, item } = await db.transaction(async (tx) => {
				const [item] = await tx
					.select({
						...getTableColumns(shopItems),
						price: regionalItemAvailabilities.price,
						quantity: regionalItemAvailabilities.quantity,
						available: regionalItemAvailabilities.available
					})
					.from(shopItems)
					.innerJoin(regionalItemAvailabilities, and(
						eq(regionalItemAvailabilities.regionId, region.id),
						eq(regionalItemAvailabilities.itemId, shopItems.id)
					))
					.where(eq(shopItems.id, data.itemId))
				if (!item) {
					throw new HTTPException(404, { message: "Item not found or not available" })
				} else if (item.quantity !== null && item.quantity < data.quantity) {
					throw new HTTPException(400, { message: "Order too large" })
				} else if (!item.available) {

					throw new HTTPException(400, { message: "Item not available" })
				}

				const [expectedOptions] = await tx
					.select({ n: count() })
					.from(shopItemOptions)
					.where(eq(shopItemOptions.itemId, data.itemId))
				if (!expectedOptions) {
					logger.error({ itemId: data.itemId, regionId: region.id })
					throw new HTTPException(500, { message: "Something went wrong" })
				}
				if (expectedOptions.n > 0 && !data.optionVariants) {
					throw new HTTPException(400, { message: "You need to specify options and their variants!" })
				}

				const optIds = Object.keys(data.optionVariants || [])
				if (optIds.length != expectedOptions.n) {
					throw new HTTPException(400, { message: "Not all options (or too many) given" })
				}
				const variantIds = Object.values(data.optionVariants || [])

				const options = await tx
					.select()
					.from(shopItemOptions)
					.where(inArray(shopItemOptions.id, optIds))
				if (options.length != expectedOptions.n) {
					throw new HTTPException(400, { message: "Not all options exist" })
				}

				const validOptions = !options.some(opt => opt.itemId != item.id)
				if (!validOptions) {
					throw new HTTPException(400, { message: "Some options do not correspond to the item to be ordered" })
				}

				const variants = await tx
					.select({
						...getTableColumns(itemVariants),
						additionalPrice: regionalItemVariantAvailabilities.price
					})
					.from(itemVariants)
					.innerJoin(regionalItemVariantAvailabilities, and(
						eq(regionalItemVariantAvailabilities.regionId, region.id),
						eq(regionalItemVariantAvailabilities.variantId, itemVariants.id)
					))
					.where(inArray(itemVariants.id, variantIds))
				if (variants.length != expectedOptions.n) {
					throw new HTTPException(400, { message: "Not all variants exist" })
				}

				const validVariants = !variants.some(variant => (
					!data.optionVariants ||
					data.optionVariants[variant.optionId] != variant.id
				))
				if (!validVariants) {
					throw new HTTPException(400, { message: "Some variants are not valid" })
				}

				const variantCost: number = variants.reduce((acc, curr) => curr.additionalPrice + acc, 0)
				const itemCost = (item.price + variantCost)
				const totalCost = Math.fround(itemCost * data.quantity)
				const budgetUsdCents = budgetForBooks(totalCost)
				if (!Number.isFinite(totalCost) || totalCost < 0 || budgetUsdCents > 100_000_000) {
					throw new HTTPException(400, { message: "Order too expensive" })
				}

				const [u] = await tx.select().from(users).where(eq(users.id, user.id))
				if (!u) {
					throw new HTTPException(404, { message: "User not found" })
				} else if (u.coins < totalCost) {
					throw new HTTPException(400, { message: "Order too expensive" })
				}

				const [placedOrder] = await tx
					.insert(shopOrders)
					.values({
						quantity: data.quantity,
						userId: u.id,
						itemId: item.id,
						addressId: address.id,
						unitPrice: itemCost,
						totalPrice: totalCost,
						budgetUsdCents,
						regionId: region.id,
						orderNotes: data.orderNotes
					}).returning()
				if (!placedOrder) {
					logger.error({ userId: user.id, itemId: item.id }, "Could not place order")
					throw new HTTPException(500, { message: "Something went wrong" })
				}

				const opts = Object.entries(data.optionVariants || {})
					.map(([optionId, variantId]) => ({ optionId, variantId, orderId: placedOrder.id }))
				if (opts.length !== 0) {
					const selection = await tx.insert(orderVariantSelection).values(opts).returning()
					if (selection.length == 0) {
						logger.error({ userId: user.id, orderId: placedOrder.id }, "Could not save variant selection")
						throw new HTTPException(500, { message: "Something went wrong" })
					}
				}

				await changeBooks(tx, { userId: u.id, actorId: u.id, delta: -totalCost, kind: "purchase",
					orderId: placedOrder.id, reason: "Shop checkout" })

				if (item.quantity != null) {
					const [reservedStock] = await tx
						.update(regionalItemAvailabilities)
						.set({ quantity: sql`${regionalItemAvailabilities.quantity} - ${data.quantity}` })
						.where(and(
							eq(regionalItemAvailabilities.regionId, region.id),
							eq(regionalItemAvailabilities.itemId, item.id),
							gte(regionalItemAvailabilities.quantity, data.quantity)
						)).returning({ itemId: regionalItemAvailabilities.itemId })
					if (!reservedStock) {
						throw new HTTPException(400, { message: "Order too large" })
					}
				}
				return { placedOrder, item, totalCost }
			})

			const res = await notifyOrderCreated({
				slackUserId: user.slackId,
				orderId: placedOrder.id,
				itemName: item.name,
				quantity: placedOrder.quantity,
				cost: placedOrder.totalPrice
			})
			if (!res.ok) {
				logger.warn({ orderId: placedOrder.id, res, userId: user.id }, "notification order creation failed")
			}

			return c.json({ order: { id: placedOrder.id, itemId: placedOrder.itemId, quantity: placedOrder.quantity,
				placedAt: placedOrder.placedAt, totalPrice: placedOrder.totalPrice } }, 201)
		})
	.get(
		"/:orderId",
		describeRoute({
			responses: {
				200: successResponse(OrderByIdResponseSchema),
				401: unauthorizedError,
				403: missingPermissionsError,
				404: notFoundError
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")
			const orderId = c.req.param("orderId")


			const order = await db.select({ ...participantOrderColumns, itemId: shopOrders.itemId }).from(shopOrders)
				.where(and(eq(shopOrders.id, orderId), eq(shopOrders.userId, user.id)))
			if (order.length == 0) {
				return c.json({ message: "Resource not found" }, 404)
			} else if (order[0]!.userId != user.id) {
				return c.json({ message: "Forbidden" }, 403)
			}

			return c.json({ order: order[0]! }, 200)
		})
	.get(
		"/",
		describeRoute({
			responses: {
				200: successResponse(UserOrdersResponseSchema),
				401: unauthorizedError
			}
		}),
		loggedInAndEligible,
		async (c) => {
			const user = c.get("user")

			const orders = await db.select({
				...participantOrderColumns,
				item: {
					id: shopItems.id,
					name: shopItems.name,
					image: shopItems.image
				}
			})
				.from(shopOrders)
				.innerJoin(shopItems, eq(shopItems.id, shopOrders.itemId))
				.where(eq(shopOrders.userId, user.id))
				.orderBy(desc(shopOrders.placedAt))

			return c.json({ orders: orders }, 200)
		})
