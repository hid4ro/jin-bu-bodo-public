CREATE TABLE `queue_reorder_proposals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`item_id` integer NOT NULL,
	`item_category` text NOT NULL,
	`proposed_index` integer NOT NULL,
	`before_item_id` integer,
	`after_item_id` integer,
	`basis_category` text NOT NULL,
	`basis_direction` text NOT NULL,
	`basis_total_count` integer NOT NULL,
	`basis_reverse_count` integer NOT NULL,
	`reference_event_ids` text DEFAULT '[]' NOT NULL,
	`premise_queue` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`applied_index` integer,
	`applied_rank` integer,
	`save_result` text,
	`created_at` integer NOT NULL,
	`responded_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `queue_reorder_proposals_pending_item_unique` ON `queue_reorder_proposals` (`item_id`) WHERE "queue_reorder_proposals"."status" = 'pending';
