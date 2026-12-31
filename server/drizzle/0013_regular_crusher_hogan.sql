CREATE TABLE "review_t1_decisions" (
	"shipId" uuid NOT NULL,
	"revision" integer NOT NULL,
	"reviewerId" text NOT NULL,
	"content" jsonb NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "review_t1_decisions_shipId_revision_pk" PRIMARY KEY("shipId","revision")
);
--> statement-breakpoint
ALTER TABLE "review_hours" ADD COLUMN "reviewerDeductionSeconds" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "review_t2_decisions" ADD COLUMN "returnedToQueue" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "review_t1_decisions" ADD CONSTRAINT "review_t1_decisions_reviewerId_users_id_fk" FOREIGN KEY ("reviewerId") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "review_t1_decisions" ADD CONSTRAINT "review_t1_decisions_shipId_revision_review_hours_shipId_revision_fk" FOREIGN KEY ("shipId","revision") REFERENCES "public"."review_hours"("shipId","revision") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE FUNCTION require_ship_t2_before_voting() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.state::text = 'voting' AND NEW."requiresT2" AND NOT EXISTS (
		SELECT 1 FROM review_t2_decisions AS admin
		JOIN review_t1_decisions AS reviewer USING ("shipId", revision)
		WHERE admin."shipId" = NEW.id
		AND admin.revision = NEW."reviewRevision"
		AND admin.decision = 'approve'
		AND reviewer.content->>'decision' = 'approve'
	) THEN
		RAISE EXCEPTION 'Admin approval of the reviewer decision is required before voting' USING ERRCODE = '23514';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER require_ship_t2_before_voting
BEFORE INSERT OR UPDATE OF state, "reviewRevision", "requiresT2" ON project_ships
FOR EACH ROW EXECUTE FUNCTION require_ship_t2_before_voting();
