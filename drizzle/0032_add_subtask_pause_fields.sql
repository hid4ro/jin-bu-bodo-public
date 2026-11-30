ALTER TABLE `subtasks` ADD COLUMN `paused_at` text;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `active_since` text;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `worked_seconds` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE `subtasks` SET `active_since` = `start_at` WHERE `start_at` IS NOT NULL AND `done` = 0 AND `active_since` IS NULL;
