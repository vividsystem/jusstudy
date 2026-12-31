import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink } from "react-router";
import { client } from "@client/lib/api-client";
import Button from "@client/components/Button";
import PageHeader from "@client/components/PageHeaders";
import { ShipStateBadge } from "@client/components/reviews/Badges";
import { secondsToFormatTime } from "@client/lib/time";
import { requireStaffLoader, useStaffAccess } from "@client/lib/staff";
import { hasPermission } from "@shared/staff";
import { useUser } from "@client/lib/useUser";

export function ReviewQueue() {
	const [search, setSearch] = useState("");
	const [openedAt] = useState(Date.now);
	const [stage, setStage] = useState("all");
	const user = useUser();
	const grants = useStaffAccess(user.id).data?.grants ?? [];
	const { data, isPending, isError, isFetching, refetch } = useQuery({
		queryKey: ["pendingReviews", user.id],
		meta: { silent: true },
		queryFn: async () => {
			const response = await client.api.reviews.pending.$get();
			if (!response.ok) throw new Error("Couldn’t load pending reviews.");
			return (await response.json()).pendingProjects;
		},
	});

	const query = search.trim().toLowerCase();
	const ships = data?.filter(({ projects: project, project_ships: ship }) =>
		(stage === "all" || ship.state === stage) &&
		[project.name, project.description, project.category].some(value => value?.toLowerCase().includes(query))
	);

	return (
		<nav aria-label="Review queue" className="rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-red">
			<h2 className="mb-3 text-xl font-bold">Review queue</h2>
			<details className="mb-3 text-sm">
				<summary>Review guide</summary>
				{hasPermission(grants, "review_t1") && <p className="mt-1"><strong>T1</strong> Check the submission and its time evidence, then record feedback. Request a project lock only as part of a rejection.</p>}
				{hasPermission(grants, "review_t2") && <p className="mt-1"><strong>T2</strong> Read the T1 decision and supporting evidence. Confirm it or return it to the queue with a reason.</p>}
			</details>
			<div className="grid gap-2">
				<input aria-label="Search projects" type="search" value={search}
					onChange={event => setSearch(event.target.value)} placeholder="Search projects"
					className="w-full rounded-lg border border-dark-red px-3 py-2" />
				{hasPermission(grants, "review_t1") && hasPermission(grants, "review_t2") && (
					<select aria-label="Review stage" value={stage} onChange={event => setStage(event.target.value)}
						className="rounded-lg border border-dark-red px-3 py-2">
						<option value="all">All stages</option>
						<option value="pre-initial">T1 review</option>
						<option value="pre-t2">T2 review</option>
					</select>
				)}
			</div>

			{isPending && <p className="mt-3" role="status">Loading queue…</p>}
			{isError && <div className="mt-3 grid gap-2" role="alert">
				<p>Couldn’t load pending reviews.</p>
				<Button disabled={isFetching} onClick={() => void refetch()}>Retry</Button>
			</div>}
			{ships?.length === 0 && <p className="mt-3">{query ? "No matching ships." : "No ships awaiting review."}</p>}
			<ul className="mt-3 grid gap-2">
				{ships?.map(({ projects: project, project_ships: ship, timeShipped }) => (
					<li key={ship.id}>
						<NavLink to={`/reviews/${ship.id}`} className={({ isActive }) =>
							`block rounded-xl border border-dark-red p-3 ${isActive ? "bg-dark-red text-egg-yellow" : "hover:bg-light-brown/20"}`}>
							<span className="block break-words font-bold">{project.name}</span>
							<span className="my-2 flex flex-wrap items-center gap-2 text-xs">
								<ShipStateBadge status={ship.state} />
								<span>{secondsToFormatTime(Math.max(0, timeShipped))}</span>
								<span>Queued {new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(
									-Math.max(0, Math.floor((openedAt - Date.parse(ship.createdAt)) / 86400000)), "day")}</span>
							</span>
							<span className="text-sm">{project.category}</span>
						</NavLink>
					</li>
				))}
			</ul>
		</nav>
	);
}

export const clientLoader = requireStaffLoader("review_t1", "review_t2")

export default function ReviewPortal() {
	return (
		<main className="mx-auto w-full min-w-0 max-w-screen-2xl flex-1 p-4 md:p-6">
			<Link to="/home" className="mb-4 inline-block underline lg:hidden">Home</Link>
			<PageHeader>Review Portal</PageHeader>
			<div className="mt-4 lg:max-w-sm"><ReviewQueue /></div>
		</main>
	);
}
