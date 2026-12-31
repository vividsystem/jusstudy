import { createClient } from "@redis/client"
import { ENV, STAGING } from "@server/lib/config"

const r = STAGING ? null : await createClient({ url: ENV.REDIS_URL }).connect()


/*
 * expiry stays the same after creation (if set)
 * inserts value 0 when key does not exist
 * returns first the current value and the increment
 */
export async function kvIncrementByOne(
	k: string,
	cfg?: {
		expiration?: number,
		upperBound?: number
	}
) {
	if (!r) throw new Error("Redis is disabled in staging")
	return await r.increx(k, {
		upperBound: cfg?.upperBound,
		expiration: cfg?.expiration ? {
			type: "EX",
			value: cfg.expiration,
			ENX: true
		} : undefined
	})
}
