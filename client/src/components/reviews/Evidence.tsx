import ReactMarkdown from "react-markdown";
import type { ReviewEvidence } from "@shared/validation";

type Hours = {
	windowStart: string;
	windowEnd: string;
	claimedSeconds: number;
	aiSeconds: number | null;
	aiDeductionSeconds: number | null;
	fraudDeductionSeconds: number;
	otherDeductionSeconds: number;
	reviewerDeductionSeconds: number;
	overlapSeconds: number;
	finalSeconds: number | null;
	justification: string;
	evidence: ReviewEvidence;
};

const panel = "min-w-0 rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-red";

function duration(seconds: number | null) {
	if (seconds === null) return "Unavailable";
	if (!seconds) return "0 s";
	if (seconds < 60) return `${Math.round(seconds)} s`;
	const minutes = Math.round(seconds / 60);
	const hours = Math.floor(minutes / 60);
	return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

function Heatmap({ start, end, days }: { start: string; end: string; days: ReviewEvidence["hackatime"]["days"] }) {
	const dayMs = 86_400_000;
	const byDay = new Map(days.map(day => [day.date, day.seconds]));
	const startDay = Math.floor(Date.parse(start) / dayMs);
	const endDay = Math.floor((Date.parse(end) - 1) / dayMs);
	return (
		<div>
			<h3 className="font-bold">Daily activity (UTC)</h3>
			<ul aria-label="Daily activity" className="my-2 flex flex-wrap gap-1">
				{Array.from({ length: Math.max(0, endDay - startDay + 1) }, (_, i) => {
					const date = new Date((startDay + i) * dayMs).toISOString().slice(0, 10);
					const seconds = byDay.get(date) ?? 0;
					const text = `${date}: ${duration(seconds)}`;
					const intensity = seconds ? 0.25 + Math.min(0.75, seconds / 14_400) : 0.08;
					return <li key={date} title={text} aria-label={text} className="size-4 rounded-sm bg-dark-red"
						style={{ opacity: intensity }} />;
				})}
			</ul>
			<p className="text-sm">{start.slice(0, 10)} to {end.slice(0, 10)}</p>
		</div>
	);
}

export default function Evidence({ hours, logs, showDefaultAiDeduction }: { hours: Hours | null; showDefaultAiDeduction: boolean; logs: {
	id: string;
	content: string;
	createdAt: string;
	attachments: { id: string; cdnURL: string }[];
}[] }) {
	if (!hours) return <section className={panel}><h2 className="font-bold">Review evidence</h2><p>Detailed evidence is unavailable for this ship.</p></section>;

	const { readme, hackatime } = hours.evidence;
	const readmeStatus = {
		missing: "The repository has no README.",
		unavailable: "The README provider or repository is unavailable.",
		failed: "The README fetch was unsuccessful.",
	};
	const summary = [
		["Claimed time", hours.claimedSeconds],
		["AI coding time", hours.aiSeconds],
		[showDefaultAiDeduction ? "Default AI deduction" : "AI deduction", hours.aiDeductionSeconds],
		["Fraud deduction", hours.fraudDeductionSeconds],
		["Other deductions", hours.otherDeductionSeconds],
		["Extra reviewer deflation", hours.reviewerDeductionSeconds],
		["Deduction overlap", hours.overlapSeconds],
		["Final approved time", hours.finalSeconds],
	] as const;

	return (
		<div className="grid min-w-0 gap-4">
			<section className={panel}>
				<h2 className="text-xl font-bold">Review hours</h2>
				<dl className="my-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
					{summary.map(([label, seconds]) => <div key={label}>
						<dt className="text-sm">{label}</dt><dd className="font-bold">{duration(seconds)}</dd>
					</div>)}
				</dl>
				{hours.justification && <p className="whitespace-pre-wrap break-words">{hours.justification}</p>}
			</section>
			<section className={`${panel} grid gap-3`}>
				<h2 className="text-xl font-bold">Hackatime evidence</h2>
				{hackatime.status !== "available" ? <p>{
					hackatime.status === "missing" ? "No Hackatime projects were linked for this ship."
						: "Detailed Hackatime activity is unavailable."
				}</p> : <>
					<p className="break-words text-sm">{hackatime.projectNames.join(", ")}</p>
					<Heatmap start={hours.windowStart} end={hours.windowEnd} days={hackatime.days} />
					<details>
						<summary className="cursor-pointer font-bold">Time by file</summary>
						{hackatime.files.length ? <ul className="mt-2 space-y-1 text-sm">
							{hackatime.files.map(file => <li key={file.path} className="flex justify-between gap-3">
								<code className="break-all">{file.path}</code><span className="shrink-0">{duration(file.seconds)}</span>
							</li>)}
						</ul> : <p>No activity matched repository files.</p>}
						<p className="mt-2 text-sm">Activity without a repository file · {duration(Math.max(0,
							hackatime.days.reduce((total, day) => total + day.seconds, 0)
							- hackatime.files.reduce((total, file) => total + file.seconds, 0)))}</p>
					</details>
					<details>
						<summary className="cursor-pointer font-bold">Time by commit (estimate)</summary>
						<p className="mt-2 text-sm">Matches file activity in the 24 hours before a commit.</p>
						{hackatime.commits.length ? <ul className="mt-2 space-y-1 text-sm">
							{hackatime.commits.map(commit => <li key={commit.sha} className="flex flex-wrap justify-between gap-2">
								<code>{commit.sha.slice(0, 8)}</code>
								<time dateTime={commit.date}>{commit.date.slice(0, 10)}</time>
								<span>{duration(commit.seconds)}</span>
							</li>)}
						</ul> : <p>Commit evidence is unavailable.</p>}
						<p className="mt-2 text-sm">Unmatched activity · {duration(hackatime.unmatchedSeconds)}</p>
					</details>
				</>}
			</section>
			<section className={panel}>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<h2 className="text-xl font-bold">README</h2>
					{readme.url && <a href={readme.url} className="text-sm underline" target="_blank" rel="noopener noreferrer">Open on GitHub</a>}
				</div>
				{readme.status === "available" ? <div className="mt-2 max-h-120 space-y-2 overflow-auto break-words text-sm [&_a]:underline [&_h1]:text-xl [&_h2]:text-lg [&_li]:ml-5 [&_li]:list-disc [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-light-brown/20 [&_pre]:p-2">
					<ReactMarkdown skipHtml disallowedElements={["img"]}
						components={{ a: ({ children, href }) => href?.match(/^https?:\/\//i)
							? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span> }}>
						{readme.markdown ?? ""}
					</ReactMarkdown>
				</div> : <p>{readmeStatus[readme.status]}</p>}
			</section>
			<section className={panel}>
				<h2 className="text-xl font-bold">Devlogs in this review window</h2>
				{!logs.length && <p>No devlogs are on file for this window.</p>}
				{logs.map(log => <article key={log.id} className="mt-3 rounded-lg border border-dark-red/30 p-3">
					<time className="text-sm font-bold" dateTime={log.createdAt}>{log.createdAt.slice(0, 10)}</time>
					<p className="whitespace-pre-wrap break-words">{log.content}</p>
					{log.attachments.filter(attachment => /^https?:\/\//i.test(attachment.cdnURL))
						.map((attachment, index) => <a key={attachment.id} href={attachment.cdnURL} target="_blank"
							rel="noopener noreferrer" className="mr-2 underline">Attachment {index + 1}</a>)}
				</article>)}
			</section>
		</div>
	);
}
