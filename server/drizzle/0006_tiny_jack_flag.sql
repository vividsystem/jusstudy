ALTER TABLE "joe_fraud_reviews" RENAME TO "external_fraud_reviews";--> statement-breakpoint
ALTER TABLE "external_fraud_reviews" RENAME COLUMN "joeProjectId" TO "externalProjectId";--> statement-breakpoint
ALTER TABLE "external_fraud_reviews" DROP CONSTRAINT "joe_fraud_reviews_shipId_project_ships_id_fk";
--> statement-breakpoint
ALTER TABLE "time_entries" ALTER COLUMN "createdBy" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "external_fraud_reviews" ADD COLUMN "lastClearedAt" timestamp;--> statement-breakpoint
ALTER TABLE "time_corrections" ADD COLUMN "externalFraudCorrection" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "time_corrections" ADD COLUMN "shipId" uuid;--> statement-breakpoint
ALTER TABLE "external_fraud_reviews" ADD CONSTRAINT "external_fraud_reviews_shipId_project_ships_id_fk" FOREIGN KEY ("shipId") REFERENCES "public"."project_ships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "time_corrections" ADD CONSTRAINT "time_corrections_shipId_project_ships_id_fk" FOREIGN KEY ("shipId") REFERENCES "public"."project_ships"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_locked_project_lock_per_project" ON "project_locks" USING btree ("projectId") WHERE "project_locks"."unlockedAt" is null;