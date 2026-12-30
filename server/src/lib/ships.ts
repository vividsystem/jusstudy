import type { ProjectShipStatus } from "@server/services/db/schema";

export function bumpStatus(shipState: ProjectShipStatus): ProjectShipStatus {
	switch (shipState) {
		case "pre-initial":
			return "pre-t2"

		case "voting":
			return "pre-fraud"
		case "pre-fraud":
			return "pre-t2"
		case "pre-payout":
			return "finished"
		default:
			throw new Error("ship status is final and cannot be bumped (finished and failed)")
	}
}
