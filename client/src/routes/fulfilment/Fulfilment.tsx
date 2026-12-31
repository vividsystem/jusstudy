import { startAuthentication, startRegistration } from "@simplewebauthn/browser"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { InferRequestType, InferResponseType } from "hono/client"
import { useEffect, useState, type FormEvent, type ReactNode } from "react"
import { Link } from "react-router"
import { client } from "@client/lib/api-client"
import { requireStaffLoader, StaffRequestError } from "@client/lib/staff"
import { useUser } from "@client/lib/useUser"
import { fulfilmentStatuses, type FulfilmentStatus } from "@shared/staff"

export { default as ErrorBoundary } from "@client/components/admin/StaffAccessError"
export const clientLoader = requireStaffLoader("fulfiller")
const authentication = client.api["fulfilment-auth"]
const ordersApi = client.api.fulfilment
const actionsApi = ordersApi[":id"].action.$post
type Action = InferRequestType<typeof actionsApi>["json"]
type Order = InferResponseType<typeof ordersApi.$get, 200>["orders"][number]
type Address = InferResponseType<typeof ordersApi[":id"]["address"]["$post"], 200>
const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })
const usd = (amount: number) => currency.format(amount / 100)
const date = (value: string) => new Date(value).toLocaleDateString()
const button = "rounded-lg border border-dark-red px-3 py-2 hover:bg-dark-red/10 disabled:opacity-55"
const primary = "rounded-lg bg-dark-red px-3 py-2 text-egg-yellow disabled:opacity-55"
const input = "min-w-0 rounded border border-dark-red/50 px-2 py-1.5"
const panel = "rounded-xl border border-dark-red/50 p-4"

export default function Fulfilment() {
	const user = useUser()
	const cache = useQueryClient()
	const accessKey = ["fulfilment", user.id, "access"]
	const [code, setCode] = useState("")
	const access = useQuery({
		queryKey: accessKey, gcTime: 0, staleTime: 0, meta: { silent: true }, retry: false,
		queryFn: async () => {
			const result = await authentication.$get()
			if (result.status !== 200) throw new Error("Could not verify fulfilment access. Check your Hack Club NDA and permissions.")
			return result.json()
		},
	})
	const expiry = access.data?.unlockedUntil
	const [expiredAt, setExpiredAt] = useState<string | null>(null)
	const unlocked = Boolean(expiry && expiry !== expiredAt && !access.error && !access.isPending)
	useEffect(() => {
		if (!expiry) return
		const timer = window.setTimeout(() => setExpiredAt(expiry), Math.max(0, Date.parse(expiry) - Date.now()))
		return () => window.clearTimeout(timer)
	}, [expiry])

	const verify = useMutation({
		meta: { silent: true },
		mutationFn: async (action: "unlock" | "enrol" | "lock") => {
			if (action === "lock") {
				setExpiredAt(expiry ?? null)
				const result = await authentication.lock.$post()
				if (result.status !== 200) throw new Error("Could not lock the server session. Try again.")
			} else if (action === "enrol") {
				const options = await authentication.enrol.options.$post({ json: { code } })
				if (options.status !== 200) throw new Error("The enrolment code is invalid or expired.")
				const response = await startRegistration({ optionsJSON: await options.json() as Parameters<typeof startRegistration>[0]["optionsJSON"] })
				const check = await authentication.enrol.verify.$post({ json: { code, response: { ...response, response: { ...response.response } } } })
				if (check.status !== 200) throw new Error("Passkey enrolment failed. Request a fresh code if it has expired.")
				setCode("")
			} else {
				const options = await authentication.unlock.options.$post()
				if (options.status !== 200) throw new Error("Could not start passkey verification.")
				const response = await startAuthentication({ optionsJSON: await options.json() as Parameters<typeof startAuthentication>[0]["optionsJSON"] })
				const check = await authentication.unlock.verify.$post({ json: { response: { ...response, response: { ...response.response } } } })
				if (check.status !== 200) throw new Error("Could not verify this passkey. Try again.")
			}
		},
		onSettled: async () => { await cache.invalidateQueries({ queryKey: accessKey }) },
	})
	const relock = () => {
		if (expiry) setExpiredAt(expiry)
		void access.refetch()
	}

	return <main className="mx-auto min-w-0 max-w-[100rem] flex-1 px-4 py-6 lg:px-7">
		<header className="mb-5 flex flex-wrap items-center justify-between gap-3">
			<div><Link to="/home" className="text-sm underline">Jus’Study home</Link><h1 className="text-4xl">Fulfilment</h1></div>
			{unlocked && <button className={button} onClick={() => verify.mutate("lock")}>Lock fulfilment</button>}
		</header>
		{verify.error && <p className="mb-3" role="alert">{verify.error.message}</p>}
		{access.error && <p role="alert">{access.error.message} <button type="button" className="underline" onClick={() => void access.refetch()}>Try again</button></p>}
		{access.isPending && <p role="status">Checking access…</p>}
		{!unlocked && access.data && !access.error && <section className={`${panel} max-w-lg`}>
			<h2 className="mb-2 text-2xl">{access.data.enrolled ? "Verify your passkey" : "Set up a fulfilment passkey"}</h2>
			{access.data.enrolled ? <>
				<p className="mb-3">Unlock fulfilment for 10 minutes with your enrolled passkey.</p>
				<button type="button" className={primary} disabled={verify.isPending} onClick={() => verify.mutate("unlock")}>Verify and unlock</button>
			</> : <form onSubmit={event => { event.preventDefault(); verify.mutate("enrol") }} className="grid gap-3">
				<p>Ask a Supa Admin for an enrolment code for your account.</p>
				<label className="grid gap-1">Enrolment code
					<input type="password" autoComplete="off" required value={code} onChange={event => setCode(event.target.value.trim())} maxLength={32} className={input} />
				</label>
				<button className={primary} disabled={verify.isPending || code.length !== 32}>Set up passkey</button>
			</form>}
		</section>}
		{unlocked && <OrderQueue userId={user.id} onLocked={relock} />}
	</main>
}

