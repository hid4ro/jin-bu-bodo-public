ALTER TABLE items ADD COLUMN rank integer;
--> statement-breakpoint
UPDATE items SET rank = (
  SELECT COUNT(*) FROM items AS o
  WHERE
    (CASE o.priority WHEN '高' THEN 0 WHEN '中' THEN 1 WHEN '低' THEN 2 ELSE 3 END)
    < (CASE items.priority WHEN '高' THEN 0 WHEN '中' THEN 1 WHEN '低' THEN 2 ELSE 3 END)
    OR (
      (CASE o.priority WHEN '高' THEN 0 WHEN '中' THEN 1 WHEN '低' THEN 2 ELSE 3 END)
      = (CASE items.priority WHEN '高' THEN 0 WHEN '中' THEN 1 WHEN '低' THEN 2 ELSE 3 END)
      AND (
        o.sort_order < items.sort_order
        OR (o.sort_order = items.sort_order AND o.id < items.id)
      )
    )
) + 1;
