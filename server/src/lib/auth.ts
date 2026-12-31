import db from "@server/services/db"
import { accounts } from "@server/services/db/schema"
import { and, eq } from "drizzle-orm"
import { auth } from "@server/auth"

export async function getHackatimeAccessToken(headers: Headers) {
	const accounts = await auth.api.listUserAccounts({ headers })
	const htAccount = accounts.find((a) => a.providerId === "hackatime")
	if (!htAccount) {
		return null
	}

	const token = await auth.api.getAccessToken({
		headers: headers,
		body: {
			accountId: htAccount.id
		}
	})

	return token
}

export async function getHackatimeOwnerToken(userId: string) {
	const [account] = await db.select({ id: accounts.id, scope: accounts.scope }).from(accounts)
		.where(and(eq(accounts.userId, userId), eq(accounts.providerId, "hackatime")))
		.limit(1)
	if (!account || (account.scope && !account.scope.split(/[ ,]+/).includes("read"))) return null

	try {
		return await auth.api.getAccessToken({ body: { accountId: account.id, userId } })
	} catch {
		return null
	}
}