function OrderQueue({ userId, onLocked }: { userId: string; onLocked(): void }) {
	const [search, setSearch] = useState("")
	const [q, setQuery] = useState("")
	const [status, setStatus] = useState<FulfilmentStatus | "">("")
	const [region, setRegion] = useState("")
	const [mine, setMine] = useState(false)
	const [page, setPage] = useState(1)
	const [selected, setSelected] = useState<string | null>(null)
	const key = ["fulfilment", userId, "orders", q, status, region, mine, page]
	const results = useQuery({
		queryKey: key, gcTime: 0, meta: { silent: true }, staleTime: 0, retry: false,
		queryFn: async () => {
			const result = await ordersApi.$get({ query: { q: q || undefined, status: status || undefined, region: region || undefined,
				mine: mine ? "true" : undefined, page: String(page) } })
			if (Number(result.status) === 403) throw new StaffRequestError("Fulfilment access must be verified again.", 403)
			if (result.status !== 200) throw new Error("Could not load orders.")
			return result.json()
		},
	})
	useEffect(() => { if (results.error instanceof StaffRequestError && results.error.status === 403) onLocked() }, [results.error, onLocked])
	const selection = results.data?.orders.find(order => order.id === selected)
	return <div className="grid items-start gap-4 lg:grid-cols-[minmax(300px,1fr)_minmax(390px,1.25fr)]">
		<section aria-label="Order queue" className={panel}>
			<h2 className="mb-3 text-2xl">Order queue</h2>
			<form className="mb-3 flex flex-wrap gap-2" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); setPage(1) }}>
				<input aria-label="Search order ID or item" placeholder="Order ID or item" type="search" value={search} maxLength={80}
					onChange={event => setSearch(event.target.value)} className={`${input} flex-1`} />
				<button className={button}>Search</button>
			</form>
			<div className="mb-3 flex flex-wrap items-center gap-2">
				<select aria-label="Order status" value={status} onChange={event => { setStatus(event.target.value as FulfilmentStatus | ""); setPage(1) }} className={input}>
					<option value="">All statuses</option>
					{fulfilmentStatuses.map(value => <option key={value} value={value}>{statusLabel(value)}</option>)}
				</select>
				<select aria-label="Order region" value={region} onChange={event => { setRegion(event.target.value); setPage(1) }} className={input}>
					<option value="">All regions</option>
					{results.data?.regions.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}
				</select>
				<label className="flex gap-1"><input type="checkbox" checked={mine} onChange={event => { setMine(event.target.checked); setPage(1) }} /> Mine</label>
			</div>
			{results.isFetching && <p role="status">Loading orders…</p>}
			{results.error && <p role="alert">{results.error.message}</p>}
			{results.data?.orders.length === 0 && <p>No matching orders.</p>}
			<ul className="grid gap-2">
				{results.data?.orders.map(order => <li key={order.id}>
					<button type="button" aria-pressed={selected === order.id} onClick={() => setSelected(order.id)}
						className={`w-full rounded-lg border border-dark-red/50 p-2.5 text-left ${selected === order.id ? "bg-dark-red text-egg-yellow" : "hover:bg-dark-red/10"}`}>
						<div className="flex justify-between gap-2"><strong>{order.quantity} × {order.item}</strong><span>{usd(order.budget)}</span></div>
						{order.variants.length > 0 && <p className="text-sm">{order.variants.map(variant => `${variant.option}: ${variant.value}`).join(" · ")}</p>}
						<p className="text-sm">{statusLabel(order.status)} · {order.region} · {date(order.placedAt)}{order.assignee && ` · ${order.assignee}`}</p>
						{order.requested !== null && <p className="text-sm">Budget approval requested · {usd(order.requested)}</p>}
					</button>
				</li>)}
			</ul>
			{(page > 1 || results.data?.hasNext) && <div className="mt-3 flex gap-2">
				<button className={button} disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
				<button className={button} disabled={!results.data?.hasNext} onClick={() => setPage(page + 1)}>Next</button>
			</div>}
		</section>
		{selection && <OrderDetail key={selection.id} order={selection} userId={userId}
			admin={Boolean(results.data?.canManage)} onLocked={onLocked} />}
	</div>
}

