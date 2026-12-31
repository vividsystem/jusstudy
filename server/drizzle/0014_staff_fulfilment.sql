CREATE TYPE "public"."fulfilment_status" AS ENUM('new', 'claimed', 'purchased', 'fulfilled', 'blocked', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."staff_permission" AS ENUM('review_t1', 'review_t2', 'review_lead', 'shop_manager', 'fulfiller', 'supa_admin');--> statement-breakpoint
CREATE TABLE "book_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"userId" text NOT NULL,
	"actorId" text NOT NULL,
	"kind" text NOT NULL,
	"orderId" uuid,
	"delta" double precision NOT NULL,
	"before" double precision NOT NULL,
	"after" double precision NOT NULL,
	"reason" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fulfilment_activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"orderId" uuid NOT NULL,
	"actorId" text NOT NULL,
	"action" text NOT NULL,
	"note" text,
	"amountUsdCents" integer,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fulfilment_invites" (
	"userId" text PRIMARY KEY NOT NULL,
	"codeDigest" text NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fulfilment_passkeys" (
	"userId" text PRIMARY KEY NOT NULL,
	"credentialId" text NOT NULL,
	"publicKey" text NOT NULL,
	"counter" bigint NOT NULL,
	CONSTRAINT "fulfilment_passkeys_credentialId_unique" UNIQUE("credentialId")
);
--> statement-breakpoint
CREATE TABLE "fulfilment_sessions" (
	"sessionId" text PRIMARY KEY NOT NULL,
	"challenge" text,
	"challengeKind" text,
	"challengeExpiresAt" timestamp with time zone,
	"unlockedUntil" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "staff_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actorId" text NOT NULL,
	"action" text NOT NULL,
	"targetId" text NOT NULL,
	"details" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "staff_grants" (
	"userId" text NOT NULL,
	"permission" "staff_permission" NOT NULL,
	"grantedBy" text,
	"grantedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_grants_userId_permission_pk" PRIMARY KEY("userId","permission")
);
--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "trackingNumber" text;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "carrier" text;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "fulfilmentStatus" "fulfilment_status" DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "assigneeId" text;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "budgetUsdCents" integer;--> statement-breakpoint
UPDATE "shop_orders" SET
	"budgetUsdCents" = floor("totalPrice"::double precision * 500 + 0.5)::integer,
	"fulfilmentStatus" = CASE WHEN "fulfilledAt" IS NOT NULL THEN 'fulfilled'::fulfilment_status ELSE 'new'::fulfilment_status END;--> statement-breakpoint
ALTER TABLE "shop_orders" ALTER COLUMN "budgetUsdCents" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "approvedUsdCents" integer;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "requestedUsdCents" integer;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "actualUsdCents" integer;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "actualLocalMinor" integer;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "vendor" text;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "purchaseReference" text;--> statement-breakpoint
ALTER TABLE "book_ledger" ADD CONSTRAINT "book_ledger_orderId_shop_orders_id_fk" FOREIGN KEY ("orderId") REFERENCES "public"."shop_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfilment_activity" ADD CONSTRAINT "fulfilment_activity_orderId_shop_orders_id_fk" FOREIGN KEY ("orderId") REFERENCES "public"."shop_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfilment_invites" ADD CONSTRAINT "fulfilment_invites_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfilment_passkeys" ADD CONSTRAINT "fulfilment_passkeys_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fulfilment_sessions" ADD CONSTRAINT "fulfilment_sessions_sessionId_sessions_id_fk" FOREIGN KEY ("sessionId") REFERENCES "public"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "staff_grants" ADD CONSTRAINT "staff_grants_userId_users_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "book_ledger_user_idx" ON "book_ledger" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE INDEX "fulfilment_activity_order_idx" ON "fulfilment_activity" USING btree ("orderId","createdAt");--> statement-breakpoint
CREATE INDEX "staff_audit_target_idx" ON "staff_audit" USING btree ("targetId","createdAt");--> statement-breakpoint
INSERT INTO "staff_grants" ("userId", "permission")
SELECT "id", CASE WHEN "type" = 'admin' THEN 'supa_admin'::staff_permission ELSE 'review_t1'::staff_permission END
FROM "users"
WHERE NOT "banned" AND "type" IN ('admin', 'reviewer', 'fraud')
ON CONFLICT DO NOTHING;
