import db from "@server/services/db";
import { externalFraudReviews, projectShips } from "@server/services/db/schema";
import { eq, isNull } from "drizzle-orm";
import { requestFraudReview } from "@server/services/fraud";
import { logger } from "@server/logger";
import { getCurrentShipTime } from "@server/services/db/helpers/time";

async function retryFailedFraudRequest() {
	try {
		const failedRequests = await db
			.select({ shipId: projectShips.id, projectId: projectShips.projectId, shippedAt: projectShips.createdAt })
			.from(projectShips)
			.leftJoin(externalFraudReviews, eq(externalFraudReviews.shipId, projectShips.id))
			.where(isNull(externalFraudReviews.createdAt))

		for (const r of failedRequests) {
			const timeRes = await getCurrentShipTime(r.projectId, db)
			if (!timeRes.ok) {
				throw timeRes.error
			}
			await requestFraudReview(r.shipId, r.projectId, timeRes.data.startDate, r.shippedAt, db)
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
