CREATE TABLE "spend_daily" (
	"day" date PRIMARY KEY NOT NULL,
	"spent_micros" bigint DEFAULT 0 NOT NULL,
	"held_micros" bigint DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "spend_holds" (
	"request_id" text PRIMARY KEY NOT NULL,
	"day" date NOT NULL,
	"model" text NOT NULL,
	"held_micros" bigint NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
