CREATE TYPE "public"."devlog_types" AS ENUM('hardware', 'software');--> statement-breakpoint
ALTER TABLE "time_entries" ALTER COLUMN "type" SET DATA TYPE text;--> statement-breakpoint
DROP TYPE "public"."entry_types";--> statement-breakpoint
CREATE TYPE "public"."entry_types" AS ENUM('software-devlog', 'hardware-devlog', 'manual', 'htlink');--> statement-breakpoint
ALTER TABLE "time_entries" ALTER COLUMN "type" SET DATA TYPE "public"."entry_types" USING "type"::"public"."entry_types";--> statement-breakpoint
ALTER TABLE "project_devlogs" ADD COLUMN "type" "devlog_types" DEFAULT 'software' NOT NULL;