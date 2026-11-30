ALTER TABLE subtasks ADD COLUMN priority text;
--> statement-breakpoint
ALTER TABLE subtasks ADD COLUMN action_id integer;
--> statement-breakpoint
CREATE TABLE action_groups (
  id integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  name text NOT NULL,
  priority text,
  sort_order integer DEFAULT 0 NOT NULL,
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);
