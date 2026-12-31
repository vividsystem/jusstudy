import db from "@server/services/db"
import { issueFulfilmentCode } from "@server/lib/fulfilment-enrolment"

const [userId, flag, extra] = process.argv.slice(2)
if (!userId || extra || flag && flag !== "--reset") {
	console.error("Usage: bun run scripts/issue-fulfilment-code.ts <user-id> [--reset]")
	process.exit(1)
}

try {
	const { code, expiresAt } = await db.transaction(tx => issueFulfilmentCode(tx, userId, "database-operator", flag === "--reset"))
	console.log(`One-time enrolment code (expires ${expiresAt.toISOString()}): ${code}`)
	process.exit(0)
} catch (error) {
	console.error(error instanceof Error ? error.message : "Could not issue enrolment code.")
	process.exit(1)
}
