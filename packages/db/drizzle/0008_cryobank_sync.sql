CREATE TABLE "sync_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform_id" uuid NOT NULL,
	"status" text DEFAULT 'running' NOT NULL,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"stats" jsonb,
	"error" text,
	"created_by" uuid,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "records" ADD COLUMN "first_seen_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "records" ADD COLUMN "listing" jsonb;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD CONSTRAINT "sync_runs_platform_id_platforms_id_fk" FOREIGN KEY ("platform_id") REFERENCES "public"."platforms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sync_runs" ADD CONSTRAINT "sync_runs_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sync_runs_platform_started_idx" ON "sync_runs" USING btree ("platform_id","started_at");--> statement-breakpoint
UPDATE "records" r SET "first_seen_at" = least(r."captured_at", coalesce((
  SELECT min(jr."finished_at") FROM "job_runs" jr JOIN "jobs" j ON j."id" = jr."job_id"
  WHERE j."platform_id" = r."platform_id" AND j."external_id" = r."external_id" AND jr."status" = 'done' AND NOT j."dry_run"
), r."captured_at"));
