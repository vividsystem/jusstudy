export const staffPermissions = ["review_t1", "review_t2", "review_lead", "shop_manager", "fulfiller", "supa_admin"] as const
export type StaffPermission = typeof staffPermissions[number]
export const reviewPermissions = ["review_t1", "review_t2"] as const
export const fulfilmentStatuses = ["new", "claimed", "purchased", "fulfilled", "blocked", "cancelled"] as const
export type FulfilmentStatus = typeof fulfilmentStatuses[number]

export function hasPermission(grants: readonly StaffPermission[], ...permissions: StaffPermission[]) {
	return grants.includes("supa_admin") || permissions.some(permission => grants.includes(permission))
}
