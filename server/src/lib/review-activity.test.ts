import { describe, expect, test } from "bun:test"
import { summarizeActivity, type ReviewHeartbeat } from "./review-activity"
import { calculateReviewHours } from "./review-hours"

function heartbeat(time: number, fields: Partial<ReviewHeartbeat> = {}): ReviewHeartbeat {
	return {
		id: time, time, project: "study", entity: "/home/private/study/src/index.ts", type: "file",
		category: "coding", branch: "main", ...fields,
	}
}

describe("review activity", () => {
	test("clips intervals to the ship window, splits activity at midnight and counts each interval once", () => {
		const result = summarizeActivity([
			heartbeat(86_290),
			heartbeat(86_410, { category: "ai coding" }),
			heartbeat(86_410, { id: 86_411 }),
			heartbeat(86_425, { project: "unrelated", entity: "/private/other/file.js" }),
			heartbeat(86_450, { entity: "/private/unmatched.ts" }),
			heartbeat(87_000),
		], ["study"], 86_380, 86_450, new Set(["src/index.ts"]), [{
			sha: "a", date: new Date(86_420_000).toISOString(), author: "owner", paths: ["src/index.ts"],
		}, {
			sha: "b", date: new Date(86_450_000).toISOString(), author: "owner", paths: ["src/index.ts"],
		}], "main", "owner")
		expect(result.aiSeconds).toBe(30)
		expect(result.files).toEqual([{ path: "src/index.ts", seconds: 30 }])
		expect(result.days).toEqual([
			{ date: "1970-01-01", seconds: 20 }, { date: "1970-01-02", seconds: 35 },
		])
		expect(result.commits.map(commit => commit.seconds)).toEqual([30, 0])
		expect(result.unmatchedSeconds).toBe(25)
		expect(JSON.stringify(result)).not.toContain("/private")
		expect(JSON.stringify(result)).not.toContain("unrelated")
	})

	test("caps idle gaps and leaves mismatched authors and branches unmatched", () => {
		const result = summarizeActivity([heartbeat(10), heartbeat(300, { branch: "other" })], ["study"], 0, 400,
			new Set(["src/index.ts"]), [{
				sha: "a", date: new Date(301_000).toISOString(), author: "another-owner", paths: ["src/index.ts"],
			}], "main", "owner")
		expect(result.days[0]?.seconds).toBe(120)
		expect(result.unmatchedSeconds).toBe(120)
		expect(result.aiSeconds).toBe(0)
	})

	test("marks missing category metadata as unavailable", () => {
		const result = summarizeActivity([heartbeat(1), heartbeat(30, { category: null })],
			["study"], 0, 40, new Set(), [])
		expect(result.aiSeconds).toBeNull()
	})
})

describe("review hours", () => {
	test("deducts one-third of eligible AI coding and rounds once", () => {
		expect(calculateReviewHours(32_400, 10_800, 0, 0)).toEqual({
			aiDeductionSeconds: 3_600, finalSeconds: 28_800,
		})
		expect(calculateReviewHours(20, 8, 0, 0)).toEqual({ aiDeductionSeconds: 3, finalSeconds: 17 })
		expect(calculateReviewHours(20, 0, 0, 0)).toEqual({ aiDeductionSeconds: 0, finalSeconds: 20 })
	})

	test("preserves missing evidence and reconciles overlap", () => {
		expect(calculateReviewHours(20, null, 5, 0)).toEqual({ aiDeductionSeconds: null, finalSeconds: 15 })
		expect(calculateReviewHours(20, 9, 5, 2)).toEqual({ aiDeductionSeconds: 3, finalSeconds: 14 })
		expect(() => calculateReviewHours(20, 9, 5, 4)).toThrow(RangeError)
	})
})
