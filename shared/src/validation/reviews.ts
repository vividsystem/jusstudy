import z from "zod";
import { reviewDecisionValues, reviewStageValues, shipStatusValues } from "@shared/vars";
import { projectSchema } from "./projects";
import { projectShipSchema } from "./ships";


export const reviewSchema = z.object({
	createdAt: z.date(),
	shipId: z.uuid(),
	passed: z.boolean(),
	comment: z.string().nonempty(),
	note: z.string().nullable().optional(),
	decision: z.enum(reviewDecisionValues).nullable().optional(),
	reviewerId: z.string(),
})

export const NewReviewSchema = z.object({
	passed: z.boolean(),
	comment: z.string().nonempty(),
	note: z.string().optional(),
})

export const LockReviewSchema = z.object({
	comment: z.string().nonempty(),
	note: z.string().optional(),
})


export const PendingShipsResponseSchema = z.object({
	projects: projectSchema,
	project_ships: projectShipSchema,
	timeShipped: z.number().nonnegative()
})

export const ProjectReviewsResponseSchema = z.object({
	reviews: z.array(reviewSchema)
})

export const ShipReviewsResponseSchema = ProjectReviewsResponseSchema.extend({
	state: z.enum(shipStatusValues),
	fixes: z.array(z.object({
		id: z.uuid(),
		reviewShipId: z.uuid(),
		position: z.number().int(),
		description: z.string(),
		verifications: z.array(z.object({
			fixId: z.uuid(),
			attemptId: z.uuid(),
			verifiedAt: z.date(),
		})),
	})),
})

const reviewText = z.string().trim().min(1).max(8_000)
const reviewRevision = z.number().int().positive()
const fixItems = z.array(z.string().trim().min(1).max(500)).max(30)
const verifiedFixIds = z.array(z.uuid()).max(300)
const deflationFields = {
	deflateAi: z.boolean().default(true),
	extraDeflationPercent: z.number().min(0).max(100).default(0),
	deflationReason: z.string().trim().max(8_000).default(""),
}

export const ReviewDraftSchema = z.object({
	decision: z.enum(reviewDecisionValues),
	comment: z.string().max(8_000),
	note: z.string().max(8_000),
	justification: z.string().max(8_000),
	fixes: z.array(z.string().max(500)).max(30),
	verifiedFixIds,
	overlapSeconds: z.number().int().nonnegative(),
	confirmedMissingAi: z.boolean().default(false),
	...deflationFields,
	extraDeflationSeconds: z.number().int().nonnegative().optional(),
})
export type ReviewDraft = z.infer<typeof ReviewDraftSchema>

export const ReviewDraftWriteSchema = z.object({
	stage: z.enum(reviewStageValues),
	revision: reviewRevision,
	content: ReviewDraftSchema,
})

export const T1DecisionSchema = z.object({
	decision: z.enum(reviewDecisionValues),
	revision: reviewRevision,
	comment: reviewText,
	note: z.string().trim().max(8_000).optional(),
	justification: z.string().trim().max(8_000).default(""),
	fixes: fixItems,
	verifiedFixIds,
	lockProject: z.boolean().default(false),
	...deflationFields,
}).superRefine((review, ctx) => {
	if (review.decision === "request-changes" && !review.fixes.length) {
		ctx.addIssue({ code: "custom", path: ["fixes"], message: "Add at least one actionable fix." })
	}
	if (review.decision === "approve" && !review.justification) {
		ctx.addIssue({ code: "custom", path: ["justification"], message: "Explain the approved hours." })
	}
	if (review.decision === "approve" && review.extraDeflationPercent > 0 && !review.deflationReason) {
		ctx.addIssue({ code: "custom", path: ["deflationReason"], message: "Explain the extra deflation." })
	}
	if (review.lockProject && review.decision !== "reject") {
		ctx.addIssue({ code: "custom", path: ["lockProject"], message: "A project lock requires a rejection." })
	}
})
export type T1Decision = z.infer<typeof T1DecisionSchema>
export type SubmittedT1Decision = Omit<T1Decision, "extraDeflationPercent"> & {
	extraDeflationPercent?: number
	extraDeflationSeconds: number
}

export function calculateExtraDeflation(remainingSeconds: number, percent: number) {
	return Math.round(remainingSeconds * percent / 100)
}

export const T2DecisionSchema = z.object({
	decision: z.enum(["approve", "return-to-queue"]),
	revision: reviewRevision,
	reason: z.string().trim().max(8_000).default(""),
	overlapSeconds: z.number().int().nonnegative(),
	confirmedMissingAi: z.boolean().default(false),
})

type EvidenceStatus = "available" | "unavailable" | "missing" | "failed"
export type ReviewEvidence = {
	repository: string
	demoLink: string | null
	banner: string | null
	readme: { status: EvidenceStatus; markdown?: string; url?: string }
	devlogIds: string[]
	hackatime: {
		status: EvidenceStatus
		projectNames: string[]
		aiSeconds: number | null
		files: { path: string; seconds: number }[]
		days: { date: string; seconds: number }[]
		commits: { sha: string; date: string; seconds: number }[]
		unmatchedSeconds: number
	}
}
