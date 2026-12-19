ALTER TABLE `items` ADD COLUMN `est_start_at` text;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `est_end_at` text;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `est_start_at` text;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `est_end_at` text;
