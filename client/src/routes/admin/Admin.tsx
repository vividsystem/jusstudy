import PageHeader from "@client/components/PageHeaders"
import { client } from "@client/lib/api-client"
import { useDebounce } from "@client/lib/debounce"
import { requireStaffLoader, useStaffAccess } from "@client/lib/staff"
import { useUser } from "@client/lib/useUser"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { hasPermission, reviewPermissions, staffPermissions, type StaffPermission } from "@shared/staff"
import { useState, type FormEvent } from "react"
import { Link } from "react-router"

const labels: Record<StaffPermission, string> = {
	review_t1: "T1 review", review_t2: "T2 review", review_lead: "Review Lead",
	shop_manager: "Shop Manager", fulfiller: "Fulfiller", supa_admin: "Supa Admin",
}

export const clientLoader = requireStaffLoader("review_t1", "review_t2", "review_lead", "shop_manager", "supa_admin")

function CreateStagingUser({ onCreate }: { onCreate: (email: string) => void }) {
	const [credentials, setCredentials] = useState<{ email: string; password: string }>()
	const [pending, setPending] = useState(false)
	const [error, setError] = useState("")

	async function createUser(event: FormEvent<HTMLFormElement>) {
		event.preventDefault()
		const form = event.currentTarget
		const name = String(new FormData(form).get("name") ?? "")
		setPending(true)
		setError("")
		setCredentials(undefined)
		try {
			const response = await client.api.admin["staging-users"].$post({ json: { name } })
			if (response.status !== 201) throw new Error("Could not create the test user.")
			const login = await response.json()
			setCredentials(login)
			onCreate(login.email)
			form.reset()
		} catch {
			setError("Could not create the test user. Search People lookup before retrying.")
		} finally {
			setPending(false)
		}
	}

	return <div className="my-4 rounded-lg border border-dark-red p-3">
		<form className="flex flex-wrap items-end gap-3" onSubmit={createUser}>
			<label className="grid gap-1">Test user name
				<input className="rounded border border-dark-red p-2" name="name" maxLength={100} required />
			</label>
			<button className="rounded bg-dark-red px-3 py-2 text-egg-yellow" disabled={pending}>Create test user</button>
		</form>
		{error && <p role="alert">{error}</p>}
		{credentials && <div className="mt-2 break-all" role="status">
			<p>Save these staging credentials now. The password is shown once.</p>
			<p>Email <code>{credentials.email}</code></p>
			<p>Password <code>{credentials.password}</code></p>
			<button className="underline" type="button" onClick={() => setCredentials(undefined)}>Hide credentials</button>
		</div>}
	</div>
}

export default function AdminPage() {
	const user = useUser()
	const access = useStaffAccess(user.id).data
	const grants = access?.grants ?? []
	const canManage = hasPermission(grants, "review_lead")
	const admin = hasPermission(grants, "supa_admin")
	const [search, setSearch] = useState("")
	const q = useDebounce(search.trim(), 250)
	const cache = useQueryClient()
	const queryKey = ["staffPeople", user.id, q]
	const { data, error, isFetching } = useQuery({
		queryKey, enabled: canManage && !!q, meta: { silent: true }, gcTime: 0,
		queryFn: async () => {
			const response = await client.api.admin.people.$get({ query: { q } })
			if (response.status !== 200) throw new Error("People lookup failed. Check your access and try again.")
			return (await response.json()).people
		},
	})
	const edit = useMutation({
		meta: { silent: true },
		mutationFn: async ({ id, permission, grant }: { id: string; permission: StaffPermission; grant: boolean }) => {
			const response = await client.api.admin.people[":id"].permission.$put({ param: { id }, json: { permission, grant } })
			if (response.status !== 200) throw new Error((await response.json()).message ?? "Permission update failed.")
		},
		onSuccess: async () => { await cache.invalidateQueries({ queryKey: ["staffPeople", user.id] }) },
	})

	return <main className="mx-auto max-w-5xl p-5">
		<PageHeader>Admin</PageHeader>
		<div className="my-5 flex flex-wrap gap-3">
			{hasPermission(grants, "review_t1", "review_t2") && <Link className="rounded-lg border p-3" to="/reviews">Review queues</Link>}
			{admin && <Link className="rounded-lg border p-3" to="/admin/stats">Programme stats</Link>}
			{hasPermission(grants, "shop_manager") && <Link className="rounded-lg border p-3" to="/admin/shop">Shop catalogue</Link>}
		</div>
		{canManage && <section className="rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-brown">
			<h2 className="text-3xl">{admin ? "People lookup" : "Add reviewers"}</h2>
			{admin && import.meta.env.VITE_STAGING_LOGIN === "true" && <CreateStagingUser onCreate={setSearch} />}
			<label className="mt-3 block" htmlFor="people-search">Name, email, Slack ID, or account ID</label>
			<input id="people-search" type="search" value={search} onChange={event => setSearch(event.target.value)}
				maxLength={100} className="mt-1 w-full rounded border border-dark-red p-2" />
			{q && isFetching && <p role="status">Searching…</p>}
			{error && <p role="alert">{error.message}</p>}
			{edit.error && <p role="alert">{edit.error.message}</p>}
			{edit.isSuccess && <p role="status">Permissions saved.</p>}
			{q && data?.length === 0 && <p>No matching accounts.</p>}
			<ul className="mt-3 grid gap-2">
				{q && data?.map(person => <li key={person.id} className="rounded-lg border border-dark-red p-3">
					<div className="flex flex-wrap items-baseline gap-2">
						{admin ? <Link className="text-xl underline" to={`/admin/user-history/${encodeURIComponent(person.id)}`}>{person.nickname}</Link> :
							<strong className="text-xl">{person.nickname}</strong>}
						<span>{[person.name, person.email, person.slackId].filter(Boolean).join(" · ")}</span>
						{person.banned && <strong>Banned</strong>}
					</div>
					{!person.banned && <div className="mt-2 flex flex-wrap gap-2" aria-label={`Permissions for ${person.nickname}`}>
						{(admin ? staffPermissions : reviewPermissions).map(permission => {
							const selected = person.grants.includes(permission)
							return <button key={permission} type="button" aria-pressed={selected} disabled={edit.isPending || person.id === user.id && permission === "supa_admin"}
								className={`rounded border border-dark-red px-2 py-1 ${selected ? "bg-dark-red text-egg-yellow" : ""}`}
								onClick={() => edit.mutate({ id: person.id, permission, grant: !selected })}>
								{selected ? "Revoke" : "Grant"} {labels[permission]}
							</button>
						})}
					</div>}
				</li>)}
			</ul>
		</section>}
	</main>
}
