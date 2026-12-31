import { Link } from "react-router";
import { client } from "@client/lib/api-client";
import { secondsToFormatTime } from "@client/lib/time";
import { useQuery } from "@tanstack/react-query";
import { ProjectCategoryBadge, ShipStateBadge } from "@client/components/reviews/Badges";
import ReviewSubmissionForm from "@client/components/reviews/SubmissionForm";
import ReviewHistory from "@client/components/reviews/History";
import Evidence from "@client/components/reviews/Evidence";
import type { Route } from "./+types/ProjectReview";
import { requireStaffLoader } from "@client/lib/staff";

export const clientLoader = requireStaffLoader("review_t1", "review_t2");

function safeLink(url: string | null | undefined) {
	return url && /^https?:\/\//i.test(url) ? url : undefined;
}

export default function ProjectReview({ params: { id } }: Route.ComponentProps) {
	const { data, isPending, error, refetch } = useQuery({
		queryKey: ["review", id],
		meta: { silent: true },
		retry: false,
		queryFn: () => getReviewData(id),
	});

	return (
		<main className="mx-auto w-full min-w-0 max-w-screen-2xl flex-1 p-4 md:p-6">
			<Link to="/reviews" className="mb-4 inline-block rounded-lg border border-dark-red px-4 py-2 text-dark-red">Back to review queue</Link>
			{isPending && <p role="status">Loading review…</p>}
			{error && <div role="alert"><p>{error.message}</p><button className="underline" onClick={() => void refetch()}>Reload ship</button></div>}
			{data && <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,0.65fr)]">
				<ReviewMain data={data} />
			</div>}
		</main>
	);
}

type ShipData = Awaited<ReturnType<typeof getReviewData>>;
async function getReviewData(id: string) {
	const param = { id };
	const [shipResponse, workspaceResponse] = await Promise.all([
		client.api.ships[":id"].$get({ param }),
		client.api.ships[":id"].reviews.workspace.$get({ param }),
	]);
	if (!shipResponse.ok || !workspaceResponse.ok) throw new Error("Couldn’t open this ship. Check your access or reload.");
	const [{ ship }, workspace] = await Promise.all([shipResponse.json(), workspaceResponse.json()]);
	const projectParam = { id: ship.projectId };
	const [projectResponse, reviewResponse] = await Promise.all([
		client.api.projects[":id"].$get({ param: projectParam }),
		client.api.projects[":id"].reviews.$get({ param: projectParam }),
	]);
	if (!projectResponse.ok || !reviewResponse.ok) throw new Error("Couldn’t load project details.");
	const [{ project }, { reviews }] = await Promise.all([projectResponse.json(), reviewResponse.json()]);
	return { ship, project, reviews, workspace };
}

