CREATE TABLE "maintenance_runs" (
	"name" text PRIMARY KEY NOT NULL,
	"last_run_at" timestamp NOT NULL,
	"ok" boolean NOT NULL,
	"last_ok_at" timestamp,
	"summary" jsonb
);
