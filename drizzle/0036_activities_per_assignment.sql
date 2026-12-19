DROP INDEX `people_activities_name_unique`;
--> statement-breakpoint
CREATE UNIQUE INDEX `people_activities_name_item_unique` ON `people_activities` (`name`, COALESCE(`item_id`, -1));
