ALTER TABLE `subtasks` ADD COLUMN `route` text;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `attempts` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `first_pass` integer;
