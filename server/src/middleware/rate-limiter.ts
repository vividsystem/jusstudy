import type { MiddlewareHandler } from "hono";
import { getConnInfo } from "@hono/bun"
import type { Env } from "..";
import { ENV } from "@server/lib/config";
import { kvIncrementByOne } from "@server/services/kv";



async function userRateLimited(userId: string) {
	const short = await kvIncrementByOne(`rl:u:short:${userId}`, {
		expiration: ENV.RATE_LIMIT_SHORT_WINDOW_DURATION,
		upperBound: ENV.RATE_LIMIT_USER_SHORT_WINDOW_HITS
	})
	if (short[1] === 0) return true;

	const long = await kvIncrementByOne(`rl:u:long:${userId}`, {
		expiration: ENV.RATE_LIMIT_LONG_WINDOW_DURATION,
		upperBound: ENV.RATE_LIMIT_USER_LONG_WINDOW_HITS
	})

	return long[1] === 0
}

async function ipRateLimited(ip: string) {
	const short = await kvIncrementByOne(`rl:ip:short:${ip}`, {
		expiration: ENV.RATE_LIMIT_SHORT_WINDOW_DURATION,
		upperBound: ENV.RATE_LIMIT_IP_SHORT_WINDOW_HITS
	})
	if (short[1] === 0) return true;

	const long = await kvIncrementByOne(`rl:ip:long:${ip}`, {
		expiration: ENV.RATE_LIMIT_LONG_WINDOW_DURATION,
		upperBound: ENV.RATE_LIMIT_IP_LONG_WINDOW_HITS
	})

	return long[1] === 0
}

const whitelist = new Set(["/api/integrations/robert"])

export const rateLimiter = (): MiddlewareHandler<Env> => {
	return async (c, next) => {
		const user = c.get("user")
		if (whitelist.has(c.req.path)) return next()
		if (!user) {
			const ip = c.req.header("CF-Connecting-IP") || getConnInfo(c).remote.address

			if (!ip) {
				return c.json({ message: "Something went wrong" }, 500)
			}
			if (await ipRateLimited(ip)) {
				return c.json({ message: "Too many requests" }, 429)
			}
			return next()
		}

		if (await userRateLimited(user.id)) {
			return c.json({ message: "Too many requests" }, 429)
		}

		return next()
	}
}
