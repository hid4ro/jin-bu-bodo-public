ALTER TABLE `items` ADD COLUMN `people` text;
--> statement-breakpoint
UPDATE `items` SET `status` = '完了' WHERE `status` = '終了';
