-- NOTE: This migration does not work if "shop_orders" already contains orders:
-- "regionId" is added as NOT NULL without a default or backfill.
ALTER TABLE "shop_orders" RENAME COLUMN "price" TO "totalPrice";--> statement-breakpoint
ALTER TABLE "shop_item_regional_availabilities" ALTER COLUMN "price" SET DATA TYPE real;--> statement-breakpoint
ALTER TABLE "shop_item_variant_regional_availabilities" ALTER COLUMN "price" SET DATA TYPE real;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "regionId" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "unitPrice" real;--> statement-breakpoint
UPDATE "shop_orders" SET "unitPrice" = "totalPrice"::real / "quantity";--> statement-breakpoint
ALTER TABLE "shop_orders" ALTER COLUMN "unitPrice" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_regionId_shop_regions_id_fk" FOREIGN KEY ("regionId") REFERENCES "public"."shop_regions"("id") ON DELETE no action ON UPDATE no action;
