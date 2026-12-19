-- sub 2519（item 19）：済みになったサブタスクを名指ししたままの「次の一手」
-- （items.next_step）を自動で空にし、何を空にしたかを残す。
-- 名指しの形は「sub 2442」「sub2442」「subtask 2442」「サブタスク 2442」「#2442」。
-- 番号の直後が数字なら別の番号（例：sub 24420）として扱わない。
-- done はいくつもの経路で 1 になるため、アクション側ではなくトリガーで拾う。
CREATE TABLE next_step_clears (
  id integer PRIMARY KEY AUTOINCREMENT,
  item_id integer NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  subtask_id integer NOT NULL,
  old_next_step text NOT NULL,
  cleared_at integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX next_step_clears_item ON next_step_clears (item_id, cleared_at);
--> statement-breakpoint
CREATE VIEW next_step_names AS
SELECT i.id AS item_id, s.id AS subtask_id
FROM items i JOIN subtasks s ON s.item_id = i.id
WHERE i.next_step IS NOT NULL AND (
  (' ' || lower(i.next_step) || ' ') GLOB ('*sub ' || s.id || '[^0-9]*')
  OR (' ' || lower(i.next_step) || ' ') GLOB ('*sub' || s.id || '[^0-9]*')
  OR (' ' || lower(i.next_step) || ' ') GLOB ('*subtask ' || s.id || '[^0-9]*')
  OR (' ' || lower(i.next_step) || ' ') GLOB ('*subtask' || s.id || '[^0-9]*')
  OR (' ' || i.next_step || ' ') GLOB ('*サブタスク ' || s.id || '[^0-9]*')
  OR (' ' || i.next_step || ' ') GLOB ('*サブタスク' || s.id || '[^0-9]*')
  OR (' ' || i.next_step || ' ') GLOB ('*#' || s.id || '[^0-9]*')
);
--> statement-breakpoint
CREATE TRIGGER next_step_clear_on_subtask_done
AFTER UPDATE OF done ON subtasks
WHEN NEW.done = 1 AND OLD.done <> 1
BEGIN
  INSERT INTO next_step_clears (item_id, subtask_id, old_next_step, cleared_at)
  SELECT i.id, NEW.id, i.next_step, CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)
  FROM items i
  WHERE i.id = NEW.item_id
    AND EXISTS (SELECT 1 FROM next_step_names n WHERE n.item_id = i.id AND n.subtask_id = NEW.id);
  UPDATE items
  SET next_step = NULL, updated_at = CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)
  WHERE id = NEW.item_id
    AND EXISTS (SELECT 1 FROM next_step_names n WHERE n.item_id = items.id AND n.subtask_id = NEW.id);
END;
