import {
	generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
	type AuthenticationResponseJSON, type RegistrationResponseJSON,
} from "@simplewebauthn/server"
import { Hono } from "hono"
import { createMiddleware } from "hono/factory"
import { HTTPException } from "hono/http-exception"
import { and, eq, gt } from "drizzle-orm"
import { z } from "zod"
import { validator } from "hono-openapi"
import type { Env } from ".."
import { ENV } from "@server/lib/config"
import { enrolmentDigest } from "@server/lib/fulfilment-enrolment"
import { requireStaff } from "@server/middleware/auth"
import db from "@server/services/db"
import { fulfilmentInvites, fulfilmentPasskeys, fulfilmentSessions } from "@server/services/db/schema"

const origin = new URL(ENV.CORS_ORIGIN)
const rpID = origin.hostname
const challengeLifetime = 3 * 60_000
const unlockLifetime = 10 * 60_000

async function saveChallenge(sessionId: string, kind: "registration" | "authentication", challenge: string) {
	const state = { challenge, challengeKind: kind, challengeExpiresAt: new Date(Date.now() + challengeLifetime) }
	await db.insert(fulfilmentSessions).values({ sessionId, ...state })
		.onConflictDoUpdate({ target: fulfilmentSessions.sessionId, set: state })
}

async function consumeChallenge(sessionId: string, kind: "registration" | "authentication") {
	const [state] = await db.select().from(fulfilmentSessions).where(eq(fulfilmentSessions.sessionId, sessionId))
	if (!state?.challenge) throw new HTTPException(400, { message: "Start a new passkey challenge." })
	const [consumed] = await db.update(fulfilmentSessions)
		.set({ challenge: null, challengeKind: null, challengeExpiresAt: null })
		.where(and(eq(fulfilmentSessions.sessionId, sessionId), eq(fulfilmentSessions.challenge, state.challenge),
			eq(fulfilmentSessions.challengeKind, kind), gt(fulfilmentSessions.challengeExpiresAt, new Date())))
		.returning({ sessionId: fulfilmentSessions.sessionId })
	if (!consumed) throw new HTTPException(400, { message: "Start a new passkey challenge." })
	return state.challenge
}

export const requireFulfilmentUnlock = createMiddleware<Env>(async (c, next) => {
	const sessionId = c.get("session")?.id
	const [state] = sessionId ? await db.select({ unlockedUntil: fulfilmentSessions.unlockedUntil })
		.from(fulfilmentSessions).where(and(eq(fulfilmentSessions.sessionId, sessionId),
			gt(fulfilmentSessions.unlockedUntil, new Date()))) : []
	if (!state) return c.json({ message: "Verify your passkey to open fulfilment.", code: "fulfilment_locked" }, 403)
	await next()
})

const code = z.string().regex(/^[A-Za-z0-9_-]{32}$/)
const response = z.object({ id: z.string(), type: z.literal("public-key"), response: z.record(z.string(), z.unknown()) }).passthrough()

