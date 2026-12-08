/* 
    Unfortunately in current drizzle-kit version we can't automatically get name for primary key.
    We are working on making it available!

    Meanwhile you can:
        1. Check pk name in your database, by running
            SELECT constraint_name FROM information_schema.table_constraints
            WHERE table_schema = 'public'
                AND table_name = 'time_ship_snapshots'
                AND constraint_type = 'PRIMARY KEY';
        2. Uncomment code below and paste pk name manually
        
    Hope to release this update as soon as possible
*/

-- ALTER TABLE "time_ship_snapshots" DROP CONSTRAINT "<constraint_name>";--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ADD PRIMARY KEY ("shipId");--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ALTER COLUMN "timeEntryId" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ALTER COLUMN "shipId" SET NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_ship_per_project" ON "project_ships" USING btree ("projectId") WHERE "project_ships"."state" NOT IN ('finished', 'failed');