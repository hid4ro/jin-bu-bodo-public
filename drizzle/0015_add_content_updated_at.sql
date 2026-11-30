ALTER TABLE `items` ADD COLUMN `content_updated_at` integer;
--> statement-breakpoint
ALTER TABLE `subtasks` ADD COLUMN `content_updated_at` integer;
--> statement-breakpoint
UPDATE `items` SET `content_updated_at` = `created_at` WHERE `updated_at` <= `created_at`;
--> statement-breakpoint
UPDATE `subtasks` SET `content_updated_at` = `created_at` WHERE `updated_at` <= `created_at`;
