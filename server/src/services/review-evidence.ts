import z from "zod"
import type { ReviewEvidence } from "@shared/validation"
import type { projects } from "@server/services/db/schema"
import { getHackatimeOwnerToken } from "@server/lib/auth"
import { HEARTBEAT_TIMEOUT_SECONDS, summarizeActivity, type ReviewCommit, type ReviewHeartbeat } from "@server/lib/review-activity"

const githubApi = "https://api.github.com"
const DAY_MS = 86_400_000

function githubRepo(repository: string) {
	try {
		const url = new URL(repository)
		const match = /^\/([\w.-]+)\/([\w.-]+?)\/?$/.exec(url.pathname)
		if (url.protocol === "https:" && url.host === "github.com" && match) {
			return `${match[1]}/${match[2]?.replace(/\.git$/, "")}`
		}
	} catch {
		return undefined
	}
}

async function github(path: string, raw = false) {
	return fetch(githubApi + path, {
		headers: { Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json" },
		redirect: "error",
		signal: AbortSignal.timeout(8000),
	})
}

const filePath = z.string().min(1).max(500).refine(path =>
	!/[\\:\x00-\x1f]/.test(path) && path.split("/").every(part => part && part !== "." && part !== ".."))

export async function lookupReadme(repository: string, through?: Date): Promise<ReviewEvidence["readme"]> {
	const repo = githubRepo(repository)
	if (!repo) return { status: "unavailable" }
	try {
		let ref = ""
		if (through) {
			const commits = await github(`/repos/${repo}/commits?per_page=1&until=${encodeURIComponent(through.toISOString())}`)
			if (commits.status === 409) return { status: "missing" }
			if (commits.status === 404) return { status: "unavailable" }
			if (!commits.ok) return { status: "failed" }
			const [commit] = z.array(z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/) })).parse(await commits.json())
			if (!commit) return { status: "missing" }
			ref = commit.sha
		}
		const response = await github(`/repos/${repo}/readme${ref ? `?ref=${ref}` : ""}`, true)
		if (response.status === 404) {
			const info = await github(`/repos/${repo}`)
			return { status: info.ok ? "missing" : "unavailable" }
		}
		if (!response.ok) return { status: "failed" }
		const reader = response.body?.getReader()
		if (!reader) return { status: "failed" }

		const decoder = new TextDecoder()
		let markdown = ""
		let size = 0
		for (;;) {
			const { value, done } = await reader.read()
			if (done) break
			size += value.byteLength
			if (size > 256_000) {
				await reader.cancel()
				return { status: "failed" }
			}
			markdown += decoder.decode(value, { stream: true })
		}
		return { status: "available", markdown: markdown + decoder.decode(), url: ref ? `https://github.com/${repo}/tree/${ref}#readme` : `https://github.com/${repo}#readme` }
	} catch {
		return { status: "failed" }
	}
}

const initials = z.array(z.object({
	sha: z.string().regex(/^[0-9a-f]{40}$/),
	author: z.object({ login: z.string() }).nullable(),
	commit: z.object({ committer: z.object({ date: z.iso.datetime() }) }),
}))
const details = z.object({ files: z.array(z.object({ filename: filePath })).optional() })

async function repositoryActivity(repository: string, start: Date, end: Date) {
	const paths = new Set<string>()
	const commits: ReviewCommit[] = []
	const repo = githubRepo(repository)
	if (!repo) return { paths, commits }

	try {
		const repoResponse = await github(`/repos/${repo}`)
		if (!repoResponse.ok) return { paths, commits }
		const { default_branch: branch } = z.object({ default_branch: z.string() }).parse(await repoResponse.json())
		const params = new URLSearchParams({ since: start.toISOString(), until: end.toISOString(), per_page: "50", sha: branch })
		const [treeResponse, commitResponse] = await Promise.all([
			github(`/repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`),
			github(`/repos/${repo}/commits?${params}`),
		])
		if (treeResponse.ok) {
			const tree = z.object({ tree: z.array(z.object({ path: z.string(), type: z.string() })) }).parse(await treeResponse.json())
			for (const entry of tree.tree) {
				if (entry.type === "blob" && filePath.safeParse(entry.path).success) paths.add(entry.path)
			}
		}
		if (commitResponse.ok) {
			const records = initials.parse(await commitResponse.json()).reverse()
			for (let i = 0; i < records.length; i += 5) {
				const batch = await Promise.all(records.slice(i, i + 5).map(async record => {
					const response = await github(`/repos/${repo}/commits/${record.sha}`)
					const files = response.ok ? details.parse(await response.json()).files ?? [] : []
					return {
						sha: record.sha,
						date: record.commit.committer.date,
						author: record.author?.login ?? null,
						paths: files.map(file => file.filename),
					}
				}))
				for (const commit of batch) {
					for (const path of commit.paths) paths.add(path)
					commits.push(commit)
				}
			}
		}
		commits.sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
		return { paths, commits, branch }
	} catch {
		return { paths, commits }
	}
}

