ALTER TABLE "time_ship_snapshots" DROP CONSTRAINT "time_ship_snapshots_pkey";--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ADD PRIMARY KEY ("shipId");--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ALTER COLUMN "timeEntryId" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ALTER COLUMN "shipId" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_ship_per_project" ON "project_ships" USING btree ("projectId") WHERE "project_ships"."state" NOT IN ('finished', 'failed');