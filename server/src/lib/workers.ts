import db from "@server/services/db";
import { externalFraudReviews, projectShips } from "@server/services/db/schema";
import { and, eq, isNull } from "drizzle-orm";
import { requestFraudReview } from "@server/services/fraud";
import { logger } from "@server/logger";
import { getCurrentShipTime } from "@server/services/db/helpers/time";

async function retryFailedFraudRequest() {
	try {
		const failedRequests = await db
			.select({ shipId: projectShips.id, projectId: projectShips.projectId, shippedAt: projectShips.createdAt })
			.from(projectShips)
			.leftJoin(externalFraudReviews, eq(externalFraudReviews.shipId, projectShips.id))
			.where(and(
				isNull(externalFraudReviews.createdAt),
				eq(projectShips.state, "pre-fraud")
			))

		for (const r of failedRequests) {
			const timeRes = await getCurrentShipTime(r.projectId, db)
			if (!timeRes.ok) {
				logger.error({ err: timeRes.error, r }, "Failed to get current ship time for retried fraud request")
			} else {
				await requestFraudReview(r.shipId, r.projectId, timeRes.data.startDate, r.shippedAt, db)
			}
		}
	} catch (err) {
		logger.error({ err: err }, "Retry of failed request failed")
	} finally {
		setTimeout(retryFailedFraudRequest, 5000);
	}
}


export async function startBackgroundWorkers() {
	retryFailedFraudRequest()
}
