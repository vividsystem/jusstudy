import { requireStaffLoader, useStaffAccess } from "@client/lib/staff"
import { useUser } from "@client/lib/useUser"
import { hasPermission } from "@shared/staff"
import { NavLink, Outlet } from "react-router"

export { default as ErrorBoundary } from "@client/components/admin/StaffAccessError"
export const clientLoader = requireStaffLoader("review_t1", "review_t2", "review_lead", "shop_manager", "supa_admin")

export default function AdminLayout() {
	const user = useUser()
	const { data } = useStaffAccess(user.id)
	const permissions = data?.grants ?? []
	return <div className="min-w-0 flex-1">
		<nav aria-label="Admin" className="flex flex-wrap gap-4 border-b border-dark-red p-4 text-lg [&_a.active]:underline">
			<NavLink end to="/admin">Admin</NavLink>
			{hasPermission(permissions, "review_t1", "review_t2") && <NavLink to="/reviews">Reviews</NavLink>}
			{hasPermission(permissions, "supa_admin") && <NavLink to="/admin/stats">Stats</NavLink>}
			{hasPermission(permissions, "shop_manager") && <NavLink to="/admin/shop">Shop</NavLink>}
			{hasPermission(permissions, "fulfiller") && <NavLink to="/fulfilment">Fulfilment</NavLink>}
		</nav>
		<Outlet />
	</div>
}
