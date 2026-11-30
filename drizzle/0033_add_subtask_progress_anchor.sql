ALTER TABLE `subtasks` ADD COLUMN `progress_anchor_at` text;
--> statement-breakpoint
UPDATE `subtasks` SET `progress_anchor_at` = replace(datetime(`updated_at` / 1000, 'unixepoch', '+9 hours'), ' ', 'T') WHERE `start_at` IS NOT NULL AND `done` = 0 AND `progress_pct` IS NOT NULL AND `progress_anchor_at` IS NULL;
