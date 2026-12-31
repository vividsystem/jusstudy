import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, NavLink } from "react-router";
import { ChevronRight } from "lucide-react";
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
		<nav aria-label="Review queue" className="rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-red sm:p-6 [&_*]:font-sans!">
			<h2 className="mb-4 text-2xl font-bold">Review queue</h2>
			<details className="mb-3 text-sm">
				<summary>Review guide</summary>
				{hasPermission(grants, "review_t1") && <p className="mt-1"><strong>T1</strong> Check the submission and its time evidence, then record feedback. Request a project lock only as part of a rejection.</p>}
				{hasPermission(grants, "review_t2") && <p className="mt-1"><strong>T2</strong> Read the T1 decision and supporting evidence. Confirm it or return it to the queue with a reason.</p>}
			</details>
			<div className="flex flex-col gap-3 sm:flex-row">
				<input aria-label="Search projects" type="search" value={search}
					onChange={event => setSearch(event.target.value)} placeholder="Search projects"
					className="min-w-0 flex-1 rounded-lg border border-dark-red bg-white/70 px-3 py-2.5 placeholder:text-dark-red/70" />
				{hasPermission(grants, "review_t1") && hasPermission(grants, "review_t2") && (
					<select aria-label="Review stage" value={stage} onChange={event => setStage(event.target.value)}
						className="rounded-lg border border-dark-red bg-white/70 px-3 py-2.5">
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
			{ships?.length === 0 && <p className="mt-4">{query || stage !== "all" ? "No matching ships." : "No ships awaiting review."}</p>}
			<ul className="mt-4 grid gap-3">
				{ships?.map(({ projects: project, project_ships: ship, timeShipped }) => (
					<li key={ship.id}>
						<NavLink to={`/reviews/${ship.id}`} className={({ isActive }) =>
							`flex items-center justify-between gap-3 rounded-xl border border-dark-red/60 p-4 ${isActive ? "bg-dark-red text-egg-yellow" : "bg-white/55 hover:bg-white/90"}`}>
							<span className="grid min-w-0 gap-2">
								<span className="break-words text-xl font-bold leading-tight">{project.name}</span>
								<span className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm sm:text-base">
									<span className="text-sm"><ShipStateBadge status={ship.state} /></span>
									<span>{project.category}</span>
									<span>{secondsToFormatTime(Math.max(0, timeShipped))} tracked</span>
									<span>Queued {new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(
										-Math.max(0, Math.floor((openedAt - Date.parse(ship.createdAt)) / 86400000)), "day")}</span>
								</span>
							</span>
							<ChevronRight aria-hidden="true" className="size-5 shrink-0" />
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
			<div className="mt-5 max-w-3xl"><ReviewQueue /></div>
		</main>
	);
}
