export function calculateReviewHours(claimedSeconds: number, aiSeconds: number | null, fraudSeconds: number, overlapSeconds: number, otherDeductionSeconds = 0) {
	const aiDeductionSeconds = getAiDeduction(claimedSeconds, aiSeconds)
	return {
		aiDeductionSeconds,
		finalSeconds: calculateFinalSeconds(claimedSeconds, aiDeductionSeconds, fraudSeconds, overlapSeconds, otherDeductionSeconds),
	}
}

export function getAiDeduction(claimedSeconds: number, aiSeconds: number | null) {
	if (aiSeconds === null) return null
	const trackedAiSeconds = Math.min(claimedSeconds, aiSeconds)
	return trackedAiSeconds - Math.round(trackedAiSeconds / 3)
}

export function calculateFinalSeconds(claimedSeconds: number, aiDeductionSeconds: number | null, fraudSeconds: number, overlapSeconds: number, otherDeductionSeconds: number) {
	if (overlapSeconds > Math.min(aiDeductionSeconds ?? 0, fraudSeconds)) {
		throw new RangeError("Overlap exceeds the recorded deductions.")
	}

	return Math.max(0, claimedSeconds - (aiDeductionSeconds ?? 0) - fraudSeconds - otherDeductionSeconds + overlapSeconds)
}