const heartbeatSchema = z.object({ heartbeats: z.array(z.object({
	id: z.coerce.number().int(),
	time: z.coerce.number().nonnegative(),
	project: z.string().nullish(),
	entity: z.string().nullish(),
	type: z.string().nullish(),
	category: z.string().nullish(),
	branch: z.string().nullish(),
	source_type: z.unknown().optional(),
})) })

export async function getHackatimeEvidence(project: typeof projects.$inferSelect, names: string[], start: Date, end: Date): Promise<ReviewEvidence["hackatime"]> {
	const fallback: ReviewEvidence["hackatime"] = {
		status: names.length ? "unavailable" : "missing", projectNames: names, aiSeconds: null,
		files: [], days: [], commits: [], unmatchedSeconds: 0,
	}
	if (!names.length) return fallback
	try {
		const token = await getHackatimeOwnerToken(project.creatorId)
		if (!token?.accessToken) return fallback
		const linkedProjects = new Set(names)
		const heartbeats: ReviewHeartbeat[] = []
		let previous: ReviewHeartbeat | undefined
		const windowEnd = end.getTime()
		const githubActivity = repositoryActivity(project.repository, start, end)
		const ownerLogin = fetch("https://hackatime.hackclub.com/api/v1/authenticated/me", {
			headers: { Authorization: `Bearer ${token.accessToken}` },
			redirect: "error",
			signal: AbortSignal.timeout(8_000),
		}).then(async response => {
			if (!response.ok) return undefined
			const parsed = z.object({ github_username: z.string().nullish() }).safeParse(await response.json())
			return parsed.success ? parsed.data.github_username ?? undefined : undefined
		}).catch(() => undefined)
		for (let cursor = start.getTime() - HEARTBEAT_TIMEOUT_SECONDS * 1000; cursor < windowEnd;) {
			const next = Math.min(cursor + 7 * DAY_MS, windowEnd)
			const url = new URL("https://hackatime.hackclub.com/api/v1/my/heartbeats")
			url.searchParams.set("start_time", new Date(cursor).toISOString())
			url.searchParams.set("end_time", new Date(next).toISOString())
			const response = await fetch(url, {
				headers: { Authorization: `Bearer ${token.accessToken}` },
				redirect: "error",
				signal: AbortSignal.timeout(12_000),
			})
			if (response.status === 401 || response.status === 403) return fallback
			if (!response.ok) return { ...fallback, status: "failed" }

			for (const row of heartbeatSchema.parse(await response.json()).heartbeats) {
				if (row.time * 1000 < cursor || row.time * 1000 >= next || row.source_type === "test_entry") continue
				if (row.project && linkedProjects.has(row.project)) {
					if (previous) heartbeats.push(previous)
					heartbeats.push({
						id: row.id, time: row.time, project: row.project, entity: row.entity ?? null,
						type: row.type ?? null, category: row.category ?? null, branch: row.branch ?? null,
					})
					previous = undefined
				} else {
					// Preserve the time boundary without retaining unrelated activity attributes.
					previous = { id: row.id, time: row.time, project: null, entity: null, type: null, category: null, branch: null }
				}
			}
			cursor = next
		}

		const { paths, commits, branch } = await githubActivity
		return summarizeActivity(heartbeats, names, start.getTime() / 1000, windowEnd / 1000, paths, commits, branch, await ownerLogin)
	} catch {
		return { ...fallback, status: "failed" } as const
	}
}
