import Button from "@client/components/Button";
import Dialog, { type DialogHandle } from "@client/components/Dialog";
import { ProjectPreviewCardSkeleton, UserHistoryProjectCard } from "@client/components/ProjectPreviewCard";
import { Avatar } from "@client/components/UserIcon";
import { client } from "@client/lib/api-client";
import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import type { InferResponseType } from "hono";
import { Gavel, PieChart } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Navigate } from "react-router";
import type { Route } from "./+types/AdminUserHistory";
import { userProjectsQuery, userQuery, userStatsQuery } from "../UserProfile";
import { assertStaffAccess } from "@client/lib/staff"
import { useUser } from "@client/lib/useUser"
import { hasPermission } from "@shared/staff"
import { queryClient } from "@client/lib/query-client";

export function CharacterSkeleton() {
	return (
		<div className="h-8 w-4 text-2xl bg-dark-brown rounded-md animate-pulse"></div>
	)
}

export function MultiCharacterSkeleton() {
	return (
		<div className="h-8 w-14 text-2xl bg-dark-brown rounded-md animate-pulse"></div>
	)
}

export function StatsSkeleton() {
	return (
		<>
			<div className="flex flex-col items-center justify-center gap-1">
				<CharacterSkeleton />
				<span className="h-min text-xl">Projects</span>
			</div>

			<div className="flex flex-col items-center justify-center gap-1">
				<CharacterSkeleton />
				<span className="h-min text-xl">Devlogs</span>
			</div>

			<div className="flex flex-col items-center justify-center gap-2">
				<CharacterSkeleton />
				<span className="h-min text-xl">Votes</span>
			</div>

			<div className="flex flex-col items-center justify-center gap-2">
				<CharacterSkeleton />
				<span className="h-min text-xl">Ships</span>
			</div>
		</>
	)
}

function UserProfileSkeleton() {
	return (

		<div className="p-4 flex items-center gap-4 border-4 border-dark-brown rounded-xl">
			<div className="flex flex-col gap-4 items-center p-4 text-white">
				<Avatar />
				<div className="text-4xl bg-dark-brown rounded-xl h-8 w-36 animate-pulse"></div>
			</div>
			<div className="flex flex-col items-start justify-start h-full">
				<div className="flex flex-row text-3xl items-center gap-2"><PieChart /> <h2>Stats</h2></div>
				<div className="grid grid-cols-2 grid-rows-2 gap-4"	>
					<StatsSkeleton />
				</div>
			</div>
		</div>
	)
}

export const userLocksQuery = (userId: string) => queryOptions({
	queryKey: ["userLocks", userId],
	queryFn: async () => {
		const res = await client.api.users[":id"].locks.$get({ param: { id: userId } })
		if (!res.ok) {
			const err = await res.json();
			throw new Error(err.message)
		}

		const data = await res.json()

		return data.locks
	}
})

export async function clientLoader({ context, params }: Route.ClientLoaderArgs) {
	await assertStaffAccess(context, "supa_admin")
	void queryClient.query(userQuery(params.id))
	void queryClient.query(userStatsQuery(params.id))
	void queryClient.query(userProjectsQuery(params.id))
	void queryClient.query(userLocksQuery(params.id))
	return null
}

export default function UserProfile({ params }: Route.ComponentProps) {
	const { isPending: userPending, data: user } = useQuery(userQuery(params.id))
	const { data: stats } = useQuery(userStatsQuery(params.id))
	const { data: projects } = useQuery(userProjectsQuery(params.id))
	const { data: locks } = useQuery(userLocksQuery(params.id))


	if (!user && !userPending) {
		return <Navigate to={"/home"} />
	}


	return (
		<main className="p-4 w-full min-h-screen flex flex-col items-center gap-4">
			{userPending ? <UserProfileSkeleton /> : <UserProfileCard user={user} stats={stats} />}
			<div className="w-full flex flex-col gap-4">
				<StaffAccountTools key={params.id} id={params.id} />
				<ProjectsGrid projects={projects} locks={locks} />
			</div>

		</main>
	)
}

interface ProjectsGridProps {
	projects?: Extract<InferResponseType<typeof client.api.users[":id"]["projects"]["$get"]>, { userProjects: unknown }>["userProjects"]
	locks?: Extract<InferResponseType<typeof client.api.users[":id"]["locks"]["$get"]>, { locks: unknown }>["locks"]
}

