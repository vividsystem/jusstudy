import { requireStaffLoader } from "@client/lib/staff"
export { default as ErrorBoundary } from "@client/components/admin/StaffAccessError"
import { Outlet } from "react-router"


export const clientLoader = requireStaffLoader("review_t1", "review_t2")
export default function ReviewerLayout() { return <Outlet /> }
