import { ENV, STAGING } from "@server/lib/config";
import { externalTracer, withSpan } from "../observability";
import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { externalServiceFailures } from "../observability/metrics";

export async function getMultipleUserProjectsNoOauth(username: string, projects: string[]) {
	if (STAGING) return { ok: false as const, error: "Hackatime is disabled in staging" };
	return await withSpan(externalTracer, SpanKind.CLIENT, "hackatimeNoOauth.user.projects", async (span) => {
		const res = await fetch(`https://hackatime.hackclub.com/api/v1/users/${username}/projects/details?projects=${projects.join(",")}&since=${ENV.START_DATE}`)
		if (!res.ok) {
			externalServiceFailures.add(1, { service: "hackatime", operation: "/v1/users/{username}/projects/details" })
			span.setAttributes({ username, projects })
			span.setStatus({ code: SpanStatusCode.ERROR })

			const d = await res.json() as { error: string }
			return { ok: false, error: d.error } as { ok: false, error: string }
		}

		const body = await res.json() as {
			projects: {
				archived: boolean,
				first_heartbeat: string | null
				languages: string[]
				last_heartbeat: string | null
				most_recent_heartbeat: string | null
				name: string
				repo_url: string | null
				total_heartbeats: number
				total_seconds: number
			}[]
		}

		return {
			ok: true,
			data: body.projects
		} as { ok: true, data: typeof body.projects }
	})
}