const statusLabel = (status: FulfilmentStatus) => status.charAt(0).toUpperCase() + status.slice(1)
const activityLabel: Record<string, string> = {
	claim: "Claimed", release: "Released", block: "Blocked", resume: "Resumed", request_budget: "Budget approval requested",
	approve_budget: "Extra spend approved", purchase: "Purchased", fulfil: "Fulfilled", note: "Internal note", cancel: "Cancelled and refunded",
	address_viewed: "Shipping details viewed", request_cancel: "Cancellation requested",
}

function OrderDetail({ order, userId, admin, onLocked }: { order: Order; userId: string; admin: boolean; onLocked(): void }) {
	const cache = useQueryClient()
	const key = ["fulfilment", userId, "detail", order.id]
	const [shipping, setShipping] = useState<Address | null>(null)
	const [viewing, setViewing] = useState(false)
	const [shippingError, setShippingError] = useState("")
	const [action, setAction] = useState<Action["action"] | "">("")
	const detail = useQuery({
		queryKey: key, gcTime: 0, staleTime: 0, retry: false, meta: { silent: true },
		queryFn: async () => {
			const result = await ordersApi[":id"].$get({ param: { id: order.id } })
			if (Number(result.status) === 403) throw new StaffRequestError("Fulfilment access must be verified again.", 403)
			if (result.status !== 200) throw new Error("Could not load order details.")
			return result.json()
		},
	})
	useEffect(() => { if (detail.error instanceof StaffRequestError && detail.error.status === 403) onLocked() }, [detail.error, onLocked])
	const mutation = useMutation({
		meta: { silent: true },
		mutationFn: async (json: Action) => {
			const response = await actionsApi({ param: { id: order.id }, json })
			const result = await response.json()
			if (response.status !== 200) {
				const failure = result as { message?: string; code?: string }
				if (failure.code === "fulfilment_locked") onLocked()
				throw new Error(failure.message || "Could not update this order.")
			}
		},
		onSuccess: async (_data, input) => {
			setAction("")
			if (["release", "fulfil", "cancel"].includes(input.action)) setShipping(null)
			await cache.invalidateQueries({ queryKey: ["fulfilment", userId], predicate: query => query.queryKey[2] !== "access" })
		},
	})
	const assigned = admin || order.assigneeId === userId
	const open = !["cancelled", "fulfilled"].includes(order.status)
	const canReveal = assigned && ["claimed", "blocked", "purchased"].includes(order.status)
	const purchase = detail.data?.order
	const canCancel = admin && open && Boolean(purchase)
	const reveal = async () => {
		setViewing(true)
		setShippingError("")
		try {
			const response = await ordersApi[":id"].address.$post({ param: { id: order.id } })
			if (response.status !== 200) {
				const failure = await response.json().catch(() => null) as { code?: string; message?: string } | null
				if (failure?.code === "fulfilment_locked") onLocked()
				throw new Error(failure?.message || "Could not reveal the shipping address.")
			}
			setShipping(await response.json())
			void cache.invalidateQueries({ queryKey: key })
		} catch (error) {
			setShippingError(error instanceof Error ? error.message : "Could not reveal shipping details.")
		} finally {
			setViewing(false)
		}
	}
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		const form = new FormData(event.currentTarget)
		const get = (name: string) => String(form.get(name) ?? "").trim()
		const amount = (name: string) => Math.round(Number(get(name)) * 100)
		const reason = get("reason")
		switch (action) {
			case "block": case "note": case "request_cancel": mutation.mutate({ action, reason }); break
			case "cancel": mutation.mutate({ action, reason, vendorOutcome: get("vendorOutcome") || undefined, restoreStock: form.has("restoreStock") }); break
			case "request_budget": mutation.mutate({ action, amount: amount("amount") }); break
			case "approve_budget":
				if (order.requested !== null) mutation.mutate({ action, amount: order.requested, reason })
				break
			case "purchase":
				mutation.mutate({ action, vendor: get("vendor"), reference: get("reference") || undefined, amount: amount("amount"),
					local: get("currency") ? { currency: get("currency").toUpperCase(), amount: Number(get("local")) } : undefined })
				break
			case "fulfil": mutation.mutate({ action, carrier: get("carrier"), trackingUrl: get("url") || undefined, trackingNumber: get("number") }); break
		}
	}
	return <section className={panel} aria-label="Selected order">
		<h2 className="text-2xl">{order.quantity} × {order.item}</h2>
		<p className="break-all text-sm">{order.id}</p>
		<p className="my-2">{statusLabel(order.status)} · {order.bookCost} books · {order.region}</p>
		<dl className="mb-3 grid grid-cols-2 gap-2">
			<Stat label="Budget" value={usd(order.budget)} />
			{order.approved !== null && <Stat label="Approved total" value={usd(order.approved)} />}
			{order.requested !== null && <Stat label="Approval requested" value={usd(order.requested)} />}
			{order.actual !== null && <Stat label="Actual spend" value={usd(order.actual)} />}
			{purchase?.vendor && <Stat label="Vendor" value={purchase.vendor} />}
			{purchase?.reference && <Stat label="Order or receipt reference" value={purchase.reference} />}
			{purchase?.currency && <Stat label="Local spend" value={`${purchase.localAmount} minor units (${purchase.currency})`} />}
			{purchase?.trackingNumber && <Stat label="Tracking number" value={purchase.trackingNumber} />}
			{purchase?.carrier && <Stat label="Carrier" value={purchase.carrier} />}
			{purchase?.trackingUrl && /^https?:\/\//i.test(purchase.trackingUrl) &&
				<Stat label="Tracking" value={<a href={purchase.trackingUrl} rel="noreferrer" target="_blank" className="underline">Open tracking</a>} />}
		</dl>
		{detail.error && <p role="alert">{detail.error.message}</p>}
		{mutation.error && <p role="alert" className="mb-2">{mutation.error.message}</p>}
		{mutation.isSuccess && <p role="status" className="mb-2">Order updated.</p>}
		<div className="mb-3 flex flex-wrap gap-2">
			{order.status === "new" && <button className={button} disabled={mutation.isPending} onClick={() => mutation.mutate({ action: "claim" })}>Claim</button>}
			{assigned && order.status === "claimed" && <>
				<button className={button} disabled={mutation.isPending} onClick={() => mutation.mutate({ action: "release" })}>Release</button>
				<button className={button} onClick={() => setAction("purchase")}>Record purchase</button>
			</>}
			{assigned && (order.status === "claimed" || order.status === "blocked") && !purchase?.vendor &&
				<button className={button} onClick={() => setAction("request_budget")}>Request extra budget</button>}
			{admin && order.requested !== null && open && <button className={button} onClick={() => setAction("approve_budget")}>Approve extra spend</button>}
			{assigned && order.status === "purchased" && <button className={button} onClick={() => setAction("fulfil")}>Mark fulfilled</button>}
			{assigned && (order.status === "claimed" || order.status === "purchased") && <button className={button} onClick={() => setAction("block")}>Block</button>}
			{assigned && order.status === "blocked" && <button className={button} disabled={mutation.isPending} onClick={() => mutation.mutate({ action: "resume" })}>Resume</button>}
			{assigned && open && <button className={button} onClick={() => setAction("note")}>Add internal note</button>}
			{!admin && assigned && open && <button className={button} onClick={() => setAction("request_cancel")}>Request cancellation</button>}
			{canCancel && <button className={button} onClick={() => setAction("cancel")}>Cancel and refund</button>}
			{canReveal && <button className={button} disabled={viewing} onClick={() => shipping ? setShipping(null) : void reveal()}>
				{shipping ? "Hide shipping details" : "Reveal shipping details"}
			</button>}
		</div>
		{shippingError && <p role="alert">{shippingError}</p>}
		{shipping && canReveal && <address className="my-3 rounded border p-3 not-italic">
			{shipping.address.firstName} {shipping.address.lastName}<br />
			{shipping.address.line1}<br />
			{shipping.address.line2 && <>{shipping.address.line2}<br /></>}
			{shipping.address.city}, {shipping.address.state} {shipping.address.postalCode}<br />
			{shipping.address.country}
			{shipping.instructions && <p className="mt-2 whitespace-pre-wrap">{shipping.instructions}</p>}
		</address>}
		{action && <form key={action} onSubmit={submit} className="mb-3 grid gap-2 rounded-lg border p-3">
			{action === "cancel" && <p>Confirm cancellation and refund {order.bookCost} books.</p>}
			{action === "cancel" && purchase?.vendor && <>
				<Field label="Vendor cancellation or refund outcome" name="vendorOutcome" required />
				<label><input type="checkbox" name="restoreStock" /> Restore stock</label>
			</>}
			{action === "approve_budget" && order.requested !== null && <p>Approve a total of {usd(order.requested)} against a {usd(order.budget)} budget.</p>}
			{["cancel", "approve_budget", "note", "block", "request_cancel"].includes(action) &&
				<label className="grid gap-1">{action === "note" ? "Internal note" : "Reason"}<textarea name="reason" required maxLength={500} className={input} /></label>}
			{action === "purchase" && <>
				<Field label="Vendor" name="vendor" required />
				<Field label="Order or receipt reference (optional)" name="reference" />
				<Field label="Local currency code (optional)" name="currency" />
				<Field label="Local spend in minor units (if applicable)" name="local" type="number" min="0" max="100000000" step="1" />
			</>}
			{(action === "purchase" || action === "request_budget") &&
				<Field label="Full purchase total (USD)" name="amount" type="number" required min="0" max="1000000" step="0.01" />}
			{action === "fulfil" && <>
				<Field label="Carrier (optional)" name="carrier" />
				<Field label="Tracking link (optional)" name="url" type="url" />
				<Field label="Tracking number (optional)" name="number" />
			</>}
			<div className="flex gap-2">
				<button className={primary} disabled={mutation.isPending}>{action === "cancel" ? "Confirm cancellation" : "Save"}</button>
				<button type="button" className={button} onClick={() => setAction("")}>Back</button>
			</div>
		</form>}
		<h3 className="text-lg font-semibold">Order history</h3>
		{detail.data?.activity.length === 0 && <p>No activity yet.</p>}
		<ol className="space-y-2">
			{detail.data?.activity.map(entry => <li key={entry.id} className="border-t py-2">
				<strong>{activityLabel[entry.action] ?? entry.action}</strong>
				<span className="text-sm"> · {entry.actor ?? "Former staff"} · {new Date(entry.at).toLocaleString()}</span>
				{entry.amount !== null && <span> · {usd(entry.amount)}</span>}
				{entry.note && <p className="whitespace-pre-wrap break-words">{entry.note}</p>}
			</li>)}
		</ol>
	</section>
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
	return <div><dt className="text-sm">{label}</dt><dd className="break-words font-semibold">{value}</dd></div>
}

function Field({ label, ...props }: React.ComponentProps<"input"> & { label: string }) {
	return <label className="grid gap-1">{label}<input className={input} maxLength={200} {...props} /></label>
}
