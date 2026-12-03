CREATE INDEX "activity_task_time_idx" ON "activity" USING btree ("task_id","created_at" desc,"id" desc);--> statement-breakpoint
DROP INDEX "activity_task_idx";--> statement-breakpoint
CREATE INDEX "agent_runs_agent_idx" ON "agent_runs" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "tasks_project_archived_idx" ON "tasks" USING btree ("project_id","position" collate "C","number") WHERE "tasks"."archived_at" is not null and "tasks"."deleted_at" is null;