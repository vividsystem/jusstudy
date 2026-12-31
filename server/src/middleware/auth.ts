import type { TypedResponse } from "hono"
import { createMiddleware } from "hono/factory"
import type { Env } from ".."
import { checkNda, getStaffAccess, getStaffGrants } from "@server/lib/staff"
import { hasPermission, type StaffPermission } from "@shared/staff"

export type LoggedInEnv = {
	Variables: Env["Variables"] & { user: NonNullable<Env["Variables"]["user"]> }
}

type ErrorBody = { message: string }
type Unauthorized = TypedResponse<ErrorBody, 401, "json">
type Forbidden = TypedResponse<ErrorBody, 403, "json">
type Unavailable = TypedResponse<ErrorBody, 503, "json">

export async function hasStaffPermission(user: LoggedInEnv["Variables"]["user"], ...permissions: StaffPermission[]) {
	if (user.banned) return false
	return hasPermission(await getStaffGrants(user.id), ...permissions) && await checkNda(user) === "signed"
}

const eligibleOrStaff = (...permissions: StaffPermission[]) =>
	createMiddleware<LoggedInEnv, string, {}, Unauthorized | Forbidden>(async (c, next) => {
		const user = c.get("user")
		if (!user) return c.json({ message: "Unauthorized" }, 401)
		if (user.banned || (!user.yswsEligible && !await hasStaffPermission(user, ...permissions))) {
			return c.json({ message: "Forbidden" }, 403)
		}
		await next()
	})

export const loggedInAndEligible = eligibleOrStaff("supa_admin")
export const eligibleOrReviewer = eligibleOrStaff("review_t1", "review_t2")

export const requireStaff = (...permissions: StaffPermission[]) => createMiddleware<LoggedInEnv, string, {}, Unauthorized | Forbidden | Unavailable>(async (c, next) => {
	const user = c.get("user")
	if (!user) return c.json({ message: "Unauthorized" }, 401)
	c.header("Cache-Control", "no-store")
	const { grants, nda } = await getStaffAccess(user)
	if (!hasPermission(grants, ...permissions)) return c.json({ message: "This staff permission is required." }, 403)
	if (nda === "unavailable") return c.json({ message: "NDA verification is unavailable. Try again shortly." }, 503)
	if (nda !== "signed") return c.json({ message: "Sign the current Hack Club NDA before using staff tools." }, 403)
	c.set("staffGrants", grants)
	await next()
})
