ALTER TABLE `subtasks` ADD COLUMN `failure_cause` text;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `recovery_method` text;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `failure_outcome` text;
