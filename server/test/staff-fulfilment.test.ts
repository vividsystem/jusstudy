import { expect, test } from "bun:test"
import { createHmac, randomUUID } from "node:crypto"
import { and, eq } from "drizzle-orm"

const database = process.env.REVIEW_TEST_DATABASE_URL
const secret = "review-fixture-only-session-secret-0000"
const origin = "http://localhost:5173"

test.skipIf(!database)("staff grants, NDA gates, and audited fulfilment transitions", async () => {
	if (!database || !["localhost", "127.0.0.1"].includes(new URL(database).hostname)) {
		throw new Error("Set REVIEW_TEST_DATABASE_URL to a migrated, disposable local database.")
	}
	const now = Date.now()
	Object.assign(process.env, {
		DATABASE_URL: database, REDIS_URL: process.env.REVIEW_TEST_REDIS_URL ?? "redis://localhost:6379",
		BETTER_AUTH_SECRET: secret, FRAUD_SIGNING_SECRET: "fixture-fraud-secret", CLIENT_URL: origin,
		CORS_ORIGIN: origin, SERVER_URL: "http://localhost:3000", START_DATE: new Date(now - 86_400_000).toISOString(),
		BOT_HOST: "http://localhost:58080", AWS_ENDPOINT_URL_S3: "http://localhost:58081", CDN_PUBLIC_ENDPOINT: "http://localhost:58081",
		BOT_ACCESS_TOKEN: "fixture", FRAUD_API_KEY: "fixture", HACKCLUB_AUTH_CLIENT_ID: "fixture",
		HACKCLUB_AUTH_CLIENT_SECRET: "fixture", AWS_ACCESS_KEY_ID: "fixture", AWS_SECRET_ACCESS_KEY: "fixture",
		HACKATIME_UID: "fixture", HACKATIME_SECRET: "fixture",
	})

	const { default: app } = await import("../src/index")
	const { default: db } = await import("../src/services/db")
	const { addresses, bookLedger, fulfilmentActivity, fulfilmentSessions, regionalItemAvailabilities,
		sessions, shopItems, shopOrders, shopRegions, staffGrants, users } = await import("../src/services/db/schema")
	const makeIdentity = (label: string) => ({
		id: randomUUID(), name: label, nickname: label, email: `${randomUUID()}@example.invalid`,
		slackId: `U${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
		yswsEligible: true, verificationStatus: "verified", coins: label === "buyer" ? 12 : 0,
		token: randomUUID(), sessionId: randomUUID(),
	})
	const admin = makeIdentity("admin")
	const lead = makeIdentity("lead")
	const one = makeIdentity("one")
	const two = makeIdentity("two")
	const buyer = makeIdentity("buyer")
	const unsigned = makeIdentity("unsigned")
	const offline = makeIdentity("offline")
	const identities = [admin, lead, one, two, buyer, unsigned, offline]
	await db.insert(users).values(identities)
	await db.insert(sessions).values(identities.map(user => ({
		id: user.sessionId, userId: user.id, token: user.token, expiresAt: new Date(now + 3_600_000),
	})))
	await db.insert(staffGrants).values([
		{ userId: admin.id, permission: "supa_admin" }, { userId: lead.id, permission: "review_lead" },
		{ userId: one.id, permission: "fulfiller" }, { userId: two.id, permission: "fulfiller" },
		{ userId: unsigned.id, permission: "supa_admin" }, { userId: unsigned.id, permission: "review_t1" },
		{ userId: unsigned.id, permission: "fulfiller" }, { userId: unsigned.id, permission: "shop_manager" },
		{ userId: offline.id, permission: "shop_manager" },
	])
	const [region] = await db.insert(shopRegions).values({ name: randomUUID() }).returning()
	const [item] = await db.insert(shopItems).values({ name: "Fixture notebook", description: "Fixture" }).returning()
	const [address] = await db.insert(addresses).values({ userId: buyer.id, firstname: "Hidden",
		lastname: "Recipient", address_first_line: "9 Hidden Street", city: "Test", state: "Test", postal_code: "00000", country: "Test" }).returning()
	await db.insert(regionalItemAvailabilities).values({ itemId: item!.id, regionId: region!.id, quantity: 4, price: 3, available: true })
	const originalFetch = globalThis.fetch
	globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
		const url = new URL(input instanceof Request ? input.url : input.toString())
		if (url.hostname === "nda.hackclub.com") {
			if (url.pathname.endsWith(offline.slackId)) return new Response(null, { status: 503 })
			return Response.json({ status: url.pathname.endsWith(unsigned.slackId) ? "not_signed" : "signed", nda_version: "fixture" })
		}
		if (url.port === "58080") return Response.json({ ok: true, channel: "fixture", ts: "fixture" })
		throw new Error("Unknown provider in staff fixture")
	}, originalFetch)
	function call(actor: typeof admin, route: string, method = "GET", body?: object) {
		const signature = createHmac("sha256", secret).update(actor.token).digest("base64")
		const cookie = encodeURIComponent(`${actor.token}.${signature}`)
		return app.request(`/api${route}`, { method, body: body ? JSON.stringify(body) : undefined,
			headers: { cookie: `better-auth.session_token=${cookie}`, origin, "content-type": "application/json" } })
	}

	try {
		expect((await call(unsigned, "/admin/stats")).status).toBe(403)
		const unsignedAccess = await call(unsigned, "/admin/access")
		expect(unsignedAccess.status).toBe(200)
		expect((await unsignedAccess.json() as { nda: string }).nda).toBe("not_signed")
		expect((await call(unsigned, `/admin/people?q=${buyer.nickname}`)).status).toBe(403)
		expect((await call(unsigned, `/admin/people/${buyer.id}`)).status).toBe(403)
		expect((await call(unsigned, `/admin/people/${buyer.id}/balance`, "POST", {
			delta: 1, expectedBalance: 0, requestId: randomUUID(), reason: "Test",
		})).status).toBe(403)
		expect((await call(unsigned, `/admin/people/${buyer.id}/permission`, "PUT", { permission: "review_t2", grant: true })).status).toBe(403)
		expect((await call(unsigned, `/admin/people/${buyer.id}/passkey-code`, "POST", { reset: false })).status).toBe(403)
		expect((await call(unsigned, "/admin/shop-summary")).status).toBe(403)
		expect((await call(unsigned, "/reviews/pending")).status).toBe(403)
		expect((await call(unsigned, "/fulfilment")).status).toBe(403)
		expect((await call(unsigned, "/fulfilment-auth")).status).toBe(403)
		expect((await call(offline, "/shop/items", "POST", { name: "test", description: "test", regions: {} })).status).toBe(503)
		const grants = `/admin/people/${buyer.id}/permission`
		expect((await call(lead, grants, "PUT", { permission: "supa_admin", grant: true })).status).toBe(403)
		expect((await call(lead, grants, "PUT", { permission: "review_t2", grant: true })).status).toBe(200)
		expect((await call(buyer, "/reviews/pending")).status).toBe(200)
		expect((await call(lead, grants, "PUT", { permission: "review_t2", grant: false })).status).toBe(200)
		expect((await call(buyer, "/reviews/pending")).status).toBe(403)

		const issue = (actor: typeof admin, id: string) => call(actor, `/admin/people/${id}/passkey-code`, "POST", { reset: false })
		expect((await issue(admin, admin.id)).status).toBe(403)
		const invitation = await issue(admin, one.id)
		expect(invitation.status).toBe(200)
		const { code } = await invitation.json() as { code: string }
		expect((await call(two, "/fulfilment-auth/enrol/options", "POST", { code })).status).toBe(403)
		expect((await call(one, "/fulfilment-auth/enrol/options", "POST", { code })).status).toBe(200)
		expect((await call(one, "/fulfilment")).status).toBe(403)

		const checkout = await call(buyer, "/shop/orders", "POST", { regionId: region!.id, addressId: address!.id,
			itemId: item!.id, quantity: 1, orderNotes: "Hidden delivery note" })
		expect(checkout.status, await checkout.clone().text()).toBe(201)
		const { order: { id } } = await checkout.json() as { order: { id: string } }
		const [order] = await db.select().from(shopOrders).where(eq(shopOrders.id, id))
		expect(order?.budgetUsdCents).toBe(1500)
		const route = `/fulfilment/${id}`
		const action = (actor: typeof admin, body: object) => call(actor, `${route}/action`, "POST", body)
		expect((await call(one, `${route}/address`, "POST")).status).toBe(403)
		await db.insert(fulfilmentSessions).values([one, two, admin].map(user => ({
			sessionId: user.sessionId, unlockedUntil: new Date(now + 600_000),
		}))).onConflictDoUpdate({ target: fulfilmentSessions.sessionId, set: { unlockedUntil: new Date(now + 600_000) } })
		const queue = await call(one, `/fulfilment?q=${id}`)
		expect(queue.status).toBe(200)
		expect(await queue.text()).not.toContain("Hidden")
		expect((await call(one, `${route}/address`, "POST")).status).toBe(403)
		const claims = await Promise.all([action(one, { action: "claim" }), action(two, { action: "claim" })])
		expect(claims.map(result => result.status).sort()).toEqual([200, 409])
		const assignee = claims[0]?.status === 200 ? one : two
		const shipping = await call(assignee, `${route}/address`, "POST")
		expect(shipping.status).toBe(200)
		expect(await shipping.text()).toContain("Hidden Street")
		expect((await db.select().from(fulfilmentActivity).where(and(eq(fulfilmentActivity.orderId, id), eq(fulfilmentActivity.action, "address_viewed")))).length).toBe(1)
		expect((await action(assignee, { action: "purchase", vendor: "Fixture", amount: 1700 })).status).toBe(409)
		expect((await action(assignee, { action: "request_budget", amount: 1700 })).status).toBe(200)
		expect((await action(assignee, { action: "approve_budget", amount: 1700, reason: "Shipping" })).status).toBe(403)
		expect((await action(admin, { action: "approve_budget", amount: 1700, reason: "Shipping" })).status).toBe(200)
		expect((await action(assignee, { action: "purchase", vendor: "Fixture", amount: 1701 })).status).toBe(409)
		expect((await action(assignee, { action: "purchase", vendor: "Fixture", amount: 1700 })).status).toBe(200)
		expect((await action(assignee, { action: "request_cancel", reason: "Vendor cannot deliver" })).status).toBe(200)
		expect((await action(assignee, { action: "cancel", reason: "Vendor cannot deliver" })).status).toBe(403)
		const cancellation = { action: "cancel", reason: "Vendor cannot deliver", vendorOutcome: "Vendor refunded", restoreStock: true }
		expect((await action(admin, cancellation)).status).toBe(200)
		expect((await action(admin, cancellation)).status).toBe(409)
		const [balance] = await db.select({ coins: users.coins }).from(users).where(eq(users.id, buyer.id))
		expect(balance?.coins).toBe(12)
		const change = { delta: 1.25, expectedBalance: 12, requestId: randomUUID(), reason: "Correction" }
		const balanceRoute = `/admin/people/${buyer.id}/balance`
		expect((await call(admin, balanceRoute, "POST", change)).status).toBe(200)
		expect((await call(admin, balanceRoute, "POST", change)).status).toBe(200)
		expect((await call(admin, balanceRoute, "POST", { ...change, requestId: randomUUID() })).status).toBe(409)
		expect(await db.select().from(bookLedger).where(and(eq(bookLedger.userId, buyer.id), eq(bookLedger.kind, "adjustment")))).toHaveLength(1)
		const visible = await call(buyer, `/shop/orders/${id}`)
		expect(visible.status).toBe(200)
		expect(await visible.text()).toContain("cancelled")
		await db.update(fulfilmentSessions).set({ unlockedUntil: new Date(now - 1000) }).where(eq(fulfilmentSessions.sessionId, one.sessionId))
		expect((await call(one, `${route}/address`, "POST")).status).toBe(403)
	} finally {
		globalThis.fetch = originalFetch
	}
}, 20_000)
