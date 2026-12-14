import db from "@server/services/db";
import { externalFraudReviews, projectShips } from "@server/services/db/schema";
import { eq, isNull } from "drizzle-orm";
import { requestFraudReview } from "@server/services/fraud";
import { logger } from "@server/logger";

async function retryFailedFraudRequest() {
	try {
		const failedRequests = await db
			.select({ shipId: projectShips.id, projectId: projectShips.projectId })
			.from(projectShips)
			.leftJoin(externalFraudReviews, eq(externalFraudReviews.shipId, projectShips.id))
			.where(isNull(externalFraudReviews.createdAt))

		for (const r of failedRequests) {
			await requestFraudReview(r.shipId, r.projectId, db)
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
