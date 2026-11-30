-- 対応待ち判定リファイン実装1のレビュー修正（item 139 subtask 1055、
-- 2026-11-22、Codex先生のレビュー指摘2・高）：
-- 「案件ごとに open な確認依頼は最大1件」を DB で保証する。
--
-- これまでは、createWaitingRequest の読み取りチェック（読んでから
-- 別の文で INSERT）と、ステータス遷移時のトリガー対（終了→作成）の
-- 実行順への依存で保っていたため、並行作成では両方の呼び出しが
-- 「既存なし」を読んでどちらも作成できてしまった。一覧は新しい
-- レコードを採るため、掲載済みの open と未掲載の open が共存すると
-- 掲載済みの依頼まで一覧から消える。
--
-- 対処は3点：
-- 1. 既存データの後片付け：open が複数ある案件は、残す1件を
--    次の優先順位で選ぶ：(a) 案件が参照している依頼
--    （items.waiting_request_id が指す open の依頼）、(b) 掲載済み
--    （published_at 非 NULL）、(c) 新しいもの（created_at・id の
--    降順）。残りは差し替えとして closed にする。
--    (a) が最優先なのは再レビュー（subtask 1060、2026-11-22）の
--    指摘による：参照を見ずに (b)(c) だけで選ぶと、案件が参照
--    する掲載済みの従来依頼と、それより新しい掲載済みの単独
--    依頼が混在したときに、従来依頼が closed になり、案件の
--    waiting_request_id が閉じた依頼を指したままになる（画面に
--    掲載される依頼と、「済／やり直し」が案件側で照合する依頼
--    が食い違う）。
-- 2. 部分ユニークインデックスで「open は案件ごとに最大1件」を
--    DB が保証する（resolved / closed の履歴行は対象外）。
-- 3. 従来経路の差し替え（依頼IDの差し替え）を、旧依頼の終了→
--    他の open の終了→新依頼の発行、の順序が明確な1つのトリガーに
--    まとめる。インデックスがある状態では、作成側が終了側より先に
--    走ると新規 INSERT が制約で弾かれ（INSERT OR IGNORE では黙って
--    欠落し）、順序の保証が必須になるため。
--
-- ===== 1. 既存の重複 open の後片付け =====
-- 「自分より優先順位の高い open が同じ案件にある行」を closed に
-- する。優先順位は、まず案件が参照している依頼
-- （items.waiting_request_id が指すもの）が最上位。参照の有無が
-- 同格なら 掲載済み > 未掲載、同格なら created_at が新しいほう、
-- 同値なら id が大きいほう。優先順位が最上位の1件だけが「より
-- 高い open」が存在しないため open のまま残る。
UPDATE waiting_requests
SET state = 'closed',
    resolved_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000,
    updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE state = 'open'
  AND EXISTS (
    SELECT 1 FROM waiting_requests AS other
    WHERE other.item_id = waiting_requests.item_id
      AND other.state = 'open'
      AND other.id <> waiting_requests.id
      AND (
        -- other が案件の参照先で、自分は参照先でない
        (
          EXISTS (
            SELECT 1 FROM items
            WHERE items.id = other.item_id
              AND items.waiting_request_id = other.request_id
          )
          AND NOT EXISTS (
            SELECT 1 FROM items
            WHERE items.id = waiting_requests.item_id
              AND items.waiting_request_id = waiting_requests.request_id
          )
        )
        OR (
          -- 参照の有無が同格なら、掲載済み > 未掲載、同格なら新しいほう
          (
            EXISTS (
              SELECT 1 FROM items
              WHERE items.id = other.item_id
                AND items.waiting_request_id = other.request_id
            )
            = EXISTS (
              SELECT 1 FROM items
              WHERE items.id = waiting_requests.item_id
                AND items.waiting_request_id = waiting_requests.request_id
            )
          )
          AND (
            (other.published_at IS NOT NULL AND waiting_requests.published_at IS NULL)
            OR (
              (other.published_at IS NOT NULL) = (waiting_requests.published_at IS NOT NULL)
              AND (
                other.created_at > waiting_requests.created_at
                OR (other.created_at = waiting_requests.created_at AND other.id > waiting_requests.id)
              )
            )
          )
        )
      )
  );
--> statement-breakpoint
-- ===== 2. open は案件ごとに最大1件（部分ユニークインデックス） =====
CREATE UNIQUE INDEX waiting_requests_one_open_per_item_unique
ON waiting_requests (item_id) WHERE state = 'open';
--> statement-breakpoint
-- ===== 3. 差し替えを1つのトリガーにまとめる =====
-- 旧依頼（OLD.waiting_request_id）の終了、案件に残っている他の
-- open（単独依頼）の終了、新依頼の発行を、この順序で1つのトリガー
-- 本体に置く。従来の open 側トリガーと close 側トリガーは廃止する。
-- 案件の新規作成時のトリガー（waiting_requests_open_on_item_insert）
-- は、新規案件に旧依頼が存在しないため従来のまま。
DROP TRIGGER waiting_requests_open_on_item_update;
--> statement-breakpoint
DROP TRIGGER waiting_requests_close_on_item_update;
--> statement-breakpoint
CREATE TRIGGER waiting_requests_replace_on_item_update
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

  INSERT OR IGNORE INTO waiting_requests (item_id, request_id, kind, state, created_at, updated_at, published_at)
  SELECT NEW.id, NEW.waiting_request_id, 'confirmation', 'open', NEW.updated_at, NEW.updated_at, NEW.updated_at
  WHERE NEW.waiting_request_id IS NOT NULL;
END;
