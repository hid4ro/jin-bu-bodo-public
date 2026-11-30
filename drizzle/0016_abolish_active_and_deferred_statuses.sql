CREATE TABLE `items_new` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `category` text NOT NULL,
  `title` text NOT NULL,
  `status` text,
  `priority` text,
  `rank` integer,
  `status_note` text,
  `deliverable_label` text,
  `deliverable_url` text,
  `next_step` text,
  `people` text,
  `deadline` text,
  `start_at` text,
  `end_at` text,
  `est_start_at` text,
  `est_end_at` text,
  `sort_order` integer DEFAULT 0 NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  `content_updated_at` integer
);
--> statement-breakpoint
INSERT INTO `items_new` (`id`, `category`, `title`, `status`, `priority`, `rank`, `status_note`, `deliverable_label`, `deliverable_url`, `next_step`, `people`, `deadline`, `start_at`, `end_at`, `est_start_at`, `est_end_at`, `sort_order`, `created_at`, `updated_at`, `content_updated_at`)
SELECT `id`, `category`, `title`, CASE WHEN `status` IN ('進行中', '後回し') THEN NULL ELSE `status` END, `priority`, `rank`, `status_note`, `deliverable_label`, `deliverable_url`, `next_step`, `people`, `deadline`, `start_at`, `end_at`, `est_start_at`, `est_end_at`, `sort_order`, `created_at`, `updated_at`, `content_updated_at` FROM `items`;
--> statement-breakpoint
DROP TABLE `items`;
--> statement-breakpoint
ALTER TABLE `items_new` RENAME TO `items`;