function ReviewMain({ data }: { data: ShipData }) {
	const { ship, project, reviews, workspace } = data;
	const { hours, fixes, t2History, fraud, t1Review } = workspace;
	const legacyReview = reviews.find(review => review.shipId === ship.id);
	const t1Content = t1Review?.content;
	const reviewerAcceptsHours = !t1Content || t1Content.decision === "approve";
	const repository = safeLink(hours?.evidence.repository ?? project.repository);
	const demo = safeLink(hours?.evidence.demoLink ?? project.demoLink);
	const banner = safeLink(hours?.evidence.banner ?? project.banner);

	return <>
		<div className="grid min-w-0 gap-4">
			<header className="grid gap-3 rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-red">
				<h1 className="break-words text-3xl font-bold">{project.name}</h1>
				<div className="flex flex-wrap items-center gap-2 text-sm">
					<ProjectCategoryBadge category={project.category} /><ShipStateBadge status={ship.state} />
					<span>{secondsToFormatTime(Math.max(0, hours?.claimedSeconds ?? ship.timeShipped))} tracked</span>
					{repository && <a className="underline" href={repository} target="_blank" rel="noopener noreferrer">Repository</a>}
					{demo && <a className="underline" href={demo} target="_blank" rel="noopener noreferrer">Demo</a>}
				</div>
				{project.description && <p className="break-words">{project.description}</p>}
				{banner && <img src={banner} alt={`${project.name} screenshot`} className="max-h-80 w-full rounded-xl object-contain" />}
			</header>
			<Evidence hours={hours} logs={workspace.logs} showDefaultAiDeduction={ship.state === "pre-initial"} />
		</div>
		<aside className="grid min-w-0 gap-4">
			{(t1Review || (workspace.stage === "t2" && legacyReview)) && (
				<section className="grid gap-3 rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-red">
					<h2 className="text-xl font-bold">Submitted T1 review</h2>
					<p className="font-bold">{
						t1Content?.decision === "request-changes" ? "Request Changes" :
						t1Content?.decision === "reject" || (!t1Content && !legacyReview?.passed) ? "Reject" : "Approve"
					}{t1Review && <span className="font-normal"> · {t1Review.reviewerName}</span>}</p>
					<dl className="grid gap-2">
						<dt className="font-bold">Public feedback</dt>
						<dd className="whitespace-pre-wrap break-words">{t1Content?.comment ?? legacyReview?.comment}</dd>
						{(t1Content?.note || legacyReview?.note) && <>
							<dt className="font-bold">Internal note</dt>
							<dd className="whitespace-pre-wrap break-words">{t1Content?.note ?? legacyReview?.note}</dd>
						</>}
						{(t1Content?.justification || (!t1Content && hours?.justification)) && <>
							<dt className="font-bold">Hours justification</dt>
							<dd className="whitespace-pre-wrap break-words">{t1Content?.justification ?? hours?.justification}</dd>
						</>}
						{t1Content?.deflationReason && <>
							<dt className="font-bold">Extra deflation reason</dt>
							<dd className="whitespace-pre-wrap break-words">{t1Content.deflationReason}</dd>
						</>}
						{t1Content?.decision === "approve" && <>
							<dt className="font-bold">Reviewer deflation</dt>
							<dd>{t1Content.deflateAi ? (hours?.aiSeconds === null ? "AI breakdown unavailable" : "AI deduction applied") : "AI deflation off"}
								{t1Content.extraDeflationPercent === undefined
									? t1Content.extraDeflationSeconds > 0 && ` · ${t1Content.extraDeflationSeconds / 60} min extra`
									: t1Content.extraDeflationPercent > 0 && ` · ${t1Content.extraDeflationPercent}% extra`}</dd>
						</>}
						{t1Content?.lockProject && <dd>Project lock requested</dd>}
					</dl>
					{!!t1Content?.fixes.length && <div>
						<h3 className="font-bold">Requested fixes</h3>
						<ul className="list-disc pl-5">{t1Content.fixes.map((fix, index) => <li key={index}>{fix}</li>)}</ul>
					</div>}
					{!!t1Content?.verifiedFixIds.length && <div>
						<h3 className="font-bold">Fixes verified by the reviewer</h3>
						<ul className="list-disc pl-5">{fixes.filter(fix => t1Content.verifiedFixIds.includes(fix.id))
							.map(fix => <li key={fix.id}>{fix.description}</li>)}</ul>
					</div>}
				</section>
			)}
			{workspace.canDecide && hours && <ReviewSubmissionForm key={`${ship.id}:${hours.revision}:${workspace.stage}`}
				shipId={ship.id} stage={workspace.stage} revision={hours.revision} draft={workspace.draft}
				fixes={fixes} maxOverlap={Math.min(hours.aiDeductionSeconds ?? 0, hours.fraudDeductionSeconds)}
				secondsAfterDeductions={hours.claimedSeconds - hours.fraudDeductionSeconds - hours.otherDeductionSeconds
					- (workspace.stage === "t2" ? (hours.aiDeductionSeconds ?? 0) + hours.reviewerDeductionSeconds : 0)}
				aiDeductionSeconds={hours.aiDeductionSeconds ?? 0}
				requiresPayoutReview={fraud?.passed === true}
				reviewerAcceptsHours={reviewerAcceptsHours}
				aiUnavailable={hours.aiSeconds === null} />}
			{fixes.length > 0 && <section className="rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-red">
				<h2 className="text-xl font-bold">Requested fixes</h2>
				<ul className="mt-2 grid gap-2">{fixes.map(fix => <li key={fix.id}>
					<p>{fix.description}</p>
					<p className="text-sm">{fix.verifications.length ? "Verified" : "Awaiting verification"}</p>
				</li>)}</ul>
			</section>}
			<section className="rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-red">
				<h2 className="text-xl font-bold">Review stages</h2>
				<p>Voting · {ship.state === "voting" ? "In progress" :
					fraud || ["pre-fraud", "pre-payout", "finished"].includes(ship.state) ? "Complete" : "Pending"}</p>
				<p>Fraud review · {fraud?.passed === true ? "Approved" : fraud?.passed === false ? "Rejected" : "Pending or unavailable"}</p>
				{t2History.map(decision => <div key={`${decision.shipId}:${decision.revision}`} className="mt-2">
					<h3 className="font-bold">T2 review · {decision.returnedToQueue ? "Returned to queue" : decision.decision === "approve" ? "Approved" : "Changes requested"}</h3>
					<p>{decision.reason}</p>
					<p className="text-sm">{decision.createdAt.slice(0, 10)} · Revision {decision.revision}
						{hours && decision.revision !== hours.revision ? " (superseded)" : ""}</p>
				</div>)}
			</section>
			<ReviewHistory reviews={reviews} />
		</aside>
	</>;
}
