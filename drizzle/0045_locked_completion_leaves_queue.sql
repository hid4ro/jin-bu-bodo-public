-- subtask 736（2026-11-20、本人の決定「固定したのが完了したらもう
-- さよならでいいよ」）：固定は現役の間だけのものとする。固定中の
-- 案件が完了したら、順位と固定を外してキューから去り、後ろの順位
-- （固定中の案件を含む）を繰り上げて欠番のない連番にする。
--
-- 背景：migration 0043/0044 の設計では、固定中の案件は完了しても
-- 順位と固定を保持し、詰め直しは固定順位をまたがない区間内だけ
-- だった。そのため先頭の固定案件（item 139、順位1）が完了すると
-- 1位が欠番のまま残り、固定解除（items_rank_unlock）でも、その
-- 区間（次の固定順位より手前）に詰める対象が無く欠番が閉じな
-- かった（2026-11-20 に実証済み。親側が手作業で詰め直した）。
--
-- 変更は3点：
-- 1. 完了時トリガー（items_compact_ranks_on_completion）を置き
--    換え：完了した案件は固定中でも順位と固定を外し、残りの順位
--    付き・未完了の全案件を (rank, id) 順に連番へ振り直す（固定
--    中の案件も番号がずれる。固定フラグ自体は残す）。
-- 2. 固定ガード（items_rank_lock_guard_update）を置き換え：固定
--    中の案件の順位は「増やす（後ろへ動かす）」ことだけを引き続
--    き禁止し、「減らす（前へ詰める）」ことは完了時の振り直しに
--    限り実質的に必要なので許す。通過ガードも、後ろ方向への移動
--    で固定順位に乗る・またぐ場合だけを禁止に変える。前方向の
--    並べ替えはサーバー側（reorderItems）が従来どおり区間内だけ
--    に制限しており、このガードはその背後の保険として残す。
-- 3. 固定解除トリガー（items_rank_unlock）を置き換え：0045 より
--    前に完了した固定案件（順位と固定を保持したまま残っている
--    行）を解除したときも、順位を外したうえで全体を連番に振り
--    直す（従来は解除した案件の区間内だけを詰めていた）。
--
-- waiting の待避・復帰（waiting_queue_reconcile と関連ビュー）は
-- 従来どおり区間ベースで変更しない。復帰先の計算は前後アンカー
-- （案件ID）基準なので、完了で順位番号がずれても相対順は保たれる。

DROP TRIGGER items_compact_ranks_on_completion;
--> statement-breakpoint
CREATE TRIGGER items_compact_ranks_on_completion
AFTER UPDATE OF status ON items
WHEN NEW.status = '完了' AND OLD.status IS NOT '完了'
BEGIN
  DELETE FROM waiting_queue_holds WHERE item_id = NEW.id;
  UPDATE items SET rank = NULL, rank_locked = 0
  WHERE id = NEW.id AND (rank IS NOT NULL OR rank_locked <> 0);
  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id, ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
    FROM items
    WHERE rank IS NOT NULL AND status IS NOT '完了'
  ) AS q
  WHERE OLD.rank IS NOT NULL
    AND items.id = q.item_id AND items.rank <> q.new_rank;
END;
--> statement-breakpoint

DROP TRIGGER items_rank_lock_guard_update;
--> statement-breakpoint
CREATE TRIGGER items_rank_lock_guard_update
BEFORE UPDATE OF rank, rank_locked ON items
WHEN NEW.rank_locked NOT IN (0,1)
  OR (NEW.rank_locked = 1 AND (NEW.rank IS NULL OR NEW.rank < 1))
  OR (OLD.rank_locked = 1 AND NEW.rank_locked = 1 AND NEW.rank > OLD.rank)
  OR (NEW.rank_locked = 1 AND OLD.rank_locked = 0 AND EXISTS (
    SELECT rank FROM items WHERE rank IS NOT NULL GROUP BY rank HAVING COUNT(*) > 1
  ))
  OR (NEW.rank IS NOT NULL AND NEW.rank > COALESCE(OLD.rank, 0) AND EXISTS (
    SELECT 1 FROM items l WHERE l.id <> NEW.id AND l.rank_locked = 1 AND (
      l.rank = NEW.rank OR (OLD.rank IS NOT NULL AND l.rank > OLD.rank AND l.rank < NEW.rank)
    )
  ))
BEGIN
  SELECT RAISE(ABORT, 'items: 固定中の順位を移動・重複・通過させる変更はできません');
END;
--> statement-breakpoint

DROP TRIGGER items_rank_unlock;
--> statement-breakpoint
CREATE TRIGGER items_rank_unlock
AFTER UPDATE OF rank_locked ON items
WHEN OLD.rank_locked = 1 AND NEW.rank_locked = 0
BEGIN
  UPDATE items SET rank = NULL WHERE id = NEW.id AND status = '完了' AND rank IS NOT NULL;
  UPDATE items
  SET rank = q.new_rank
  FROM (
    SELECT id AS item_id, ROW_NUMBER() OVER (ORDER BY rank, id) AS new_rank
    FROM items
    WHERE rank IS NOT NULL AND status IS NOT '完了'
  ) AS q
  WHERE NEW.status = '完了' AND OLD.rank IS NOT NULL
    AND items.id = q.item_id AND items.rank <> q.new_rank;
  INSERT INTO waiting_queue_reconcile(item_id, old_rank, old_request_id)
    SELECT NEW.id, OLD.rank, OLD.waiting_request_id WHERE NEW.status = '対応待ち';
END;
