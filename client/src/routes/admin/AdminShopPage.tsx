import { client } from "@client/lib/api-client"
import { requireStaffLoader } from "@client/lib/staff"
import { useUser } from "@client/lib/useUser"
import { useQuery } from "@tanstack/react-query"
import { Link } from "react-router"

export const clientLoader = requireStaffLoader("shop_manager")
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })

export default function AdminShopPage() {
	const user = useUser()
	const { data, error, isPending } = useQuery({
		queryKey: ["shopSummary", user.id], meta: { silent: true },
		queryFn: async () => {
			const response = await client.api.admin["shop-summary"].$get()
			if (response.status !== 200) throw new Error("Could not load the shop summary.")
			return response.json()
		},
	})
	return <main className="mx-auto max-w-4xl p-5">
		<h1 className="text-4xl">Shop management</h1>
		<nav aria-label="Shop management" className="my-4 flex flex-wrap gap-3">
			<Link className="rounded-lg border p-3" to="/admin/shop/items">Manage items</Link>
			<Link className="rounded-lg border p-3" to="/admin/shop/regions">Manage regions</Link>
		</nav>
		<section className="rounded-xl border p-4">
			<h2 className="text-2xl">Order summary</h2>
			{isPending && <p role="status">Loading orders…</p>}
			{error && <p role="alert">{error.message}</p>}
			{data?.orders.length === 0 && <p>No orders yet.</p>}
			{!!data?.orders.length && <table className="w-full text-left">
				<thead><tr><th>Status</th><th>Orders</th><th>Budget</th><th>Spend</th></tr></thead>
				<tbody>{data.orders.map(row => <tr key={row.status} className="border-t">
					<td className="capitalize">{row.status}</td><td>{row.total}</td>
					<td>{usd.format((row.budget ?? 0) / 100)}</td><td>{usd.format((row.spend ?? 0) / 100)}</td>
				</tr>)}</tbody>
			</table>}
		</section>
	</main>
}
