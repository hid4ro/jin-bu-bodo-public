ALTER TABLE `items` ADD COLUMN `waiting_request_id` text;
--> statement-breakpoint
CREATE TABLE `waiting_operations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`operation_id` text NOT NULL,
	`item_id` integer NOT NULL,
	`request_id` text NOT NULL,
	`kind` text NOT NULL,
	`comment` text,
	`completed_subtask_ids` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `waiting_operations_operation_id_unique` ON `waiting_operations` (`operation_id`);
--> statement-breakpoint
UPDATE `items` SET `waiting_request_id` = substr(lower(hex(randomblob(4))), 1, 8) || '-' || substr(lower(hex(randomblob(2))), 1, 4) || '-4' || substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2, 3) || '-' || substr(lower(hex(randomblob(6))), 1, 12) WHERE `status` = '対応待ち' AND `waiting_request_id` IS NULL;