function ProjectsGrid({ projects, locks }: ProjectsGridProps) {
	const [id, setId] = useState<string>()
	const unlockDialog = useRef<DialogHandle>(null)


	const { mutate: unlock } = useMutation({
		mutationFn: async () => {
			if (!id) return
			const res = await client.api.projects[":id"].unlock.$post({ param: { id: id } })
			if (!res.ok) {

				const err = await res.json();
				throw new Error(err.message)
			}
			setId(undefined)
		}
	})


	return (<>

		<Dialog ref={unlockDialog} blurBg>
			<span>Are you sure you want to unlock this project?</span>
			<Button
				onClick={() => {
					unlock()
					unlockDialog.current?.close()
				}}
				className="bg-green-400 p-2 rounded-md"
			>
				Unlock
			</Button>
			<Button onClick={() => {
				unlockDialog.current?.close()
			}}>Cancel</Button>
		</Dialog>

		<div className="grid 2xl:grid-cols-5 grid-cols-3 gap-4">
			{projects ? (<> {
				projects.length == 0 ? (
					"You don't have any projects yet"

				) : projects.map((p) => <UserHistoryProjectCard
					key={p.id}
					project={p}
					locks={locks?.filter((l) => l.projectId === p.id)}
					unlock={() => {
						setId(p.id)
						unlockDialog.current?.open()
					}}
				/>)
			}</>) : (<>
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
				<ProjectPreviewCardSkeleton />
			</>)
			}
		</div>
	</>)

}


interface UserProfileCardProps {
	user: Extract<InferResponseType<typeof client.api.users[":id"]["$get"]>, { user: unknown }>["user"]
	stats?: Extract<InferResponseType<typeof client.api.users[":id"]["stats"]["$get"]>, { stats: unknown }>["stats"]
}

function UserProfileCard({ user, stats }: UserProfileCardProps) {
	return (
		<div className="p-4 flex items-center gap-4 border-4 border-dark-brown rounded-xl">
			<div className="flex flex-col gap-4 items-center p-4">
				<Avatar imageURL={user.image} />
				<span className="text-4xl">{user.nickname}</span>
			</div>
			<div className="flex flex-col items-start justify-start h-full">
				<div className="flex flex-row text-3xl items-center gap-2"><PieChart /> <h2>Stats</h2></div>
				<div className="grid grid-cols-2 grid-rows-2 gap-4"	>

					{stats ? (<>
						<div className="flex flex-col items-center justify-center">


							<span className="h-min text-2xl">{String(stats.nProjects)}</span>
							<span className="h-min text-xl">Projects</span>
						</div>

						<div className="flex flex-col items-center justify-center">

							<span className="h-min text-2xl">{String(stats.nDevlogs)}</span>
							<span className="h-min text-xl">Devlogs</span>
						</div>

						<div className="flex flex-col items-center justify-center">
							<span className="h-min text-2xl">{String(stats.votesCast)}</span>
							<span className="h-min text-xl">Votes</span>
						</div>

						<div className="flex flex-col items-center justify-center">
							<span className="h-min text-2xl">{String(stats.nShips)}</span>
							<span className="h-min text-xl">Ships</span>
						</div>
					</>) : (<StatsSkeleton />)}
				</div>
			</div>
		</div>
	)

}

const forms = "rounded border border-dark-red px-2 py-1.5"
const actionButton = "rounded bg-dark-red px-3 py-2 text-egg-yellow disabled:opacity-55"
const personApi = client.api.admin.people[":id"]

