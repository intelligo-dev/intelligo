ALTER TABLE "credit_reservations" ADD COLUMN "provider_estimate_micros" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "provider_cost_micros" bigint;