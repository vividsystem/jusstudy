ALTER TABLE "time_hackatime_links" DROP CONSTRAINT "time_hackatime_links_projectId_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "time_hackatime_links" ADD COLUMN "userId" text;--> statement-breakpoint

UPDATE "time_hackatime_links" htl
SET "user_id" = p."creator_id"
FROM "projects" p
WHERE p."id" = htl."project_id";
--> statement-breakpoint

ALTER TABLE "time_hackatime_links" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint

ALTER TABLE "time_hackatime_links" ADD CONSTRAINT "time_hackatime_links_projectId_userId_projects_id_id_fk" FOREIGN KEY ("projectId","userId") REFERENCES "public"."projects"("id","id") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "time_hackatime_links" ADD CONSTRAINT "hackatime_project_name_user_id_uq" UNIQUE("hackatimeProjectName","userId");
