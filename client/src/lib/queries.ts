import { authClient } from "@client/lib/auth-client"
import { queryOptions } from "@tanstack/react-query"

export const userAccountsQuery = queryOptions({
	queryKey: ["userAccounts"],
	queryFn: async () => {
		const { data: accounts } = await authClient.listAccounts()
		return accounts
	}
})
