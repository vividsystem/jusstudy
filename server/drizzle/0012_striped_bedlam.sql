CREATE TYPE "public"."review_decision" AS ENUM('approve', 'request-changes', 'reject');--> statement-breakpoint
CREATE TYPE "public"."review_stage" AS ENUM('t1', 't2');--> statement-breakpoint
ALTER TYPE "public"."ship_status" ADD VALUE 'pre-t2' BEFORE 'finished';--> statement-breakpoint
ALTER TYPE "public"."ship_status" ADD VALUE 'changes-requested';--> statement-breakpoint
CREATE TABLE "review_drafts" (
	"shipId" uuid NOT NULL,
	"stage" "review_stage" NOT NULL,
	"reviewerId" text NOT NULL,
	"revision" integer NOT NULL,
	"content" jsonb NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "review_drafts_shipId_stage_reviewerId_pk" PRIMARY KEY("shipId","stage","reviewerId")
);
--> statement-breakpoint
CREATE TABLE "review_fix_verifications" (
	"fixId" uuid NOT NULL,
	"attemptId" uuid NOT NULL,
	"verifiedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "review_fix_verifications_fixId_attemptId_pk" PRIMARY KEY("fixId","attemptId")
);
--> statement-breakpoint
CREATE TABLE "review_fixes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reviewShipId" uuid NOT NULL,
	"position" integer NOT NULL,
	"description" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "review_hours" (
	"shipId" uuid NOT NULL,
	"revision" integer NOT NULL,
	"windowStart" timestamp NOT NULL,
	"windowEnd" timestamp NOT NULL,
	"claimedSeconds" integer NOT NULL,
	"aiSeconds" integer,
	"aiDeductionSeconds" integer,
	"fraudDeductionSeconds" integer DEFAULT 0 NOT NULL,
	"otherDeductionSeconds" integer DEFAULT 0 NOT NULL,
	"overlapSeconds" integer DEFAULT 0 NOT NULL,
	"finalSeconds" integer,
	"justification" text NOT NULL,
	"evidence" jsonb NOT NULL,
	CONSTRAINT "review_hours_shipId_revision_pk" PRIMARY KEY("shipId","revision")
);
--> statement-breakpoint
CREATE TABLE "review_t2_decisions" (
	"shipId" uuid NOT NULL,
	"revision" integer NOT NULL,
	"adminId" text NOT NULL,
	"decision" "review_decision" NOT NULL,
	"reason" text NOT NULL,
	"payoutOrdinal" real,
	"payout" integer,
	"confirmedMissingAi" boolean DEFAULT false NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "review_t2_decisions_shipId_revision_pk" PRIMARY KEY("shipId","revision")
);
--> statement-breakpoint
DROP INDEX "one_active_ship_per_project";--> statement-breakpoint
ALTER TABLE "project_reviews" ADD COLUMN "decision" "review_decision";--> statement-breakpoint
ALTER TABLE "project_ships" ADD COLUMN "previousAttemptId" uuid;--> statement-breakpoint
ALTER TABLE "project_ships" ADD COLUMN "reviewRevision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_ships" ADD COLUMN "requiresT2" boolean DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE "project_ships" SET "requiresT2" = false WHERE "state" IN ('pre-payout', 'finished');--> statement-breakpoint
ALTER TABLE "review_drafts" ADD CONSTRAINT "review_drafts_shipId_project_ships_id_fk" FOREIGN KEY ("shipId") REFERENCES "public"."project_ships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_drafts" ADD CONSTRAINT "review_drafts_reviewerId_users_id_fk" FOREIGN KEY ("reviewerId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_fix_verifications" ADD CONSTRAINT "review_fix_verifications_fixId_review_fixes_id_fk" FOREIGN KEY ("fixId") REFERENCES "public"."review_fixes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_fix_verifications" ADD CONSTRAINT "review_fix_verifications_attemptId_project_reviews_shipId_fk" FOREIGN KEY ("attemptId") REFERENCES "public"."project_reviews"("shipId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_fixes" ADD CONSTRAINT "review_fixes_reviewShipId_project_reviews_shipId_fk" FOREIGN KEY ("reviewShipId") REFERENCES "public"."project_reviews"("shipId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_hours" ADD CONSTRAINT "review_hours_shipId_project_ships_id_fk" FOREIGN KEY ("shipId") REFERENCES "public"."project_ships"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_t2_decisions" ADD CONSTRAINT "review_t2_decisions_adminId_users_id_fk" FOREIGN KEY ("adminId") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_t2_decisions" ADD CONSTRAINT "review_t2_decisions_shipId_revision_review_hours_shipId_revision_fk" FOREIGN KEY ("shipId","revision") REFERENCES "public"."review_hours"("shipId","revision") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_ships" ADD CONSTRAINT "project_ships_id_project_id_unique" UNIQUE("id","projectId");--> statement-breakpoint
ALTER TABLE "project_ships" ADD CONSTRAINT "project_ships_previousAttemptId_projectId_project_ships_id_projectId_fk" FOREIGN KEY ("previousAttemptId","projectId") REFERENCES "public"."project_ships"("id","projectId") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_ship_per_project" ON "project_ships" USING btree ("projectId") WHERE "project_ships"."state" < 'finished' AND "project_ships"."state" <> 'failed';--> statement-breakpoint
ALTER TABLE "project_ships" ADD CONSTRAINT "project_ships_previous_attempt_unique" UNIQUE("previousAttemptId");--> statement-breakpoint
ALTER TABLE "project_ships" ADD CONSTRAINT "project_ships_no_self_reference" CHECK ("project_ships"."previousAttemptId" <> "project_ships"."id");
--> statement-breakpoint
CREATE FUNCTION require_ship_admin_signoff() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.state::text IN ('pre-payout', 'finished') AND NEW."requiresT2" AND NOT EXISTS (
		SELECT 1 FROM review_t2_decisions AS decision
		JOIN review_hours AS hours USING ("shipId", revision)
		WHERE decision."shipId" = NEW.id
		AND decision.revision = NEW."reviewRevision"
		AND decision.decision = 'approve'
		AND hours."finalSeconds" IS NOT NULL
	) THEN
		RAISE EXCEPTION 'A current admin decision is required for payout' USING ERRCODE = '23514';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER require_ship_admin_signoff
BEFORE INSERT OR UPDATE OF state, "reviewRevision", "requiresT2" ON project_ships
FOR EACH ROW EXECUTE FUNCTION require_ship_admin_signoff();
