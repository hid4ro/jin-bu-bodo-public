-- 対応待ち判定リファイン実装1（item 139 subtask 974、2026-11-22、
-- Codex先生の設計：codex_waiting_refine_20261122.md §1 と
-- codex_stage23_waitingrecheck_consult_20261122.md 相談B）：
-- 対応待ちへの掲載判定を「案件単位」から「本人への依頼
-- （waiting_requests）単位」へ切り替える。
--
-- これまで確認カードの表示は、案件のステータスが「対応待ち」で
-- あることと open な依頼レコードがあることの両方で決まっていた。
-- そのため、元案件にエージェント側の作業が残っている間は、本人が
-- 今すぐ実行できる依頼でも一覧に出せなかった。逆に、依頼の準備が
-- できていても対象物の納品前にステータスを対応待ちへ移すと、
-- まだ実行できない依頼が本人の一覧に出てしまった。
--
-- 今回、依頼レコード自身が「掲載してよい状態か」を持つ：
-- - published_at：掲載（納品済みで本人が今すぐ実行できる状態に
--   なった）時刻。NULL の間は未掲載で、本人の一覧には出さない。
--   取り下げでは NULL に戻す（依頼自体は open のまま残る）。
-- - instruction / target_label / target_version / prerequisites /
--   done_criteria：依頼が持つべき情報（本人にしてほしいこと、
--   対象物と版、着手に必要なもの、何をもって「済」とするか）。
--   相談Bの「対象版／デプロイID・確認先・変更点・確認項目」は
--   target_label（確認先・対象物）／target_version（版）／
--   instruction（変更点と確認項目を含む依頼文）に持たせる。
--
-- 既存の open レコードは旧制度で表示されていたものなので、
-- published_at = created_at でバックフィルし「掲載済み」として
-- 扱う。ステータス遷移で生まれる依頼（migration 0046 のトリガー
-- 経由）は、対応待ちへの遷移自体が「本人が今すぐ行動できる状態に
-- なってから出す」という運用の確定点であるため、トリガーを作り
-- 直して published_at = created_at で生まれるようにする（従来の
-- 表示と等価）。未納品のまま準備だけ進める依頼は、新アクション
-- createWaitingRequest が published_at NULL で直接作り、納品時に
-- publishWaitingRequest で掲載する。

ALTER TABLE waiting_requests ADD COLUMN instruction TEXT;
--> statement-breakpoint
ALTER TABLE waiting_requests ADD COLUMN target_label TEXT;
--> statement-breakpoint
ALTER TABLE waiting_requests ADD COLUMN target_version TEXT;
--> statement-breakpoint
ALTER TABLE waiting_requests ADD COLUMN prerequisites TEXT;
--> statement-breakpoint
ALTER TABLE waiting_requests ADD COLUMN done_criteria TEXT;
--> statement-breakpoint
ALTER TABLE waiting_requests ADD COLUMN published_at INTEGER;
--> statement-breakpoint
UPDATE waiting_requests SET published_at = created_at WHERE state = 'open';
--> statement-breakpoint
-- ===== 作成トリガーの作り直し：ステータス遷移で生まれる依頼は
-- 掲載済み（published_at = created_at）で生まれる。直接 INSERT
-- された行（createWaitingRequest が先に作る行）には INSERT OR
-- IGNORE で触らないため、未掲載のまま準備できる。
DROP TRIGGER waiting_requests_open_on_item_insert;
--> statement-breakpoint
CREATE TRIGGER waiting_requests_open_on_item_insert
AFTER INSERT ON items
WHEN NEW.status = '対応待ち' AND NEW.waiting_request_id IS NOT NULL
BEGIN
  INSERT OR IGNORE INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at)
  VALUES (NEW.id, NEW.waiting_request_id, 'confirmation', 'open', NEW.updated_at, NEW.updated_at, NEW.updated_at);
END;
--> statement-breakpoint
DROP TRIGGER waiting_requests_open_on_item_update;
--> statement-breakpoint
CREATE TRIGGER waiting_requests_open_on_item_update
AFTER UPDATE OF waiting_request_id ON items
WHEN NEW.waiting_request_id IS NOT NULL
  AND NEW.waiting_request_id IS NOT OLD.waiting_request_id
BEGIN
  INSERT OR IGNORE INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at)
  VALUES (NEW.id, NEW.waiting_request_id, 'confirmation', 'open', NEW.updated_at, NEW.updated_at, NEW.updated_at);
END;
--> statement-breakpoint
-- ===== 終了トリガーの作り直し：単独で作られた依頼の差し替え =====
-- createWaitingRequest が案件のステータスを変えずに直接作った
-- 依頼（items.waiting_request_id には載らない。migration 0025 の
-- 不変条件「waiting_request_id は status=対応待ち のときだけ保持
-- できる」ため）が open の間に、その案件が従来経路で対応待ちに
-- 入って新しい依頼IDを発行した場合、古い単独依頼は差し替えと
-- して closed にする（open は案件に最大1件の不変条件を保つ）。
-- 従来の「外れた旧依頼を closed にする」更新はそのまま残す。
DROP TRIGGER waiting_requests_close_on_item_update;
--> statement-breakpoint
CREATE TRIGGER waiting_requests_close_on_item_update
AFTER UPDATE OF waiting_request_id ON items
WHEN NEW.waiting_request_id IS NOT OLD.waiting_request_id
BEGIN
  UPDATE waiting_requests
  SET state = 'closed',
      resolved_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000,
      updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE request_id = OLD.waiting_request_id AND state = 'open';

  UPDATE waiting_requests
  SET state = 'closed',
      resolved_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000,
      updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
  WHERE item_id = NEW.id AND state = 'open'
    AND NEW.waiting_request_id IS NOT NULL
    AND request_id <> NEW.waiting_request_id;
END;
