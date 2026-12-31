import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { client } from "@client/lib/api-client";
import { calculateExtraDeflation, type ReviewDraft } from "@shared/validation";
import Button from "../Button";
import { secondsToFormatTime } from "@client/lib/time";

type ReviewFormProps = {
	shipId: string;
	stage: "t1" | "t2";
	revision: number;
	draft: ReviewDraft | null;
	fixes: { id: string; description: string; verifications: unknown[] }[];
	maxOverlap: number;
	secondsAfterDeductions: number;
	aiDeductionSeconds: number;
	requiresPayoutReview: boolean;
	reviewerAcceptsHours: boolean;
	aiUnavailable: boolean;
};

const emptyDraft: ReviewDraft = {
	decision: "approve", comment: "", note: "", justification: "", fixes: [],
	verifiedFixIds: [], overlapSeconds: 0, confirmedMissingAi: false,
	deflateAi: true, extraDeflationPercent: 0, deflationReason: "",
};

const field = "w-full rounded-lg border border-dark-red px-3 py-2";
const target = client.api.ships[":id"].reviews;
const decisions = { approve: "Approve", "request-changes": "Request Changes", reject: "Reject" } as const;

function formatDeduction(seconds: number) {
	const time = Math.max(0, seconds);
	return time < 60 ? `${time} sec` : secondsToFormatTime(time);
}

