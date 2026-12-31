import Button from "@client/components/Button";
import ProjectCard from "@client/components/ProjectCard";
import { client } from "@client/lib/api-client";
import { queryClient } from "@client/lib/query-client";
import { useUser } from "@client/lib/useUser";
import { queryOptions, useMutation, useQuery } from "@tanstack/react-query";
import { DollarSign, Ship } from "lucide-react";
import type { Route } from "./+types/ProjectDetails";
import { Timeline } from "@client/components/Timeline";

export const projectQuery = (id: string) => queryOptions({
	queryKey: ["project", id],
	queryFn: async () => {
		const res = await client.api.projects[":id"].$get({
			param: {
				id
			}
		})
		if (!res.ok) {
			const data = await res.json()
			throw new Error(data.message)
		}

		const data = await res.json();
		return data.project
	}
})

export const projectDevlogsQuery = (projectId: string) => queryOptions({
	queryKey: ["projectDevlogs", projectId],
	queryFn: async () => {
		const res = await client.api.projects[":id"].devlogs.$get({
			param: {
				id: projectId
			}
		})
		if (!res.ok) {
			const data = await res.json()
			throw new Error(data.message)
		}

		const data = await res.json();
		return data.devlogs
	}
})

export const projectShipsQuery = (projectId: string) => queryOptions({
	queryKey: ["projectShips", projectId],
	queryFn: async () => {
		const res = await client.api.projects[":id"].ships.$get({
			param: {
				id: projectId
			}
		})
		if (!res.ok) {
			const data = await res.json()
			throw new Error(data.message)
		}

		const data = await res.json();
		return data.ships
	}
})

export function clientLoader({ params }: Route.ClientLoaderArgs) {
	void queryClient.query(projectQuery(params.projectId))
	return null
}



export default function ProjectDetails({ params }: Route.ComponentProps) {

	const user = useUser()
	const { data: project } = useQuery(projectQuery(params.projectId))
	const { data: devlogs } = useQuery(projectDevlogsQuery(params.projectId))
	const { data: ships } = useQuery(projectShipsQuery(params.projectId))

	const { mutate: shipProject, isPending: submittingShip, error: shipError } = useMutation({
		onSuccess: () => queryClient.invalidateQueries({ queryKey: ["projectShips", params.projectId] }),
		mutationFn: async () => {
			const res = await client.api.projects[":id"].ships.$post({
				param: { id: params.projectId }
			})
			if (!res.ok) {
				const data = await res.json()
				throw new Error(data.message)
			}

		},
	})


	const isOwner = () => {
		return user.id == project?.creatorId
	}

	return (
		<main className="w-full text-4xl flex flex-col items-center gap-4 p-4 relative">
			{project && (
				<ProjectCard project={project} editable={isOwner()} nDevlogs={devlogs?.length || 0} />
			)}
			{isOwner() && (
				<div className="flex flex-row gap-4">
					<Button disabled={submittingShip} onClick={() => {
						shipProject()
					}} className="border-dark-red border-4 rounded-4xl flex items-center gap-2"><Ship /><span>{ships?.[0]?.state === "changes-requested" ? "Resubmit ship" : "Ship"}</span></Button>
					{ships?.find((s) => s.state == "pre-payout") && (
						<Button onClick={() => {
						}} className="border-dark-red border-4 rounded-4xl"><DollarSign /></Button>
					)}
				</div>
			)}
			{shipError && <p role="alert" className="text-lg">{shipError.message}</p>}
			{devlogs && ships && (
				<div className="w-full overflow-x-hidden flex flex-col gap-4 items-center">
					{isOwner() && project && (
						<Button href={`/projects/${project.id}/devlogs/new`} className="bg-dark-red border-egg-yellow border-5 text-egg-yellow w-fit">
							Write Devlog
						</Button>
					)}
					<Timeline showOwnerReview={isOwner()} project={project} devlogs={devlogs} ships={ships} />
				</div>
			)}

			<p className="text-sm">{params.projectId}</p>
		</main >
	)
}
