UPDATE "users" SET "banned" = false WHERE "banned" IS NULL;
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "banned" SET NOT NULL;
