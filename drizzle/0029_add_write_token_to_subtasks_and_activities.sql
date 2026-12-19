ALTER TABLE `subtasks` ADD COLUMN `write_token` text;
--> statement-breakpoint
ALTER TABLE `people_activities` ADD COLUMN `write_token` text;
--> statement-breakpoint
CREATE TRIGGER `subtasks_write_token_bump` AFTER UPDATE ON `subtasks` WHEN NEW.`write_token` IS OLD.`write_token` BEGIN UPDATE `subtasks` SET `write_token` = substr(lower(hex(randomblob(4))), 1, 8) || '-' || substr(lower(hex(randomblob(2))), 1, 4) || '-4' || substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr(lower(hex(randomblob(6))), 1, 12) WHERE `id` = NEW.`id`; END;
--> statement-breakpoint
CREATE TRIGGER `people_activities_write_token_bump` AFTER UPDATE ON `people_activities` WHEN NEW.`write_token` IS OLD.`write_token` BEGIN UPDATE `people_activities` SET `write_token` = substr(lower(hex(randomblob(4))), 1, 8) || '-' || substr(lower(hex(randomblob(2))), 1, 4) || '-4' || substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr(lower(hex(randomblob(6))), 1, 12) WHERE `id` = NEW.`id`; END;
