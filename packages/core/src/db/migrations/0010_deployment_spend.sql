CREATE TABLE "deployment_spend_daily" (
	"day" date PRIMARY KEY NOT NULL,
	"provider_cost_micros" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "credit_reservations" ADD COLUMN "provider_estimate_micros" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "provider_cost_micros" bigint;--> statement-breakpoint
CREATE INDEX "credit_reservations_status_expiry_idx" ON "credit_reservations" USING btree ("status","expires_at");