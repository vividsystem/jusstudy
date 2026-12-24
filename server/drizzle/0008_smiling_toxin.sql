ALTER TABLE "devlog_attachments" DROP CONSTRAINT devlog_attachments_pkey;--> statement-breakpoint
ALTER TABLE "devlog_attachments" ALTER COLUMN "cdnURL" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "devlog_attachments" ADD COLUMN "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL;
