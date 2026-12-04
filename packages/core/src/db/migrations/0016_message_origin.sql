ALTER TABLE "messages" ADD COLUMN "execution_id" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "model_id" text;--> statement-breakpoint
ALTER TABLE "votes" ADD COLUMN "reason" text;