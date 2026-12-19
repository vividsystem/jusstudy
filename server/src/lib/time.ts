import db from "@server/services/db"
import { timeHackatimeLinks } from "@server/services/db/schema"
import { eq } from "drizzle-orm"
import { HTTPException } from "hono/http-exception"
import type { HelperCfg } from "."
import { getHackatimeAccessToken } from "./auth"
import { singleProjectTime } from "@server/services/hackatime/client"

export async function getProjectHackatimeTime(projectId: string, headers: Headers, cfg: HelperCfg) {
	const htLinks = await db
		.select({ name: timeHackatimeLinks.hackatimeProjectName })
		.from(timeHackatimeLinks)
		.where(eq(timeHackatimeLinks.projectId, projectId))

	if (htLinks.length === 0) {
		return null
	}

	const token = await getHackatimeAccessToken(headers)
	if (!token) {
		throw new HTTPException(400, { message: "Hackatime account needs to be linked!" })
	}

	const stats = await singleProjectTime(token.accessToken, htLinks.map((l) => l.name))
	if (!stats.ok) {
		cfg.logger.error({ projectId, res_status: stats.res?.status, res_type: stats.res?.headers.get("Content-Type"), res_url: stats.res?.url }, stats.error)
		throw new HTTPException(500, { message: "Hackatime fetching went wrong" })
	}

	return stats.data
}
