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
ALTER TABLE "time_ship_snapshots" DROP CONSTRAINT "time_ship_snapshots_pkey";--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ALTER COLUMN "timeEntryId" DROP NOT NULL;--> statement-breakpoint
-- remove rows that would violate the new key
DELETE FROM "time_ship_snapshots" WHERE "shipId" IS NULL;--> statement-breakpoint
DELETE FROM "time_ship_snapshots" a USING "time_ship_snapshots" b
  WHERE a."shipId" = b."shipId" AND a.ctid < b.ctid;--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ALTER COLUMN "shipId" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "time_ship_snapshots" ADD PRIMARY KEY ("shipId");--> statement-breakpoint
-- keep only the newest active ship per project (adjust the ORDER BY column to what you have)
DELETE FROM "project_ships" a USING "project_ships" b
  WHERE a."projectId" = b."projectId"
    AND a."state" NOT IN ('finished', 'failed')
    AND b."state" NOT IN ('finished', 'failed')
    AND a.ctid < b.ctid;--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_ship_per_project" ON "project_ships" USING btree ("projectId") WHERE "project_ships"."state" NOT IN ('finished', 'failed');