function StaffAccountTools({ id }: { id: string }) {
	const actor = useUser()
	const key = ["staffAccount", actor.id, id]
	const [adjust, setAdjust] = useState<{ requestId: string; expectedBalance: number; delta: number; reason: string } | null>(null)
	const [showBan, setShowBan] = useState(false)
	const [confirmReset, setConfirmReset] = useState(false)
	const data = useQuery({
		queryKey: key, meta: { silent: true }, gcTime: 0, staleTime: 0,
		queryFn: async () => {
			const response = await personApi.$get({ param: { id } })
			if (response.status !== 200) throw new Error("Could not load this staff account view.")
			return response.json()
		},
	})
	const save = useMutation({
		meta: { silent: true },
		mutationFn: async () => {
			if (!adjust) return
			const response = await personApi.balance.$post({ param: { id }, json: adjust })
			if (response.status !== 200) throw new Error(((await response.json()) as { message?: string }).message ?? "Balance adjustment failed.")
		},
		onSuccess: async () => { setAdjust(null); await queryClient.invalidateQueries({ queryKey: key }) },
		onError: async () => { await queryClient.invalidateQueries({ queryKey: key }) },
	})
	const ban = useMutation({
		meta: { silent: true },
		mutationFn: async (reason: string) => {
			const response = await client.api.users[":id"].ban.$post({ param: { id }, json: { reason } })
			if (response.status !== 200) throw new Error((await response.json()).message ?? "Ban failed.")
		},
		onSuccess: async () => {
			setShowBan(false)
			await queryClient.invalidateQueries({ queryKey: key })
			await queryClient.invalidateQueries({ queryKey: ["staffPeople", actor.id] })
			await queryClient.invalidateQueries({ queryKey: userQuery(id).queryKey })
		},
	})
	const enrol = useMutation({
		meta: { silent: true },
		mutationFn: async (reset: boolean) => {
			const response = await personApi["passkey-code"].$post({ param: { id }, json: { reset } })
			if (response.status !== 200) throw new Error((await response.json()).message ?? "Could not issue code.")
			return response.json()
		},
		onSuccess: () => setConfirmReset(false),
	})
	if (data.error) return <p role="alert">{data.error.message}</p>
	if (!data.data) return <p role="status">Loading account tools…</p>
	const { person, ledger, orders, permissions } = data.data
	const preview = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault()
		const form = new FormData(event.currentTarget)
		const delta = Number(form.get("books")) * (form.get("direction") === "deduct" ? -1 : 1)
		save.reset()
		setAdjust({ requestId: crypto.randomUUID(), expectedBalance: person.balance, delta, reason: String(form.get("reason") ?? "").trim() })
	}
	return <section className="grid gap-4 rounded-2xl border border-dark-red p-4">
		<div>
			<h2 className="text-2xl">{person.name || person.nickname}</h2>
			<p>{person.email} · {person.slackId}</p>
			{orders.length > 0 && <p>Orders · {orders.map(order => `${order.total} ${order.status}`).join(", ")}</p>}
			{person.banned && <p aria-label="Account status">Banned</p>}
		</div>
		<div>
			<h3 className="text-xl">Book balance</h3>
			<p className="my-2">{person.balance.toLocaleString("en-US", { maximumFractionDigits: 6 })} books</p>
			{!adjust && <form onSubmit={preview} className="flex flex-wrap items-end gap-2">
				<label className="grid">Direction<select name="direction" className={forms}><option value="add">Add</option><option value="deduct">Deduct</option></select></label>
				<label className="grid">Books<input name="books" type="number" min="0.000001" max="1000000" step="any" required className={forms} /></label>
				<label className="grid flex-1">Reason<input name="reason" required maxLength={500} className={forms} /></label>
				<button className={actionButton}>Review adjustment</button>
			</form>}
			{adjust && <div className="grid gap-2 rounded border p-3">
				<p>{adjust.delta > 0 ? "Add" : "Deduct"} {Math.abs(adjust.delta)} books. Balance goes from {adjust.expectedBalance.toLocaleString()} to {Math.fround(adjust.expectedBalance + adjust.delta).toLocaleString()}.</p>
				<p className="break-words">Reason · {adjust.reason}</p>
				{(adjust.delta + adjust.expectedBalance < 0 || !adjust.reason) && <p role="alert">Enter a reason and keep the resulting balance at or above zero.</p>}
				<div className="flex gap-3">
					<button className={actionButton} disabled={save.isPending || !adjust.reason || adjust.delta + adjust.expectedBalance < 0}
						onClick={() => save.mutate()}>Confirm adjustment</button>
					<button type="button" onClick={() => { setAdjust(null); save.reset() }}>Back</button>
				</div>
			</div>}
			{save.error && <p role="alert">{save.error.message}</p>}
			{save.isSuccess && <p role="status">Balance updated.</p>}
			<h4 className="mt-4 font-semibold">Book ledger</h4>
			{ledger.length === 0 && <p>No ledger entries yet.</p>}
			<ul className="divide-y">
				{ledger.map(row => <li key={row.id} className="py-2">
					<strong>{row.delta > 0 ? "+" : ""}{row.delta.toLocaleString()} books</strong>
					{" · "}{row.reason}{" · "}{new Date(row.createdAt).toLocaleString()}
					<span className="block text-sm">Balance {row.before.toLocaleString()} → {row.after.toLocaleString()} · Account {row.actorId}</span>
				</li>)}
			</ul>
		</div>
		{!person.banned && actor.id !== id && hasPermission(permissions, "fulfiller") && <div>
			<h3 className="text-xl">Fulfilment passkey</h3>
			<div className="my-2 flex gap-3">
				<button className={actionButton} type="button" disabled={enrol.isPending} onClick={() => enrol.mutate(false)}>Issue enrolment code</button>
				<button type="button" className="underline" onClick={() => setConfirmReset(!confirmReset)}>Replace existing passkey</button>
			</div>
			{confirmReset && <div className="my-2">
				<p>Replacing the passkey locks the account’s existing fulfilment sessions.</p>
				<button className={actionButton} type="button" disabled={enrol.isPending} onClick={() => enrol.mutate(true)}>Confirm replacement</button>
			</div>}
			{enrol.error && <p role="alert">{enrol.error.message}</p>}
			{enrol.data && <p role="status" className="break-all">Share this one-time code privately with {person.nickname} before {new Date(enrol.data.expiresAt).toLocaleTimeString()}.<br /><code>{enrol.data.code}</code></p>}
		</div>}
		{!person.banned && id !== actor.id && <div>
			{!showBan ? <button className={actionButton} type="button" onClick={() => setShowBan(true)}><Gavel className="mr-1 inline size-4" /> Ban participant</button> :
				<form className="grid gap-2" onSubmit={event => {
					event.preventDefault()
					ban.mutate(String(new FormData(event.currentTarget).get("reason") ?? ""))
				}}>
					<label className="grid">Reason for banning {person.nickname}<input className={forms} name="reason" required maxLength={500} /></label>
					<div className="flex gap-3"><button className={actionButton} disabled={ban.isPending}>Confirm ban</button>
						<button type="button" onClick={() => setShowBan(false)}>Back</button></div>
				</form>}
			{ban.error && <p role="alert">{ban.error.message}</p>}
		</div>}
	</section>
}
