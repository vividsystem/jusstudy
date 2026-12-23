ALTER TABLE "time_hackatime_links" DROP CONSTRAINT "time_hackatime_links_projectId_userId_projects_id_id_fk";
--> statement-breakpoint
ALTER TABLE "time_hackatime_links" ADD CONSTRAINT "time_hackatime_links_projectId_userId_projects_id_creatorId_fk" FOREIGN KEY ("projectId","userId") REFERENCES "public"."projects"("id","creatorId") ON DELETE no action ON UPDATE cascade;