export const fulfilmentAuthRoute = new Hono<Env>()
	.use("*", requireStaff("fulfiller"))
	.get("/", async c => {
		const session = c.get("session")!
		const user = c.get("user")!
		const [[key], [state]] = await Promise.all([
			db.select({ id: fulfilmentPasskeys.credentialId }).from(fulfilmentPasskeys).where(eq(fulfilmentPasskeys.userId, user.id)),
			db.select({ until: fulfilmentSessions.unlockedUntil }).from(fulfilmentSessions)
				.where(and(eq(fulfilmentSessions.sessionId, session.id), gt(fulfilmentSessions.unlockedUntil, new Date()))),
		])
		return c.json({ enrolled: Boolean(key), unlockedUntil: state?.until ?? null })
	})
	.post("/enrol/options", validator("json", z.object({ code })), async c => {
		const user = c.get("user")!
		const [invite] = await db.select({ userId: fulfilmentInvites.userId }).from(fulfilmentInvites).where(and(
			eq(fulfilmentInvites.userId, user.id), eq(fulfilmentInvites.codeDigest, enrolmentDigest(c.req.valid("json").code)),
			gt(fulfilmentInvites.expiresAt, new Date())))
		if (!invite) return c.json({ message: "The enrolment code is invalid or expired." }, 403)
		const options = await generateRegistrationOptions({
			rpID, rpName: "Jus’Study fulfilment", userName: user.nickname,
			userID: new TextEncoder().encode(user.id), timeout: challengeLifetime, attestationType: "none",
			authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
		})
		await saveChallenge(c.get("session")!.id, "registration", options.challenge)
		return c.json(options)
	})
	.post("/enrol/verify", validator("json", z.object({ code, response })), async c => {
		const userId = c.get("user")!.id
		const input = c.req.valid("json")
		const challenge = await consumeChallenge(c.get("session")!.id, "registration")
		const verification = await verifyRegistrationResponse({
			response: input.response as unknown as RegistrationResponseJSON, expectedChallenge: challenge,
			expectedOrigin: origin.origin, expectedRPID: rpID, requireUserVerification: true,
		}).catch(() => null)
		if (!verification?.verified) return c.json({ message: "Passkey enrolment failed. Try again." }, 400)
		const credential = verification.registrationInfo.credential
		await db.transaction(async tx => {
			const [invite] = await tx.delete(fulfilmentInvites).where(and(eq(fulfilmentInvites.userId, userId),
				eq(fulfilmentInvites.codeDigest, enrolmentDigest(input.code)), gt(fulfilmentInvites.expiresAt, new Date()))).returning()
			if (!invite) throw new HTTPException(403, { message: "The enrolment code is invalid or expired." })
			const [saved] = await tx.insert(fulfilmentPasskeys).values({
				userId, credentialId: credential.id, publicKey: Buffer.from(credential.publicKey).toString("base64url"),
				counter: credential.counter,
			}).onConflictDoNothing().returning()
			if (!saved) throw new HTTPException(409, { message: "This account or passkey is already enrolled." })
		})
		return c.json({ message: "Passkey enrolled." })
	})
	.post("/unlock/options", async c => {
		const [key] = await db.select().from(fulfilmentPasskeys).where(eq(fulfilmentPasskeys.userId, c.get("user")!.id))
		if (!key) return c.json({ message: "Enrol a fulfilment passkey first." }, 403)
		const options = await generateAuthenticationOptions({
			rpID, userVerification: "required", timeout: challengeLifetime, allowCredentials: [{ id: key.credentialId }],
		})
		await saveChallenge(c.get("session")!.id, "authentication", options.challenge)
		return c.json(options)
	})
	.post("/unlock/verify", validator("json", z.object({ response })), async c => {
		const sessionId = c.get("session")!.id
		const challenge = await consumeChallenge(sessionId, "authentication")
		const result = await db.transaction(async tx => {
			const [key] = await tx.select().from(fulfilmentPasskeys)
				.where(eq(fulfilmentPasskeys.userId, c.get("user")!.id)).for("update")
			if (!key) return null
			const result = await verifyAuthenticationResponse({
				response: c.req.valid("json").response as unknown as AuthenticationResponseJSON,
				expectedChallenge: challenge, expectedOrigin: origin.origin, expectedRPID: rpID, requireUserVerification: true,
				credential: { id: key.credentialId, counter: key.counter, publicKey: new Uint8Array(Buffer.from(key.publicKey, "base64url")) },
			}).catch(() => null)
			if (!result?.verified) return null
			await tx.update(fulfilmentPasskeys).set({ counter: result.authenticationInfo.newCounter })
				.where(eq(fulfilmentPasskeys.userId, key.userId))
			const unlockedUntil = new Date(Date.now() + unlockLifetime)
			const [state] = await tx.update(fulfilmentSessions).set({ unlockedUntil })
				.where(eq(fulfilmentSessions.sessionId, sessionId)).returning()
			return state?.unlockedUntil
		})
		if (!result) return c.json({ message: "Passkey verification failed. Try again." }, 403)
		return c.json({ unlockedUntil: result })
	})
	.post("/lock", async c => {
		await db.update(fulfilmentSessions).set({ challenge: null, unlockedUntil: null })
			.where(eq(fulfilmentSessions.sessionId, c.get("session")!.id))
		return c.json({ message: "Fulfilment locked." })
	})
