import type { QueryObject } from "@server/services/db"
// import { joeFraudReviews, projects, timeHackatimeLinks, users } from "@server/services/db/schema"
// import { eq } from "drizzle-orm"
// import { ENV } from "@server/lib/config"
// import { externalTracer, withSpan } from "@server/services/observability"
// import { fraudReviewFailures } from "@server/services/observability/metrics"
// import { SpanKind } from "@opentelemetry/api"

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
	}
})

export class FraudReviewResponseError extends Error {
	readonly res: Response
	constructor(res: Response) {
		super("Failed posting fraud review");
		this.name = "FraudReviewResponseError";
		this.res = res
		Object.setPrototypeOf(this, FraudReviewResponseError.prototype);
	}
}

export async function postFraudReviewRequest(_body: FraudRequestBody) {
	throw new Error("Not migrated yet")
	// return withSpan(externalTracer, SpanKind.CLIENT, "post_fraud_request", async (span) => {
	// 	const res = await fetch(`https://telescreen.hackclub.com/api/v1/ysws/projects`, {
	// 		method: "POST",
	// 		headers: {
	// 			"Content-Type": "application/json",
	// 			"Authorization": `Bearer ${ENV.FRAUD_API_KEY}`
	// 		},
	// 		body: JSON.stringify(body)
	// 	})
	// 	span.setAttributes({
	// 		"project.id": body.externalId,
	// 		"project.codeUrl": body.codeUrl,
	// 		"peer.service": "fraud_robert",
	// 		"http.response.status_code": res.status
	// 	})
	//
	// 	if (!res.ok) {
	// 		fraudReviewFailures.add(1, { reason: "http" })
	// 		throw new FraudReviewResponseError(res)
	// 	}
	//
	// 	return await res.json() as {
	// 		/* todo */
	// 	}
	// })
}


export async function requestFraudReview(_shipId: string, _projectId: string, _tx: QueryObject) {
	throw new Error("Not migrated yet")
	// 	const [fraudReviewInfo] = await tx.select({
	// 		submitter: {
	// 			slackId: users.slackId
	// 		},
	// 		name: projects.name,
	// 		codeUrl: projects.repository,
	// 		demoUrl: projects.demoLink,
	// 		{}
	// 	}).from(projects)
	// 	.innerJoin(users, eq(users.id, projects.creatorId))
	// 	.where(eq(projects.id, projectId))
	// if (!fraudReviewInfo) {
	// 	fraudReviewFailures.add(1, { reason: "missing_info" })
	// 	throw new Error("Could not get fraud review info")
	// }
	//
	// const hackatimeProjects = await tx
	// 	.select({ hackatimeProject: timeHackatimeLinks.hackatimeProjectName })
	// 	.from(timeHackatimeLinks)
	// 	.where(eq(timeHackatimeLinks.projectId, projectId))
	// if (hackatimeProjects.length == 0) {
	// 	fraudReviewFailures.add(1, { reason: "no_hackatime_links" })
	// 	throw new Error("No linked hackatime projects")
	// }
	//
	// const res = await postFraudReviewRequest({
	// 	...fraudReviewInfo,
	// 	demoLink: fraudReviewInfo.demoLink || undefined,
	// 	hackatimeProjects: hackatimeProjects.map(p => p.hackatimeProject),
	// 	organizerPlatformId: shipId
	// })
	//
	// await tx.insert(joeFraudReviews).values({
	// 	shipId: shipId,
	// 	joeProjectId: res.id
	// })
}
