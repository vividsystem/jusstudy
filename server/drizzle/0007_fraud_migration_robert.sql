ALTER TABLE "joe_fraud_reviews" RENAME TO "external_fraud_reviews";--> statement-breakpoint
ALTER TABLE "external_fraud_reviews" RENAME COLUMN "joeProjectId" TO "externalProjectId";--> statement-breakpoint
ALTER TABLE "external_fraud_reviews" DROP CONSTRAINT "joe_fraud_reviews_shipId_project_ships_id_fk";
--> statement-breakpoint
ALTER TABLE "external_fraud_reviews" ADD COLUMN "lastClearedAt" timestamp;--> statement-breakpoint
ALTER TABLE "external_fraud_reviews" ADD CONSTRAINT "external_fraud_reviews_shipId_project_ships_id_fk" FOREIGN KEY ("shipId") REFERENCES "public"."project_ships"("id") ON DELETE cascade ON UPDATE no action;
