-- 手動の並べ替えの学習・第1段階（item 139 subtask 963、2026-11-22、
-- Codex先生の相談4の設計、~/workspace/goals/progress-board/
-- hidden_files/codex_queue_refine_20261122.md）：
--
-- 第1段階は「記録のみ」（0〜29回、学習結果を表示しない）。集計・
-- 提案・自動適用は後の段階の範囲で、この migration と記録処理は
-- それらを作らない。本人が 2026-11-22 に自動の順位書き換えを
-- 許可したが、発動条件は提案フェーズの採用率を見てから別途詰める
-- ため、自動で順位を書き換える処理はここには含めない。
--
-- 1回の手動移動＝1イベント。記録するのは次の3つの手動並べ替え
-- アクションだけ（server/src/actions.ts の recordQueueReorderEvent
-- が、順位の保存が成功した後に呼ぶ）：
-- - moveItemRank（▲▼で1つ上げ／下げ）
-- - reorderItems（ドラッグ。動かした案件はクライアントが
--   moved_item_id で申告する）
-- - reorderQueueBlock（ブロック内の並べ替え。同上）
-- 次は学習対象から外す（記録しない）：
-- - 自動の順位変更（startWork の front／末尾への採番、対応待ち・
--   自動掃除の待避／復帰、完了時の詰め直し、backfillItemRanks）
-- - 順位の指定配置（updateItem の順位指定）やキューへの出し入れ
--   （setQueueMembership）は並べ替え操作ではないため対象外
-- - 順位が変わらなかった保存（変化なし・境界での移動不可）は
--   イベントを作らない
--
-- 追い越された案件は、動かした案件の1イベントに含まれる比較
-- （overtaken_item_ids）として記録し、先頭への移動で20件追い
-- 越しても独立した20回の判断としては集計しない。動かされた側
-- （追い越されたことで順位がずれただけの案件）にはイベントを
-- 作らない。1操作＝1イベントを保つための要所。
--
-- 属性はボード上の構造化された属性に絞る（チャット本文や案件本文
-- を複製しない）：
-- - category／priority／deadline／est_start_at：移動時点の案件の値
-- - requester（依頼元）：ボードに構造化された依頼元フィールドが
--   まだ無いため、現状は常に NULL。依頼元フィールドができたら
--   第2段階以降で入れるための予約列。
-- - open／startable／future／blocked のサブタスク件数：
--   listSummary の work_availability と同じ分類
--   （classifySubtaskAvailability）で数えたもの。実行可能性は
--   executable（startable が1件以上）に集約する。
-- - confirmation_subtask_count：waiting_role='confirmation' の
--   未完了サブタスク件数。確認待ちという依存関係の構造化された
--   記録（サブタスク間の明示的な依存フィールドはボードに無い）。
-- - overtaken_item_ids：追い越した案件の id 配列（JSON文字列）。
--   先頭への移動で複数追い越した場合も1イベントにまとめる。
--
-- 案件を削除したら、その案件のイベントも同じバッチで消す
-- （deleteItem。queue_exclusions と同じ扱い）。

CREATE TABLE queue_reorder_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  from_rank INTEGER,
  to_rank INTEGER NOT NULL,
  operation TEXT NOT NULL,
  source TEXT NOT NULL,
  overtaken_item_ids TEXT NOT NULL DEFAULT '[]',
  category TEXT NOT NULL,
  priority TEXT,
  deadline TEXT,
  est_start_at TEXT,
  requester TEXT,
  open_subtask_count INTEGER NOT NULL DEFAULT 0,
  startable_subtask_count INTEGER NOT NULL DEFAULT 0,
  future_subtask_count INTEGER NOT NULL DEFAULT 0,
  blocked_subtask_count INTEGER NOT NULL DEFAULT 0,
  confirmation_subtask_count INTEGER NOT NULL DEFAULT 0,
  executable INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (item_id) REFERENCES items(id)
);
--> statement-breakpoint

CREATE INDEX queue_reorder_events_item_id_idx ON queue_reorder_events(item_id);
--> statement-breakpoint

CREATE INDEX queue_reorder_events_created_at_idx ON queue_reorder_events(created_at);