export default function ReviewSubmissionForm({ shipId, stage, revision, draft, fixes, maxOverlap, secondsAfterDeductions, aiDeductionSeconds, aiUnavailable, requiresPayoutReview, reviewerAcceptsHours }: ReviewFormProps) {
	const userQuery = useQueryClient();
	const navigate = useNavigate();
	const [content, setContent] = useState(() => {
		const { extraDeflationSeconds, ...saved } = draft ?? emptyDraft;
		const remaining = Math.max(0, secondsAfterDeductions - ((saved.deflateAi ?? emptyDraft.deflateAi) ? aiDeductionSeconds : 0));
		const restoredPercent = saved.extraDeflationPercent ?? (extraDeflationSeconds && remaining
			? Math.min(100, Number((extraDeflationSeconds * 100 / remaining).toFixed(6))) : 0);
		return { ...emptyDraft, ...saved, extraDeflationPercent: restoredPercent };
	});
	const [showExtraDeflation, setShowExtraDeflation] = useState(Boolean(content.extraDeflationPercent));
	const [saveStatus, setSaveStatus] = useState(draft ? "Draft restored" : "");
	const [submitting, setSubmitting] = useState(false);
	const [error, setError] = useState("");
	const [change, setChange] = useState(0);
	const saving = useRef<Promise<void>>(Promise.resolve());

	useEffect(() => {
		if (!change || submitting) return;
		const timeout = window.setTimeout(() => {
			saving.current = saving.current.then(async () => {
				try {
					const response = await target.draft.$put({ param: { id: shipId }, json: { stage, revision, content } });
					setSaveStatus(response.ok ? "Draft saved" : "Couldn’t save draft");
				} catch {
					setSaveStatus("Couldn’t save draft");
				}
			});
		}, 450);
		return () => window.clearTimeout(timeout);
	}, [change, content, revision, shipId, stage, submitting]);

	function update<K extends keyof ReviewDraft>(key: K, value: ReviewDraft[K]) {
		setContent(valueBefore => ({ ...valueBefore, [key]: value }));
		setChange(valueBefore => valueBefore + 1);
		setSaveStatus("Saving draft…");
	}

	const outstanding = fixes.filter(fix => fix.verifications.length === 0);
	const approving = content.decision === "approve";
	const aiDeduction = content.deflateAi ? aiDeductionSeconds : 0;
	const beforeExtra = Math.max(0, secondsAfterDeductions - aiDeduction);
	const extraPercent = content.extraDeflationPercent;
	const extra = calculateExtraDeflation(beforeExtra, extraPercent);
	const payoutReview = stage === "t2" && requiresPayoutReview && reviewerAcceptsHours;
	const canSubmit = stage === "t2"
		? !payoutReview || !aiUnavailable || (content.confirmedMissingAi && content.comment.trim())
		: content.comment.trim() && (approving
			? content.justification.trim() && extraPercent >= 0 && extraPercent <= 100 && (!extraPercent || content.deflationReason.trim())
				&& outstanding.every(fix => content.verifiedFixIds.includes(fix.id))
			: content.decision !== "request-changes" || content.fixes.some(fix => fix.trim()));

	async function submit(event: FormEvent, action: "approve" | "return-to-queue" | "lock" = "approve") {
		event.preventDefault();
		if (submitting) return;
		setError("");
		setSubmitting(true);
		try {
			await saving.current;
			const param = { id: shipId };
			const response = stage === "t2"
				? await target.t2.$post({ param, json: {
					decision: action === "return-to-queue" ? action : "approve",
					revision, reason: content.comment, overlapSeconds: content.overlapSeconds, confirmedMissingAi: content.confirmedMissingAi,
				} })
				: await target.$post({ param, json: {
					...content, revision, lockProject: action === "lock",
					fixes: content.fixes.map(fix => fix.trim()).filter(Boolean),
				} });
			if (!response.ok) {
				const body: { message?: string } = await response.json();
				throw new Error(body.message ?? "Check the highlighted decision fields.");
			}
			await Promise.all([
				userQuery.invalidateQueries({ queryKey: ["pendingReviews"] }),
				userQuery.invalidateQueries({ queryKey: ["review", shipId] }),
			]);
			if (action === "return-to-queue") navigate("/reviews");
		} catch (failure) {
			setError(failure instanceof Error ? failure.message : "Couldn’t submit the review.");
		} finally {
			setSubmitting(false);
		}
	}

	return (
		<form onSubmit={event => void submit(event)} className="grid gap-3 rounded-2xl border-2 border-dark-red bg-egg-yellow p-4 text-dark-red">
			<h2 className="text-xl font-bold">{stage === "t1" ? "T1 decision" : "Admin T2 decision"}</h2>
			<fieldset disabled={submitting} className="grid gap-3">
				{stage === "t1" && <label className="grid gap-1">Decision
					<select className={field} value={content.decision} onChange={event => update("decision", event.target.value as ReviewDraft["decision"])}>
						{Object.entries(decisions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
					</select>
				</label>}
				<label className="grid gap-1">{stage === "t1" ? "Public feedback" : "Admin note"}
					{stage === "t2" && <span className="text-sm">Visible to staff in the review history.</span>}
					<textarea className={field} rows={3} required={stage === "t1"} maxLength={8_000}
						value={content.comment} onChange={event => update("comment", event.target.value)} />
				</label>
				{stage === "t1" && <>
					<label className="grid gap-1">Internal note
						<textarea className={field} rows={2} maxLength={8_000} value={content.note} onChange={event => update("note", event.target.value)} />
					</label>
					{approving && <>
						<label className="grid gap-1">Hours justification
							<textarea className={field} rows={3} required maxLength={8_000}
								value={content.justification} onChange={event => update("justification", event.target.value)} />
						</label>
						<fieldset className="grid gap-2 rounded-lg border border-dark-red/40 px-3 pb-3">
							<legend className="px-1 font-bold">Deflation</legend>
							{aiUnavailable ? <p>AI time breakdown unavailable.</p> : <>
								<p>{content.deflateAi
									? `One-third of tracked AI time counts · ${formatDeduction(aiDeductionSeconds)} deducted`
									: "All tracked AI time counts · no AI deduction"}</p>
								<label className="flex items-start gap-2">
									<input type="checkbox" className="mt-1" checked={!content.deflateAi}
										onChange={event => update("deflateAi", !event.target.checked)} />
									<span>Skip AI time deflation</span>
								</label>
							</>}
							<button type="button" aria-expanded={showExtraDeflation}
								className="justify-self-start underline"
								onClick={() => setShowExtraDeflation(open => !open)}>Extra deflation</button>
							{showExtraDeflation && <div className="grid gap-2">
								<label className="grid gap-1">Extra deflation (%)
									<input className={field} type="number" min={0} max={100} step="any"
										value={extraPercent} onChange={event => update("extraDeflationPercent", event.target.valueAsNumber || 0)} />
								</label>
								<p className="text-sm">Percentage of the time remaining after other deductions.</p>
								{extraPercent > 0 && <label className="mt-2 grid gap-1">Why was the time deflated?
									<textarea className={field} rows={2} required maxLength={8_000} value={content.deflationReason}
										onChange={event => update("deflationReason", event.target.value)} />
								</label>}
							</div>}
							<p className="font-bold">Proposed approved time · {formatDeduction(Math.max(0, beforeExtra - extra))}</p>
						</fieldset>
					</>}
					{outstanding.length > 0 && <div className="grid gap-2">
						<h3 className="font-bold">Verify prior fixes</h3>
						{outstanding.map(fix => <label key={fix.id} className="flex items-start gap-2">
							<input type="checkbox" className="mt-1" checked={content.verifiedFixIds.includes(fix.id)}
								onChange={event => update("verifiedFixIds", event.target.checked
									? [...content.verifiedFixIds, fix.id] : content.verifiedFixIds.filter(id => id !== fix.id))} />
							<span>{fix.description}</span>
						</label>)}
					</div>}
					{content.decision === "request-changes" && <label className="grid gap-1">Required fixes, one per line
						<textarea className={field} rows={4} required value={content.fixes.join("\n")}
							onChange={event => update("fixes", event.target.value.split("\n").slice(0, 30).map(line => line.slice(0, 500)))} />
					</label>}
				</>}
				{stage === "t2" && reviewerAcceptsHours && !payoutReview && (
					<p className="font-bold">Proposed approved time · {formatDeduction(secondsAfterDeductions)}</p>
				)}
				{payoutReview && <>
					{aiUnavailable && <label className="flex items-start gap-2 rounded-lg border border-dark-red p-2 text-sm">
						<input type="checkbox" className="mt-1" checked={content.confirmedMissingAi}
							onChange={event => update("confirmedMissingAi", event.target.checked)} />
						<span>I’ve addressed the unavailable AI breakdown in the admin note.</span>
					</label>}
					<p className="font-bold">Proposed approved time · {formatDeduction(Math.max(0, secondsAfterDeductions + content.overlapSeconds))}</p>
					{maxOverlap > 0 && <label className="grid gap-1">Overlapping deduction (seconds)
						<input className={field} type="number" min={0} max={maxOverlap} step={1}
							value={content.overlapSeconds} onChange={event => update("overlapSeconds", event.target.valueAsNumber || 0)} />
					</label>}
				</>}
				<Button type="submit" className="bg-dark-red text-egg-yellow" disabled={!canSubmit || submitting}>
					{submitting ? "Recording…" : stage === "t2" ? "Approve" : "Submit to T2"}
				</Button>
				{stage === "t2" && <Button type="button" className="border border-dark-red"
					onClick={event => void submit(event, "return-to-queue")}>Return to queue</Button>}
				{stage === "t1" && content.decision === "reject" && <Button type="button" disabled={!content.comment.trim()}
					onClick={event => {
						if (window.confirm("Send a rejection and project lock to admin T2?")) void submit(event, "lock");
					}}>Submit rejection and lock to T2</Button>}
			</fieldset>
			<p role="status" className="text-sm">{saveStatus}</p>
			{error && <p role="alert" className="font-bold">{error}</p>}
		</form>
	);
}
