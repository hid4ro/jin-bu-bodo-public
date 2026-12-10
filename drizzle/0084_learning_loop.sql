ALTER TABLE subtasks ADD COLUMN lesson_draft text;
--> statement-breakpoint
CREATE TABLE lessons (
  id integer PRIMARY KEY AUTOINCREMENT,
  text text NOT NULL CHECK (length(trim(text)) BETWEEN 1 AND 120),
  source_subtask_id integer REFERENCES subtasks(id) ON DELETE SET NULL,
  source_cause text,
  scope_categories text NOT NULL DEFAULT '[]' CHECK (json_valid(scope_categories) AND json_type(scope_categories) = 'array'),
  scope_work_types text NOT NULL DEFAULT '[]' CHECK (json_valid(scope_work_types) AND json_type(scope_work_types) = 'array'),
  scope_keywords text NOT NULL DEFAULT '[]' CHECK (json_valid(scope_keywords) AND json_type(scope_keywords) = 'array'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'retired')),
  created_at integer NOT NULL,
  updated_at integer NOT NULL,
  retired_at integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX lessons_source ON lessons (source_subtask_id);
--> statement-breakpoint
CREATE TABLE lesson_reads (
  id integer PRIMARY KEY AUTOINCREMENT,
  lesson_id integer NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  subtask_id integer NOT NULL REFERENCES subtasks(id) ON DELETE CASCADE,
  item_id integer NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  reader text,
  read_at integer NOT NULL,
  outcome text CHECK (outcome IN ('passed', 'recurred', 'failed_other')),
  outcome_at integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX lesson_reads_pair ON lesson_reads (subtask_id, lesson_id);
--> statement-breakpoint
CREATE INDEX lesson_reads_lesson ON lesson_reads (lesson_id);
--> statement-breakpoint
CREATE INDEX lesson_reads_item ON lesson_reads (item_id);
--> statement-breakpoint
CREATE TRIGGER lesson_read_outcome
AFTER UPDATE OF done, first_pass, failure_cause, is_returned ON subtasks
WHEN NEW.done = 1 AND (
  OLD.done <> 1 OR NEW.first_pass IS NOT OLD.first_pass
  OR NEW.failure_cause IS NOT OLD.failure_cause OR NEW.is_returned IS NOT OLD.is_returned
)
BEGIN
  UPDATE lesson_reads
  SET outcome = CASE
    WHEN NEW.first_pass = 1 THEN 'passed'
    WHEN NEW.first_pass = 0 AND NEW.failure_cause = (
      SELECT source_cause FROM lessons WHERE id = lesson_reads.lesson_id
    ) THEN 'recurred'
    ELSE 'failed_other'
  END, outcome_at = CASE
    WHEN OLD.done <> 1 OR NEW.is_returned IS NOT OLD.is_returned OR outcome_at IS NULL
    THEN NEW.updated_at ELSE outcome_at
  END
  WHERE subtask_id = NEW.id;
END;
