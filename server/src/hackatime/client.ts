import HackatimeOAuthClient from "."
import { ENV } from "@server/lib/config"

const hackatime = new HackatimeOAuthClient()

type ClientRes<T> = Promise<{
	ok: true,
	data: T
} | {
	ok: false,
	error: string
	res?: Response
}>
export async function singleProjectTime(accessToken: string, links: string[]): ClientRes<{ time: number, names: string[] }> {
	const res = await hackatime.projects(accessToken, { startDate: ENV.START_DATE, projects: links.join(",") })
	if (!res.ok) {
		return { ok: false, error: res.error, res: res.res }
	}

	if (res.data.projects.length != links.length) {
		return { ok: false, error: "Could not find hackatime projects" }
	}

	return {
		ok: true, data: {
			time: res.data.projects.reduce((acc, p) => acc + p.total_seconds, 0),
			names: res.data.projects.map(p => p.name)
		}
	}

}
export default hackatime;
