ALTER TABLE "usage_records" ADD COLUMN "cache_read_tokens" integer;--> statement-breakpoint
ALTER TABLE "usage_records" ADD COLUMN "cache_write_tokens" integer;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "cache_read_tokens" integer;--> statement-breakpoint
ALTER TABLE "executions" ADD COLUMN "cache_write_tokens" integer;