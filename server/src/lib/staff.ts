import { eq } from "drizzle-orm"
import { z } from "zod"
import db from "@server/services/db"
import { staffGrants } from "@server/services/db/schema"
import type { StaffPermission } from "@shared/staff"
import { isStagingStaffFixture } from "./staging"

type StaffIdentity = { id: string; banned: boolean; slackId: string; email: string; emailVerified: boolean }
type NdaStatus = "signed" | "not_signed" | "unavailable"
const ndaResponse = z.object({ status: z.enum(["signed", "not_signed"]), nda_version: z.string().min(1) })
const freshness = 60_000
const cached = new Map<string, { status: NdaStatus; until: number }>()
const pending = new Map<string, Promise<NdaStatus>>()
let retryAfter = 0

export async function getStaffGrants(userId: string): Promise<StaffPermission[]> {
	return (await db.select({ permission: staffGrants.permission }).from(staffGrants)
		.where(eq(staffGrants.userId, userId))).map(row => row.permission)
}

export async function checkNda(user: StaffIdentity): Promise<NdaStatus> {
	// Synthetic staging identities have no real Hack Club NDA record.
	if (isStagingStaffFixture(user)) return "signed"
	const identity = /^[UW][A-Z0-9]{8,20}$/i.test(user.slackId) ? user.slackId.toUpperCase()
		: user.emailVerified ? user.email.trim().toLowerCase() : null
	if (!identity) return "not_signed"
	const prior = cached.get(identity)
	if (prior && prior.until > Date.now()) return prior.status
	const inflight = pending.get(identity)
	if (inflight) return inflight
	if (retryAfter > Date.now()) return "unavailable"

	const lookup = (async (): Promise<NdaStatus> => {
		try {
			const res = await fetch(`https://nda.hackclub.com/api/v1/nda_status/${encodeURIComponent(identity)}`, {
				signal: AbortSignal.timeout(3500),
				cache: "no-store",
			})
			if (res.status === 429) retryAfter = Date.now() + (Number(res.headers.get("Retry-After")) || 1) * 1000
			if (!res.ok) return "unavailable"
			const parsed = ndaResponse.safeParse(await res.json())
			if (!parsed.success) return "unavailable"
			if (cached.size >= 1000) cached.delete(cached.keys().next().value!)
			cached.set(identity, { status: parsed.data.status, until: Date.now() + freshness })
			return parsed.data.status
		} catch {
			return "unavailable"
		} finally {
			pending.delete(identity)
		}
	})()
	pending.set(identity, lookup)
	return lookup
}

export async function getStaffAccess(user: StaffIdentity) {
	const grants = user.banned ? [] : await getStaffGrants(user.id)
	const nda = grants.length ? await checkNda(user) : null
	return { grants, nda }
}
