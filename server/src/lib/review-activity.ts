import type { ReviewEvidence } from "@shared/validation"

export const HEARTBEAT_TIMEOUT_SECONDS = 120
const DAY_SECONDS = 86_400
const COMMIT_WINDOW_SECONDS = DAY_SECONDS

export type ReviewHeartbeat = {
	id: number
	time: number
	project: string | null
	entity: string | null
	type: string | null
	category: string | null
	branch: string | null
}

export type ReviewCommit = { sha: string; date: string; author: string | null; paths: string[] }

function repositoryPath(entity: string | null, paths: Set<string>) {
	if (!entity) return undefined
	const parts = entity.replace(/\\/g, "/").split("/")
	for (let i = 0; i < parts.length; i++) {
		const candidate = parts.slice(i).join("/")
		if (paths.has(candidate)) return candidate
	}
}

export function summarizeActivity(
	heartbeats: ReviewHeartbeat[],
	projectNames: string[],
	start: number,
	end: number,
	paths: Set<string>,
	commits: ReviewCommit[],
	branch?: string,
	ownerLogin?: string,
): ReviewEvidence["hackatime"] {
	const links = new Set(projectNames)
	const activity = heartbeats.sort((a, b) => a.time - b.time || a.id - b.id)
	const files = new Map<string, number>()
	const days = new Map<string, number>()
	const estimates = commits.map(commit => ({ sha: commit.sha, date: commit.date, seconds: 0 }))
	const commitTimes = commits.map(commit => Date.parse(commit.date) / 1000)
	const commitsByPath = new Map<string, number[]>()
	for (const [index, commit] of commits.entries()) {
		if (ownerLogin && commit.author && commit.author.toLowerCase() !== ownerLogin.toLowerCase()) continue
		for (const path of commit.paths) {
			const indices = commitsByPath.get(path) ?? []
			indices.push(index)
			commitsByPath.set(path, indices)
		}
	}

	let aiSeconds = 0
	let categoryUnavailable = false
	let unmatchedSeconds = 0
	let previous: number | undefined
	for (const heartbeat of activity) {
		const time = heartbeat.time
		const intervalStart = Math.max(start, time - HEARTBEAT_TIMEOUT_SECONDS, previous ?? time)
		const intervalEnd = Math.min(end, time)
		previous = time
		if (intervalEnd <= intervalStart || !heartbeat.project || !links.has(heartbeat.project)) continue
		if (heartbeat.category && !["coding", "building", "debugging", "ai coding"].includes(heartbeat.category)) continue
		if (!heartbeat.category) categoryUnavailable = true

		const duration = intervalEnd - intervalStart
		if (heartbeat.category === "ai coding") aiSeconds += duration
		const path = heartbeat.type === "file" ? repositoryPath(heartbeat.entity, paths) : undefined
		if (path) files.set(path, (files.get(path) ?? 0) + duration)

		for (let dayStart = intervalStart; dayStart < intervalEnd;) {
			const date = new Date(dayStart * 1000).toISOString().slice(0, 10)
			const next = Math.min(intervalEnd, (Math.floor(dayStart / DAY_SECONDS) + 1) * DAY_SECONDS)
			days.set(date, (days.get(date) ?? 0) + next - dayStart)
			dayStart = next
		}

		const index = path && (!branch || !heartbeat.branch || branch === heartbeat.branch)
			? commitsByPath.get(path)?.find(i => {
				const commitTime = commitTimes[i]!
				return time <= commitTime && intervalStart >= commitTime - COMMIT_WINDOW_SECONDS
			})
			: undefined
		if (index === undefined) unmatchedSeconds += duration
		else estimates[index]!.seconds += duration
	}

	return {
		status: "available",
		projectNames,
		aiSeconds: categoryUnavailable ? null : Math.round(aiSeconds),
		files: [...files].map(([path, seconds]) => ({ path, seconds })).sort((a, b) => b.seconds - a.seconds),
		days: [...days].map(([date, seconds]) => ({ date, seconds })),
		commits: estimates,
		unmatchedSeconds,
	}
}
