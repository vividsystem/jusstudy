ALTER TABLE "shop_orders" RENAME COLUMN "price" TO "totalPrice";--> statement-breakpoint
ALTER TABLE "shop_item_regional_availabilities" ALTER COLUMN "price" SET DATA TYPE real;--> statement-breakpoint
ALTER TABLE "shop_item_variant_regional_availabilities" ALTER COLUMN "price" SET DATA TYPE real;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "regionId" uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD COLUMN "unitPrice" real NOT NULL;--> statement-breakpoint
ALTER TABLE "shop_orders" ADD CONSTRAINT "shop_orders_regionId_shop_regions_id_fk" FOREIGN KEY ("regionId") REFERENCES "public"."shop_regions"("id") ON DELETE no action ON UPDATE no action;