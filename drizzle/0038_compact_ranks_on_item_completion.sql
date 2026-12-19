-- 完了の更新が成立した文の中で、書き込み時点のキューから順位を詰める。
CREATE TRIGGER items_compact_ranks_on_completion
AFTER UPDATE OF status ON items
WHEN NEW.status = '完了' AND OLD.status IS NOT '完了'
BEGIN
  UPDATE items SET rank = NULL WHERE id = NEW.id AND rank IS NOT NULL;

  UPDATE items
  SET rank = queue.new_rank
  FROM (
    SELECT id AS item_id, ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
    FROM items
    WHERE OLD.rank IS NOT NULL AND rank IS NOT NULL AND status IS NOT '完了'
  ) AS queue
  WHERE items.id = queue.item_id AND items.rank <> queue.new_rank;
END;
