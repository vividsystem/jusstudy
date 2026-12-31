import { expect, test } from "bun:test"
import { createHmac, randomUUID } from "node:crypto"
import { eq } from "drizzle-orm"

const testDatabase = process.env.REVIEW_TEST_DATABASE_URL
const sessionSecret = "review-fixture-only-session-secret-0000"
const fraudSecret = "review-fixture-only-fraud-secret"
const origin = "http://localhost:5173"

test.skipIf(!testDatabase)("owner resubmission, concurrent T1 and T2, and Telescreen revisions", async () => {
	if (!testDatabase || !["localhost", "127.0.0.1"].includes(new URL(testDatabase).hostname)) {
		throw new Error("Set REVIEW_TEST_DATABASE_URL to a migrated, disposable local database.")
	}
	const now = Date.now()
	Object.assign(process.env, {
		DATABASE_URL: testDatabase, REDIS_URL: process.env.REVIEW_TEST_REDIS_URL ?? "redis://localhost:6379",
		BETTER_AUTH_SECRET: sessionSecret, FRAUD_SIGNING_SECRET: fraudSecret,
		CLIENT_URL: origin, CORS_ORIGIN: origin, SERVER_URL: "http://localhost:3000",
		START_DATE: new Date(now - 86_400_000).toISOString(),
		BOT_HOST: "http://localhost:58080", AWS_ENDPOINT_URL_S3: "http://localhost:58081",
		CDN_PUBLIC_ENDPOINT: "http://localhost:58081",
		BOT_ACCESS_TOKEN: "fixture", FRAUD_API_KEY: "fixture", HACKCLUB_AUTH_CLIENT_ID: "fixture",
		HACKCLUB_AUTH_CLIENT_SECRET: "fixture", AWS_ACCESS_KEY_ID: "fixture", AWS_SECRET_ACCESS_KEY: "fixture",
		HACKATIME_UID: "fixture", HACKATIME_SECRET: "fixture",
	})

	const { default: app } = await import("../src/index")
	const { default: db } = await import("../src/services/db")
	const {
		accounts, externalFraudReviews, projects, projectShips, projectReviews, reviewHours,
		reviewT1Decisions, reviewT2Decisions, sessions, staffGrants, projectLocks, timeEntries, timeHackatimeLinks, users, projectStats, votingRounds, votingRoundProjects,
	} = await import("../src/services/db/schema")
	const roles = ["participant", "reviewer", "reviewer", "admin", "admin", "participant"] as const
	const identities = roles.map((type, index) => ({
		id: randomUUID(), type, name: `Fixture ${index}`, nickname: `Fixture ${index}`,
		email: `${randomUUID()}@example.invalid`, slackId: `U${randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase()}`,
		yswsEligible: true, verificationStatus: "verified",
	}))
	await db.insert(users).values(identities)
	await db.insert(staffGrants).values([
		{ userId: identities[1]!.id, permission: "review_t1" },
		{ userId: identities[2]!.id, permission: "review_t1" },
		{ userId: identities[3]!.id, permission: "review_t2" },
		{ userId: identities[4]!.id, permission: "review_t2" },
		{ userId: identities[2]!.id, permission: "review_t2" },
	])
	const sessionTokens = roles.map(() => randomUUID())
	await db.insert(sessions).values(identities.map((identity, index) => ({
		id: randomUUID(), userId: identity.id, token: sessionTokens[index]!, expiresAt: new Date(now + 3_600_000),
	})))

	const [project] = await db.insert(projects).values({
		creatorId: identities[0]!.id, name: "Review workflow fixture", category: "Web Development",
		repository: "https://github.com/fixture/review-project", demoLink: "https://example.invalid/demo",
		banner: "https://example.invalid/banner.png", totalTime: 32_400,
	}).returning()
	if (!project) throw new Error("Fixture project was not created.")
	const [entry] = await db.insert(timeEntries).values({
		projectId: project.id, duration: 32_400, timeAnchor: 32_400, type: "htlink", createdAt: new Date(now - 1000),
	}).returning()
	await db.insert(timeHackatimeLinks).values({
		projectId: project.id, userId: identities[0]!.id, timeEntryId: entry!.id, hackatimeProjectName: "fixture-study", link: true,
	})
	await db.insert(accounts).values({
		id: randomUUID(), accountId: randomUUID(), userId: identities[0]!.id, providerId: "hackatime",
		accessToken: "fixture-owner-token", scope: "profile,read",
	})
	const sha = "a".repeat(40)
	const externalId = randomUUID()
	const originalFetch = globalThis.fetch
	let ownerTokenUsed = false
	let readmeMode: "available" | "missing" | "unavailable" | "failed" = "available"
	globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
		const url = new URL(input instanceof Request ? input.url : input.toString())
		if (url.hostname === "nda.hackclub.com") return Response.json({ status: "signed", nda_version: "fixture" })
		if (url.hostname === "hackatime.hackclub.com") {
			ownerTokenUsed ||= new Headers(init?.headers).get("Authorization") === "Bearer fixture-owner-token"
			if (url.pathname.endsWith("/me")) return Response.json({ github_username: "fixture-user" })
			if (url.pathname.endsWith("/heartbeats")) return Response.json({ heartbeats: [
				{ id: 1, time: now / 1000 - 300, project: "fixture-study", category: "coding", type: "file", entity: "/secret/path/src/app.ts" },
				{ id: 2, time: now / 1000 - 200, project: "fixture-study", category: "ai coding", type: "file", entity: "/secret/path/src/app.ts" },
				{ id: 3, time: now / 1000 - 100, project: "private-project", category: "coding", type: "file", entity: "/secret/other.ts" },
			] })
		}
		if (url.hostname === "api.github.com") {
			if (url.pathname.endsWith("/readme")) return readmeMode === "available"
				? new Response("# Fixture README\n\n<script>unsafe()</script>")
				: new Response(null, { status: readmeMode === "failed" ? 500 : 404 })
			if (url.pathname.endsWith("/trees/main")) return Response.json({ tree: [{ path: "src/app.ts", type: "blob" }] })
			if (url.pathname.endsWith("/commits")) return Response.json([{
				sha, author: { login: "fixture-user" }, commit: { committer: { date: new Date(now - 190_000).toISOString() } },
			}])
			if (url.pathname.endsWith(sha)) return Response.json({ files: [{ filename: "src/app.ts" }] })
			return readmeMode === "unavailable" ? new Response(null, { status: 404 }) : Response.json({ default_branch: "main" })
		}
		if (url.hostname === "telescreen.hackclub.com") return Response.json({ id: externalId })
		if (url.port === "58080") return Response.json({ ok: true, channel: "fixture", ts: "fixture" })
		throw new Error("Unrecognized review test provider")
	}, originalFetch)

	function signature(secret: string, text: string, encoding: "base64" | "hex") {
		return createHmac("sha256", secret).update(text).digest(encoding)
	}

	function call(actor: number, route: string, method = "GET", body?: object) {
		const token = sessionTokens[actor]!
		const cookie = encodeURIComponent(`${token}.${signature(sessionSecret, token, "base64")}`)
		return app.request(route, {
			method, body: body ? JSON.stringify(body) : undefined,
			headers: { cookie: `better-auth.session_token=${cookie}`, origin, "content-type": "application/json" },
		})
	}

	const reviews = (shipId: string) => `/api/ships/${shipId}/reviews`
	const approval = {
		decision: "approve", revision: 1, comment: "Demo and source verified.", note: "Internal fixture note",
		justification: "Reviewed the tracked time and devlogs.", fixes: [], verifiedFixIds: [],
	}

	function fraud(externalId: string, status: "approved" | "rejected" | "cleared", second: number, deflateHours = 0) {
		const date = new Date(now + 60_000 + 1000 * second).toISOString()
		const payload = JSON.stringify({
			event: status === "cleared" ? "outcome.cleared" : "outcome.set",
			deliveryId: randomUUID(), eventId: `fixture-${second}`, projectId: externalId,
			projectName: project!.name, submitter: { profileId: randomUUID(), slackId: null, hackatimeId: null },
			...(status === "cleared" ? { previousStatus: "approved", clearedAt: date } : { outcome: {
				status, reviewedAt: date, reason: "Fixture outcome", reviewerName: null, trustScore: 1,
				reviewFields: { deflateHours, deflationReason: "Fixture fraud correction" },
			} }),
		})
		const sent = String(Math.floor(Date.now() / 1000))
		return app.request("/api/integrations/robert/webhook", {
			method: "POST", body: payload,
			headers: {
				"CF-Connecting-IP": "127.0.0.1",
				"Content-Type": "application/json", "X-Robert-Timestamp": sent,
				"X-Robert-Signature": `sha256=${signature(fraudSecret, `${sent}.${payload}`, "hex")}`,
			},
		})
	}

	try {
		const { lookupReadme } = await import("../src/services/review-evidence")
		for (const status of ["missing", "unavailable", "failed"] as const) {
			readmeMode = status
			expect((await lookupReadme(project.repository)).status).toBe(status)
		}
		readmeMode = "available"
		const created = await call(0, `/api/projects/${project.id}/ships`, "POST")
		expect(created.status).toBe(201)
		const firstId = (await created.json()).ship.id
		expect((await call(0, `${reviews(firstId)}/workspace`)).status).toBe(403)
		const workspace = await call(1, `${reviews(firstId)}/workspace`)
		expect(workspace.status).toBe(200)
		const initial = await workspace.json()
		expect(ownerTokenUsed).toBeTrue()
		expect(initial.hours.claimedSeconds).toBe(32_400)
		expect(initial.hours.aiSeconds).toBe(100)
		expect(initial.hours.evidence.hackatime.files[0].path).toBe("src/app.ts")
		expect(initial.hours.evidence.hackatime.commits[0].seconds).toBe(100)
		expect(JSON.stringify(initial)).not.toContain("/secret/")
		expect(JSON.stringify(initial)).not.toContain("fixture-owner-token")
		const draft = { ...approval, confirmedMissingAi: false, overlapSeconds: 0 }
		expect((await call(1, `${reviews(firstId)}/draft`, "PUT", { stage: "t1", revision: 1, content: draft })).status).toBe(200)
		expect((await (await call(1, `${reviews(firstId)}/workspace`)).json()).draft.note).toBe(approval.note)
		expect((await (await call(2, `${reviews(firstId)}/workspace`)).json()).draft).toBeNull()
		expect((await call(1, reviews(firstId), "POST", { ...approval, decision: "request-changes" })).status).toBe(400)
		const adminApprove = { decision: "approve", revision: 1, overlapSeconds: 0 }
		expect((await call(1, reviews(firstId), "POST", {
			...approval, justification: undefined, decision: "request-changes", fixes: ["Add keyboard navigation."],
		})).status).toBe(201)
		const beforeAdmin = await (await call(0, reviews(firstId))).json()
		expect(beforeAdmin.state).toBe("pre-t2")
		expect(beforeAdmin.fixes).toHaveLength(0)
		expect(beforeAdmin.reviews).toHaveLength(0)
		expect((await call(1, `${reviews(firstId)}/workspace`)).status).toBe(403)
		const t2Queue = await (await call(3, "/api/reviews/pending")).json()
		expect(t2Queue.pendingProjects.some((entry: { project_ships: { id: string } }) => entry.project_ships.id === firstId)).toBe(true)
		const adminReview = await (await call(3, `${reviews(firstId)}/workspace`)).json()
		expect(adminReview.t1Review.content.fixes).toEqual(["Add keyboard navigation."])
		expect(adminReview.t1Review.content.note).toBe(approval.note)
		expect((await call(3, `${reviews(firstId)}/t2`, "POST", adminApprove)).status).toBe(201)
		const ownerReview = await (await call(0, reviews(firstId))).json()
		expect(ownerReview.reviews[0].note).toBeUndefined()
		expect(ownerReview.fixes[0].description).toBe("Add keyboard navigation.")
		expect((await call(5, reviews(firstId))).status).toBe(403)

		const reship = await call(0, `/api/projects/${project.id}/ships`, "POST")
		expect(reship.status).toBe(201)
		const second = (await reship.json()).ship
		expect(second.previousAttemptId).toBe(firstId)
		const ready = await (await call(1, `${reviews(second.id)}/workspace`)).json()
		expect(ready.hours.claimedSeconds).toBe(32_400)
		expect((await call(1, reviews(second.id), "POST", approval)).status).toBe(400)
		const verified = { ...approval, verifiedFixIds: [ownerReview.fixes[0].id], extraDeflationPercent: 5 }
		expect((await call(1, reviews(second.id), "POST", verified)).status).toBe(400)
		expect((await call(1, reviews(second.id), "POST", {
			...verified, extraDeflationPercent: 101, deflationReason: "Exceeds the remaining time.",
		})).status).toBe(400)
		const withDeflation = { ...verified, deflationReason: "Remove setup time that did not contribute to the project." }
		const racedT1 = await Promise.all([call(1, reviews(second.id), "POST", withDeflation), call(2, reviews(second.id), "POST", withDeflation)])
		expect(racedT1.map(response => response.status).sort()).toEqual([201, 409])
		expect(await db.select().from(projectReviews).where(eq(projectReviews.shipId, second.id))).toHaveLength(0)
		const beforeVoting = await (await call(3, `${reviews(second.id)}/workspace`)).json()
		expect(beforeVoting.stage).toBe("t2")
		expect(beforeVoting.t1Review.content.justification).toBe(approval.justification)
		expect(beforeVoting.t1Review.content.deflationReason).toBe(withDeflation.deflationReason)
		expect(beforeVoting.hours.aiDeductionSeconds).toBe(33)
		expect(beforeVoting.t1Review.content.extraDeflationPercent).toBe(5)
		expect(beforeVoting.t1Review.content.extraDeflationSeconds).toBe(1618)
		expect(beforeVoting.hours.reviewerDeductionSeconds).toBe(1618)
		await expect(async () => {
			await db.update(projectShips).set({ state: "voting" }).where(eq(projectShips.id, second.id))
		}).toThrow()
		expect((await call(3, `${reviews(second.id)}/t2`, "POST", {
			...adminApprove, decision: "return-to-queue", reason: "Recheck the setup time.",
		})).status).toBe(201)
		expect((await (await call(0, reviews(second.id))).json()).state).toBe("pre-initial")
		expect((await call(3, `${reviews(second.id)}/t2`, "POST", adminApprove)).status).toBe(409)
		expect((await call(2, reviews(second.id), "POST", { ...withDeflation, revision: 2 })).status).toBe(201)
		expect(await db.select().from(reviewT1Decisions).where(eq(reviewT1Decisions.shipId, second.id))).toHaveLength(2)
		expect((await call(3, `${reviews(second.id)}/t2`, "POST", { ...adminApprove, revision: 2 })).status).toBe(201)
		expect((await (await call(0, reviews(second.id))).json()).state).toBe("voting")
		expect(await db.select().from(projectReviews).where(eq(projectReviews.shipId, second.id))).toHaveLength(1)
		await expect(async () => {
			await db.update(projectShips).set({ state: "pre-payout" }).where(eq(projectShips.id, second.id))
		}).toThrow()
		const opponents = await db.insert(projects).values([1, 2, 3].map(index => ({
			creatorId: identities[5]!.id, name: `Voting fixture ${index}`,
			repository: "https://example.invalid/voting", category: "Web Development" as const,
		}))).returning({ id: projects.id })
		await db.insert(projectStats).values(opponents.map(opponent => ({ projectId: opponent.id })))
		await db.update(projectStats).set({ sigma: 1 }).where(eq(projectStats.projectId, project.id))
		const [round] = await db.insert(votingRounds).values({ voterId: identities[5]!.id }).returning()
		const projectIds = [project.id, ...opponents.map(opponent => opponent.id)]
		await db.insert(votingRoundProjects).values(projectIds.map((projectId, index) => ({
			projectId, position: index + 1, roundId: round!.id,
		})))
		const vote = await call(5, `/api/vote/rounds/${round!.id}/rate`, "POST", { ratings: projectIds.map(projectId => ({
			projectId, creativity: 3, technicality: 3, documentation: 2, implementation: 2, feedback: "Fixture vote",
		})) })
		expect(vote.status).toBe(200)
		const [fraudRecord] = await db.select().from(externalFraudReviews).where(eq(externalFraudReviews.shipId, second.id))
		expect(fraudRecord?.externalProjectId).toBe(externalId)

		expect((await fraud(externalId, "approved", 1, 0.5)).status).toBe(200)
		expect((await fraud(externalId, "approved", 1, 0.5)).status).toBe(200)
		const [t2Pending] = await db.select().from(projectShips).where(eq(projectShips.id, second.id))
		expect(t2Pending?.state).toBe("pre-t2")
		expect(t2Pending?.payout).toBeNull()
		expect((await call(1, `${reviews(second.id)}/t2`, "POST", { decision: "approve", revision: 3, reason: "Reviewed", overlapSeconds: 10 })).status).toBe(403)
		const t2 = { decision: "approve", revision: 3, reason: "Reviewed hours and reconciled overlap.", overlapSeconds: 10 }
		const racedT2 = await Promise.all([call(3, `${reviews(second.id)}/t2`, "POST", t2), call(4, `${reviews(second.id)}/t2`, "POST", t2)])
		expect(racedT2.map(response => response.status).sort()).toEqual([201, 409])
		const [released] = await db.select().from(projectShips).where(eq(projectShips.id, second.id))
		expect(released?.state).toBe("pre-payout")
		const records = await db.select().from(reviewHours).where(eq(reviewHours.shipId, second.id))
		expect(records.find(record => record.revision === 3)?.finalSeconds).toBe(32_400 - 33 - 1618 - 1_800 + 10)

		expect((await fraud(externalId, "cleared", 2)).status).toBe(200)
		expect((await call(3, `${reviews(second.id)}/t2`, "POST", t2)).status).toBe(409)
		expect((await fraud(externalId, "approved", 3, 0.25)).status).toBe(200)
		const changed = await (await call(3, `${reviews(second.id)}/workspace`)).json()
		expect(changed.hours.fraudDeductionSeconds).toBe(900)
		expect(changed.hours.revision).toBe(5)
		expect(changed.t2History).toHaveLength(3)
		expect((await call(3, `${reviews(second.id)}/t2`, "POST", {
			...t2, revision: 5, decision: "return-to-queue", reason: "Document the final build.",
		})).status).toBe(201)
		const [returned] = await db.select().from(projectShips).where(eq(projectShips.id, second.id))
		expect(returned?.state).toBe("pre-initial")
		expect(returned?.payout).toBeNull()
		expect(await db.select().from(reviewT2Decisions).where(eq(reviewT2Decisions.shipId, second.id))).toHaveLength(4)
		expect((await fraud(externalId, "approved", 4, 0.25)).status).toBe(200)
		expect((await (await call(0, reviews(second.id))).json()).state).toBe("pre-initial")
		expect((await call(2, reviews(second.id), "POST", {
			...approval, revision: 7, decision: "reject", justification: undefined, lockProject: true,
		})).status).toBe(201)
		expect((await (await call(0, reviews(second.id))).json()).state).toBe("pre-t2")
		expect(await db.select().from(projectLocks).where(eq(projectLocks.shipId, second.id))).toHaveLength(0)
		expect((await call(2, `${reviews(second.id)}/t2`, "POST", { ...adminApprove, revision: 7 })).status).toBe(403)
		expect((await call(3, `${reviews(second.id)}/t2`, "POST", { ...adminApprove, revision: 7 })).status).toBe(201)
		expect(await db.select().from(projectLocks).where(eq(projectLocks.shipId, second.id))).toHaveLength(1)
		expect((await (await call(0, reviews(second.id))).json()).state).toBe("failed")

		const [updateProject] = await db.insert(projects).values({
			creatorId: identities[5]!.id, name: "Previously credited time", repository: "https://example.invalid/updates",
			category: "Web Development", demoLink: "https://example.invalid/demo", banner: "https://example.invalid/banner",
		}).returning()
		await db.insert(projectShips).values({
			projectId: updateProject!.id, state: "finished", payout: 5, requiresT2: false,
			createdAt: new Date(now - 500_000),
		})
		await db.insert(timeEntries).values([
			{ projectId: updateProject!.id, duration: 20_000, timeAnchor: 20_000, type: "manual", createdAt: new Date(now - 600_000) },
			{ projectId: updateProject!.id, duration: 3_600, timeAnchor: 23_600, type: "manual", createdAt: new Date(now - 400_000) },
		])
		const update = await call(5, `/api/projects/${updateProject!.id}/ships`, "POST")
		expect(update.status).toBe(201)
		const updateId = (await update.json()).ship.id
		const updateWorkspace = await (await call(1, `${reviews(updateId)}/workspace`)).json()
		expect(updateWorkspace.hours.claimedSeconds).toBe(3_600)
		expect(updateWorkspace.hours.aiSeconds).toBeNull()
		expect((await call(1, reviews(updateId), "POST", approval)).status).toBe(201)
		expect((await call(3, `${reviews(updateId)}/t2`, "POST", adminApprove)).status).toBe(201)
		const updateExternal = randomUUID()
		await db.transaction(async tx => {
			await tx.update(projectShips).set({ state: "pre-fraud" }).where(eq(projectShips.id, updateId))
			await tx.insert(externalFraudReviews).values({ externalProjectId: updateExternal, shipId: updateId, createdAt: new Date(now) })
		})
		expect((await fraud(updateExternal, "approved", 5)).status).toBe(200)
		const missingAi = { ...t2, revision: 2, overlapSeconds: 0, reason: "No Hackatime breakdown for the manually documented update." }
		const needsAiConfirmation = await call(3, `${reviews(updateId)}/t2`, "POST", missingAi)
		expect(needsAiConfirmation.status, await needsAiConfirmation.text()).toBe(400)
		expect((await call(3, `${reviews(updateId)}/t2`, "POST", { ...missingAi, confirmedMissingAi: true })).status).toBe(201)
	} finally {
		globalThis.fetch = originalFetch
	}
}, 20_000)
