import { queryOptions, useQuery } from "@tanstack/react-query"
import type { ClientLoaderFunction, ClientLoaderFunctionArgs } from "react-router"
import { client } from "./api-client"
import { userContext } from "./context"
import { queryClient } from "./query-client"
import { hasPermission, type StaffPermission } from "@shared/staff"

export class StaffRequestError extends Error {
	constructor(message: string, public status: number, public code?: string) {
		super(message)
	}
}

export const staffAccessQuery = (id: string) => queryOptions({
	queryKey: ["staffAccess", id],
	meta: { silent: true },
	queryFn: async () => {
		const response = await client.api.admin.access.$get()
		if (response.status !== 200) throw new Error("Could not verify staff access.")
		return response.json()
	},
})

export const useStaffAccess = (id: string) => useQuery(staffAccessQuery(id))

export async function assertStaffAccess(context: ClientLoaderFunctionArgs["context"], ...permissions: StaffPermission[]) {
	const user = context.get(userContext)
	if (!user) throw new Response("Sign in before using staff tools.", { status: 401 })
	const access = await queryClient.fetchQuery({ ...staffAccessQuery(user.id), staleTime: 0 })
	if (!hasPermission(access.grants, ...permissions)) throw new Response("This staff permission is required.", { status: 403 })
	if (access.nda === "unavailable") throw new Response("NDA verification is unavailable. Try again shortly.", { status: 503 })
	if (access.nda !== "signed") throw new Response("Sign the current Hack Club NDA before using staff tools.", { status: 403 })
	return access
}

export function requireStaffLoader(...permissions: StaffPermission[]): ClientLoaderFunction {
	return async ({ context }) => {
		await assertStaffAccess(context, ...permissions)
		return null
	}
}
