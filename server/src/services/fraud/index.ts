import type { QueryObject } from "@server/services/db"
import { devlogAttachments, devlogs, externalFraudReviews, projects, timeEntries, timeHackatimeLinks, users } from "@server/services/db/schema"
import { and, eq, lt, gt, sql, asc } from "drizzle-orm"
import { ENV, STAGING } from "@server/lib/config"
import { externalTracer, withSpan } from "@server/services/observability"
import { fraudReviewFailures } from "@server/services/observability/metrics"
import { SpanKind } from "@opentelemetry/api"
import { isHardware } from "@shared/validation"

type BaseFraudRequestBody = {
	name: string
	codeUrl: string
	demoUrl: string
	submitter: { // creator
		slackId: string
	} | {
		hackatimeId: number
	}
	window: {
		start?: string // ISO 8601
		end?: string // ISO 8601
	}
	externalId: string // project id
}
type FraudRequestBody = BaseFraudRequestBody & ({
	kind: "hackatime"
	hackatimeProjects: string[]
} | {
	kind: "hardware"
	journal: {
		title: string
		content: string
		loggedAt: string // ISO 8601
		hours: number
		images: string[]
	}[]
})

export class FraudReviewResponseError extends Error {
	readonly message: string
	constructor(message: string) {
		super("Failed posting fraud review");
		this.name = "FraudReviewResponseError";
		this.message = message
		Object.setPrototypeOf(this, FraudReviewResponseError.prototype);
	}
}

export async function postFraudReviewRequest(body: FraudRequestBody) {
	if (STAGING) throw new FraudReviewResponseError("Fraud review is disabled in staging");
	return withSpan(externalTracer, SpanKind.CLIENT, "post_fraud_request", async (span) => {
		const res = await fetch(`https://telescreen.hackclub.com/api/v1/ysws/projects`, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				"Authorization": `Bearer ${ENV.FRAUD_API_KEY}`
			},
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(5000)
		})
		span.setAttributes({
			"project.id": body.externalId,
			"project.codeUrl": body.codeUrl,
			"peer.service": "fraud_robert",
			"http.response.status_code": res.status
		})

		if (!res.ok) {
			fraudReviewFailures.add(1, { reason: "http" })
			const data = await res.json() as { message: string }
			throw new FraudReviewResponseError(data.message)
		}

		return await res.json() as {
			id: string
			kind: "hackatime" | "hardware"
			state: "awaiting_review" | "awaiting_outcome" | "rejected_fraud" | "decided"
			created: boolean
			updateOf: string | null // uuid
			conflicts: string[]
		}
	})
}

export async function requestFraudReview(shipId: string, projectId: string, startDate: Date, endDate: Date, qo: QueryObject) {
	const [fraudReviewInfo] = await qo.select({
		submitter: {
			slackId: users.slackId
		},
		name: projects.name,
		category: projects.category,
		codeUrl: projects.repository,
		demoUrl: projects.demoLink,
	}).from(projects)
		.innerJoin(users, eq(users.id, projects.creatorId))
		.where(eq(projects.id, projectId))
	if (!fraudReviewInfo || fraudReviewInfo.demoUrl === null) {
		fraudReviewFailures.add(1, { reason: "missing_info" })
		throw new Error("Could not get fraud review info")
	}


	const base: BaseFraudRequestBody = {
		...fraudReviewInfo,
		demoUrl: fraudReviewInfo.demoUrl,
		externalId: projectId,
		window: {
			start: startDate.toISOString(),
			end: endDate.toISOString()
		}
	}
	let reqBody: FraudRequestBody;
	if (isHardware((fraudReviewInfo.category))) {
		reqBody = await handleHardwareRequests(base, shipId, projectId, startDate, endDate, qo)

	} else {
		reqBody = await handleHackatimeRequests(base, qo)

	}

	const res = await postFraudReviewRequest(reqBody)

	await qo.insert(externalFraudReviews).values({
		shipId: shipId,
		createdAt: new Date(),
		externalProjectId: res.id
	})
}

async function handleHardwareRequests(base: BaseFraudRequestBody, shipId: string, projectId: string, start: Date, end: Date, qo: QueryObject): Promise<FraudRequestBody> {
	const journal = await qo
		.select({
			content: devlogs.content,
			loggedAt: devlogs.createdAt,
			hours: sql<number>`round(${timeEntries.duration} / 3600.0, 2)`,
			images: sql<string[]>`array(
				select ${devlogAttachments.cdnURL}
				from ${devlogAttachments}
				where ${devlogAttachments.devlogId} = ${devlogs.id}
			)`,
		})
		.from(devlogs)
		.innerJoin(timeEntries, eq(devlogs.timeEntryId, timeEntries.id))
		.where(and(
			eq(devlogs.projectId, projectId),
			gt(devlogs.createdAt, start),
			lt(devlogs.createdAt, end)
		))
		.orderBy(asc(devlogs.createdAt))

	return {
		...base,
		kind: "hardware",
		journal: journal.map((l, i) => ({
			...l,
			loggedAt: l.loggedAt.toISOString(),
			title: `Devlog ${shipId}/${i}`
		}))
	}
}

async function handleHackatimeRequests(base: BaseFraudRequestBody, qo: QueryObject): Promise<FraudRequestBody> {
	const hackatimeProjects = await qo
		.select({ hackatimeProject: timeHackatimeLinks.hackatimeProjectName })
		.from(timeHackatimeLinks)
		.where(eq(timeHackatimeLinks.projectId, base.externalId))
	if (hackatimeProjects.length == 0) {
		fraudReviewFailures.add(1, { reason: "no_hackatime_links" })
		throw new Error("No linked hackatime projects")
	}
	return {
		...base,
		kind: "hackatime",
		hackatimeProjects: hackatimeProjects.map((htp) => htp.hackatimeProject)
	}
}
