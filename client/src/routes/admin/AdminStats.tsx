import { client } from "@client/lib/api-client"
import { requireStaffLoader } from "@client/lib/staff"
import { useUser } from "@client/lib/useUser"
import { useQuery } from "@tanstack/react-query"

export const clientLoader = requireStaffLoader("supa_admin")
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const age = (date: string | null) => date ? `${Math.max(0, Math.floor((Date.now() - Date.parse(date)) / 86400000))} days` : "—"

export default function AdminStatsPage() {
	const user = useUser()
	const { data, error, isPending } = useQuery({
		queryKey: ["adminStats", user.id], meta: { silent: true },
		queryFn: async () => {
			const response = await client.api.admin.stats.$get()
			if (response.status !== 200) throw new Error("Could not load programme stats.")
			return response.json()
		},
	})
	if (error) return <p className="p-5" role="alert">{error.message}</p>
	if (isPending || !data) return <p className="p-5" role="status">Loading stats…</p>
	const pending = data.review.find(row => row.state === "pre-payout")?.payouts ?? 0
	const released = data.review.find(row => row.state === "finished")?.payouts ?? 0
	return <main className="mx-auto grid max-w-5xl gap-5 p-5">
		<h1 className="text-4xl">Programme stats</h1>
		<section className="rounded-xl border p-4">
			<h2 className="text-2xl">Review and book balances</h2>
			<p>Proposed books awaiting payout: {pending}</p>
			<p>Books recorded on finished payouts: {released}</p>
			<p>Average T1 turnaround: {data.turnaround.t1 === null ? "—" : `${data.turnaround.t1.toFixed(1)} hours`}</p>
			<p>Average T2 turnaround: {data.turnaround.t2 === null ? "—" : `${data.turnaround.t2.toFixed(1)} hours`}</p>
			<p>Manual adjustments: {data.adjustment?.total ?? 0} ({data.adjustment?.books ?? 0} net books)</p>
			<ul className="mt-3">
				{data.review.map(row => <li key={row.state}>
					{row.state === "pre-initial" ? "T1 review" : row.state === "pre-t2" ? "T2 review" : row.state}: {row.total}
					{["pre-initial", "pre-t2"].includes(row.state) && ` · oldest ${age(row.oldest)}`}
				</li>)}
			</ul>
		</section>
		<section className="overflow-x-auto rounded-xl border p-4">
			<h2 className="text-2xl">Fulfilment</h2>
			<table className="mt-3 w-full text-left">
				<thead><tr><th>Status</th><th>Orders</th><th>Budget</th><th>Spend</th><th>Oldest</th></tr></thead>
				<tbody>{data.orders.map(row => <tr key={row.status} className="border-t">
					<td className="capitalize">{row.status}</td><td>{row.total}</td>
					<td>{money.format((row.budget ?? 0) / 100)}</td><td>{money.format((row.spend ?? 0) / 100)}</td><td>{age(row.oldest)}</td>
				</tr>)}</tbody>
			</table>
		</section>
	</main>
}
