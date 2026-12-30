import { client } from "@client/lib/api-client"
import { useQuery } from "@tanstack/react-query"
import type { InferResponseType } from "hono"
import { DevlogCard } from "./devlogs/Card"
import { BookOpen, Clock, Ship } from "lucide-react"
import { ShipStateBadge } from "./reviews/Badges"
import { formatDate, secondsToFormatTime } from "@client/lib/time"

interface TimelineProps {
	showOwnerReview?: boolean
	devlogs: Devlogs
	ships?: Ships
	project?: {
		id: string
		name: string
	}
	user?: Extract<InferResponseType<typeof client.api.users[":id"]["$get"]>, { user: unknown }>["user"]
}

type DevlogResponse = InferResponseType<typeof client.api.projects[":id"]["devlogs"]["$get"]>
type Devlogs = Extract<DevlogResponse, { devlogs: unknown }>["devlogs"]
type ShipResponse = InferResponseType<typeof client.api.projects[":id"]["ships"]["$get"]>
type RatingsResponse = InferResponseType<typeof client.api.projects[":id"]["ratings"]["$get"]>
type Ships = Extract<ShipResponse, { ships: unknown }>["ships"]
type Ratings = Extract<RatingsResponse, { ratings: unknown }>["ratings"]


export function Timeline(props: TimelineProps) {
	const { data: ratings } = useQuery({
		queryKey: ["projectRatings", props.project?.id],
		queryFn: async () => {
			if (!props.project) return []
			const res = await client.api.projects[":id"].ratings.$get({
				param: {
					id: props.project.id
				}
			})
			if (!res.ok) {
				const data = await res.json()
				throw new Error(data.message)
			}

			const data = await res.json();
			return data.ratings
		},
	})
	const items = [
		...props.devlogs.map(d => ({ type: "devlog" as const, createdAt: d.createdAt, data: d })),
		...(props.ships ?? []).map(s => ({ type: "ship" as const, createdAt: s.createdAt, data: s })),
		...(ratings || []).map(r => ({ type: "rating" as const, createdAt: r.createdAt, data: r })),
	].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
	return (
		<>
			{items.map(item => {
				switch (item.type) {
					case "devlog":
						return <DevlogCard devlog={item.data} project={props.project} user={props.user} key={item.data.id} />
					case "ship":
						return <ShipCard ship={item.data} showOwnerReview={props.showOwnerReview} key={item.data.id} />
					case "rating":
						return <RatingCard rating={item.data} key={item.data.projectId} />
				}
			})}
		</>
	)
}

export function ShipCard({ ship, showOwnerReview = false }: { ship: Ships[number]; showOwnerReview?: boolean }) {
	const { data: review, isError } = useQuery({
		queryKey: ["ownerShipReview", ship.id],
		enabled: showOwnerReview,
		queryFn: async () => {
			const response = await client.api.ships[":id"].reviews.$get({ param: { id: ship.id } });
			if (!response.ok) throw new Error("Couldn’t load review feedback.");
			return response.json();
		},
	});
	return (
		<div className="flex flex-col w-full max-w-3xl border-dark-brown bg-light-brown rounded-2xl border-4 p-4 text-beige">
			<div className="flex flex-row items-center gap-2">
				<Ship className="size-8" />
				<p>Ship</p>
				<ShipStateBadge status={ship.state} />
			</div>
			<div className="flex flex-row gap-8">
				<div className="flex flex-row gap-2 items-center">
					<Clock className="size-6" />
					<p>{secondsToFormatTime(ship.timeShipped)}</p>
				</div>
				{ship.payout !== null && ["pre-payout", "finished"].includes(ship.state) && (
					<div className="flex flex-row gap-2 items-center">
						<BookOpen className="size-6" />
						<p>{ship.payout}</p>
					</div>
				)}
			</div>
			<p className="text-xl">on {formatDate(ship.createdAt)}</p>
			{isError && <p className="text-base">Review feedback is unavailable.</p>}
			{review?.reviews.map(entry => <p key={entry.shipId} className="mt-2 whitespace-pre-wrap break-words text-base">{entry.comment}</p>)}
			{review && review.fixes.length > 0 && <div className="mt-2 text-base">
				<h3 className="font-bold">Requested fixes</h3>
				<ul className="list-disc pl-5">{review.fixes.map(fix => <li key={fix.id} className="break-words">
					{fix.description} <span>({fix.verifications.length ? "Verified" : "Awaiting verification"})</span>
				</li>)}</ul>
			</div>}
		</div>

	)

}

export function RatingCard({ rating }: { rating: Ratings[number] }) {
	return (<div className="flex flex-col w-1/2 rounded-2xl border-4 p-4 text-light-brown gap-4">
		<span>Feedback</span>
		<div className="flex flex-row gap-4">
			<span>Implementation: {rating.implementation}</span>
			<span>Technicality: {rating.technicality}</span>
			<span>Creativity: {rating.creativity}</span>
			<span>Documentation: {rating.documentation}</span>

		</div>
		<p className="tet">{rating.feedback}</p>

	</div>)
}
