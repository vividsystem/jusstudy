ALTER TABLE "time_hackatime_links" ADD COLUMN "userId" text;
--> statement-breakpoint
UPDATE "time_hackatime_links" AS htl
SET "userId" = p."creatorId"
FROM "projects" AS p
WHERE p."id" = htl."projectId";
--> statement-breakpoint
ALTER TABLE "time_hackatime_links" ALTER COLUMN "userId" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_id_creatorId_uq" UNIQUE ("id", "creatorId");
--> statement-breakpoint
ALTER TABLE "time_hackatime_links" DROP CONSTRAINT "time_hackatime_links_projectId_projects_id_fk";
--> statement-breakpoint
ALTER TABLE "time_hackatime_links" ADD CONSTRAINT "time_hackatime_links_projectId_userId_projects_id_creatorId_fk"
FOREIGN KEY ("projectId", "userId") REFERENCES "public"."projects" ("id", "creatorId") ON DELETE NO ACTION ON UPDATE CASCADE;
--> statement-breakpoint
ALTER TABLE "time_hackatime_links" ADD CONSTRAINT "hackatime_project_name_user_id_uq" UNIQUE ("hackatimeProjectName", "userId");
