-- item 178 実装ステップ1（subtask 871、2026-11-21、Codex先生の設計）：
-- 対応待ちの確認依頼を構造化状態として持つ waiting_requests を新設
-- する。これまで依頼のライフサイクルは items.waiting_request_id
-- （対応待ちの間だけ生きるID）と waiting_operations（応答の受領
-- 記録）に分散していて、「いま未解決の依頼がどれか」「いつ・どの
-- 操作で解決したか」を1か所で読めなかった。ここに依頼1件＝1行の
-- 台帳を持ち、状態（open／resolved／closed）を正とする。
--
-- 作成・解決・終了はすべて DB トリガーで、items / waiting_operations
-- への書き込みと同じ文の中で確定させる（migration 0040 のキュー
-- 待避と同じ流儀）。どの経路で対応待ちを出入りしても（createItem
-- の直接作成／updateItem の遷移／guide42 の自動遷移／「済み」
-- 「やり直し」の消費／ID提示による手動解除）、依頼レコードの
-- 作成と対応待ちへの更新、解決と応答記録が片方だけ残ることはない。
--
-- 状態の意味：
-- - open: 未解決（この依頼が現在の確認依頼。確認カードの表示対象）
-- - resolved: 「済み」または「やり直し」の応答で解決した。
--   resolved_operation_id（解決操作ID）と resolved_kind
--   （done／redo）を一緒に持つ
-- - closed: 応答なしに終わった（ID提示による手動解除、結果待ち
--   への遷移、別依頼への差し替え等）。解決操作IDは持たない
--
-- 解決の照合は waiting_operations への INSERT を契機にする：
-- markWaitingDone / requestWaitingRedo は、応答記録の挿入・受け
-- 渡し台帳の作成・確認サブタスクの完了・親案件の消費 UPDATE を
-- 1つの DB バッチで確定させており、そのバッチ内で応答記録が
-- 入った時点でトリガーが依頼を resolved にする。親案件の消費
-- UPDATE（waiting_request_id → NULL）はバッチの後段で走るが、
-- その時点で依頼は resolved 済みのため、終了トリガー（open の
-- 行だけを closed にする）は触らない。二重応答は、そもそも
-- waiting_operations.operation_id の一意制約と応答側の再生
-- （already_recorded）で記録自体が1回しか生まれないため、依頼
-- レコードも1回だけ resolved になる。

CREATE TABLE waiting_requests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'confirmation',
  state TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolved_operation_id TEXT,
  resolved_kind TEXT,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX waiting_requests_request_id_unique ON waiting_requests (request_id);
--> statement-breakpoint
CREATE INDEX waiting_requests_item_idx ON waiting_requests (item_id);
--> statement-breakpoint
CREATE INDEX waiting_requests_state_idx ON waiting_requests (state);
--> statement-breakpoint
-- バックフィル（既存データからライフサイクルを復元する）：
-- 現在 対応待ち の案件には、そのまま open のレコードを作る。
-- 依頼の発行時刻そのものは残っていないため、created_at は案件の
-- updated_at（発行を含む最後の内容更新）で近似する。
INSERT INTO waiting_requests (item_id, request_id, kind, state, created_at, resolved_at, resolved_operation_id, resolved_kind, updated_at)
SELECT id, waiting_request_id, 'confirmation', 'open', updated_at, NULL, NULL, NULL, updated_at
FROM items
WHERE status = '対応待ち' AND waiting_request_id IS NOT NULL;
--> statement-breakpoint
-- 過去の応答記録からは resolved のレコードを復元する。依頼の
-- 発行時刻は不明なため created_at は応答記録の created_at で
-- 近似し、resolved_at と同値にする。現在の open と依頼IDが
-- 重なることはない（消費されたIDは再発行されない）が、保険に
-- OR IGNORE にする。
INSERT OR IGNORE INTO waiting_requests (item_id, request_id, kind, state, created_at, resolved_at, resolved_operation_id, resolved_kind, updated_at)
SELECT item_id, request_id, 'confirmation', 'resolved', created_at, created_at, operation_id, kind, created_at
FROM waiting_operations;
--> statement-breakpoint
-- ===== 作成：対応待ちに入った書き込みと同じ文で open を作る =====
CREATE TRIGGER waiting_requests_open_on_item_insert
AFTER INSERT ON items
WHEN NEW.status = '対応待ち' AND NEW.waiting_request_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at)
  VALUES (NEW.id, NEW.waiting_request_id, 'confirmation', 'open', NEW.updated_at, NEW.updated_at);
END;
--> statement-breakpoint
CREATE TRIGGER waiting_requests_open_on_item_update
AFTER UPDATE OF waiting_request_id ON items
WHEN NEW.waiting_request_id IS NOT NULL
  AND NEW.waiting_request_id IS NOT OLD.waiting_request_id
BEGIN
  INSERT OR IGNORE INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at)
  VALUES (NEW.id, NEW.waiting_request_id, 'confirmation', 'open', NEW.updated_at, NEW.updated_at);
END;
--> statement-breakpoint
-- ===== 終了：依頼IDが外れた／差し替わった書き込みで、まだ open の
-- 依頼だけを closed にする。応答で解決済み（resolved）の行は、
-- 応答バッチ内ではこのトリガーより先に resolved になっている
-- ため、ここでは触らない（解決の事実を closed で上書きしない）。
CREATE TRIGGER waiting_requests_close_on_item_update
AFTER UPDATE OF waiting_request_id ON items
WHEN OLD.waiting_request_id IS NOT NULL
  AND NEW.waiting_request_id IS NOT OLD.waiting_request_id
BEGIN
  UPDATE waiting_requests
  SET state = 'closed',
      resolved_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000,
      updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE request_id = OLD.waiting_request_id AND state = 'open';
END;
--> statement-breakpoint
-- ===== 解決：応答記録（waiting_operations）と同じ書き込みで
-- resolved にする。照合は依頼ID＋案件ID＋未解決（open）である
-- こと。レコードが無い依頼への応答（移行前の記録等）では、
-- resolved のレコードをその場で作って履歴の欠けを防ぐ。
CREATE TRIGGER waiting_requests_resolve_on_operation_insert
AFTER INSERT ON waiting_operations
BEGIN
  INSERT OR IGNORE INTO waiting_requests (item_id, request_id, kind, state, created_at, resolved_at, resolved_operation_id, resolved_kind, updated_at)
  SELECT NEW.item_id, NEW.request_id, 'confirmation', 'resolved', NEW.created_at, NEW.created_at, NEW.operation_id, NEW.kind, NEW.created_at
  WHERE NOT EXISTS (SELECT 1 FROM waiting_requests WHERE request_id = NEW.request_id);

  UPDATE waiting_requests
  SET state = 'resolved',
      resolved_kind = NEW.kind,
      resolved_operation_id = NEW.operation_id,
      resolved_at = NEW.created_at,
      updated_at = NEW.created_at
  WHERE request_id = NEW.request_id AND item_id = NEW.item_id AND state = 'open';
END;
--> statement-breakpoint
-- ===== 案件の削除では依頼レコードも一緒に消す（成果物ファイル・
-- サブタスク・待避と同じ扱い）。
CREATE TRIGGER waiting_requests_delete_on_item_delete
AFTER DELETE ON items
BEGIN
  DELETE FROM waiting_requests WHERE item_id = OLD.id;
END;
