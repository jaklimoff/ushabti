CREATE TABLE "activity_concerns" (
	"activity_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	CONSTRAINT "activity_concerns_activity_id_user_id_pk" PRIMARY KEY("activity_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "task_followers" (
	"task_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "task_followers_task_id_user_id_pk" PRIMARY KEY("task_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "activity_concerns" ADD CONSTRAINT "activity_concerns_activity_id_activity_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."activity"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "activity_concerns" ADD CONSTRAINT "activity_concerns_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followers" ADD CONSTRAINT "task_followers_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "task_followers" ADD CONSTRAINT "task_followers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_concerns_user_idx" ON "activity_concerns" USING btree ("user_id","activity_id");--> statement-breakpoint
CREATE INDEX "task_followers_user_idx" ON "task_followers" USING btree ("user_id");--> statement-breakpoint
-- Who already follows: the authors of a comment first, at their first comment,
-- then the holders of a person value. Members who are people only. No pointers.
INSERT INTO "task_followers" ("task_id", "user_id", "reason", "created_at")
SELECT c."task_id", c."author_id", 'commented', min(c."created_at")
FROM "comments" c
JOIN "tasks" t ON t."id" = c."task_id"
JOIN "users" u ON u."id" = c."author_id" AND u."kind" = 'human'
JOIN "project_members" m ON m."project_id" = t."project_id" AND m."user_id" = c."author_id"
GROUP BY c."task_id", c."author_id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
INSERT INTO "task_followers" ("task_id", "user_id", "reason")
SELECT DISTINCT v."task_id", u."id", 'set'
FROM "task_values" v
JOIN "properties" p ON p."id" = v."property_id" AND p."type" = 'person'
JOIN "tasks" t ON t."id" = v."task_id"
JOIN "users" u ON jsonb_typeof(v."value") = 'string' AND u."id"::text = v."value" #>> '{}' AND u."kind" = 'human'
JOIN "project_members" m ON m."project_id" = t."project_id" AND m."user_id" = u."id"
ON CONFLICT DO NOTHING;
