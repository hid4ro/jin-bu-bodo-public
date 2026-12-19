CREATE TABLE `item_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_id` integer NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`size_bytes` integer,
	`expires_at` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
