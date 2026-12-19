-- 応答方式の埋め戻しのやり直し（item 139 subtask 1275、
-- 2026-11-23、Codexの再々レビュー指摘・高）：
--
-- migration 0069 の埋め戻しは「対象サブタスク（target_subtask_id）
-- または指示文（instruction）がある行だけ standalone」で、両方
-- ない単独依頼が legacy に残ってしまった。対象も指示文も持たない
-- 単独依頼は有効な既存依頼であり、createWaitingRequest／
-- registerWaitingRecheck が 'standalone' を明示する作成経路と
-- 矛盾する。legacy のままだと loadAnswerableWaitingRequest で
-- 従来経路と判定され、「済」で案件全体の確認が完了してしまう。
--
-- 対処（Codexの対応案）：埋め戻しを逆向きにする。全ての既存行を
-- いったん 'standalone' へ更新し、トリガーで作成された行だけを
-- 'legacy' へ戻す。トリガー由来の特定は次の2条件：
-- (a) 案件が現在参照している依頼（items.waiting_request_id が
--     指す行）。トリガー作成行は、案件が対応待ちに入る書き込み
--     と同じ文の中で「案件が参照する依頼」として生まれ、open の
--     間は参照され続ける。直接作成された単独依頼は案件から参照
--     されない（createWaitingRequest は items.waiting_request_id
--     を設定しない。引き継ぎで参照されるようになるのは subtask
--     1263 以降のコードで、この migration の適用時点ではまだ
--     動いていない）。
-- (b) トリガーの INSERT 対象カラムと同等の属性プロファイルに
--     一致し、案件が対応待ちの行：kind='confirmation'、INSERT
--     対象外のカラム（instruction／target_label／target_version
--     ／prerequisites／done_criteria／target_subtask_id／
--     source_operation_id／resolved_*）が全て NULL で、
--     published_at = created_at = updated_at（トリガーは3値を
--     全て NEW.updated_at で作る）。created_at と updated_at の
--     一致だけを識別条件には使わない（直接作成の掲載済み行も
--     作成直後は両者が一致し得るため）。なお open 行については
--     migration 0056 の部分ユニークインデックスが「案件ごとに
--     最大1件」を保証するため、対応待ちの案件で (b) に一致する
--     open 行は (a) の参照先そのものしかあり得ず、直接作成の
--     単独依頼を誤って legacy へ戻すことはない（(b) は不整合
--     データへの安全網）。
-- 解決／終了済みのトリガー作成行は、解決時の更新で updated_at
-- と resolved_* が変わり (b) のプロファイルから外れるため、
-- 'standalone' のまま残る。これらは二度と応答できない履歴行で
-- あり、応答方式の判定（open 行だけを読む）に影響しない。

UPDATE waiting_requests SET answer_mode = 'standalone';
--> statement-breakpoint
UPDATE waiting_requests SET answer_mode = 'legacy'
WHERE EXISTS (
  SELECT 1 FROM items
  WHERE items.id = waiting_requests.item_id
    AND items.waiting_request_id = waiting_requests.request_id
);
--> statement-breakpoint
UPDATE waiting_requests SET answer_mode = 'legacy'
WHERE kind = 'confirmation'
  AND state = 'open'
  AND instruction IS NULL
  AND target_label IS NULL
  AND target_version IS NULL
  AND prerequisites IS NULL
  AND done_criteria IS NULL
  AND target_subtask_id IS NULL
  AND source_operation_id IS NULL
  AND resolved_at IS NULL
  AND resolved_operation_id IS NULL
  AND resolved_kind IS NULL
  AND published_at IS NOT NULL
  AND published_at = created_at
  AND created_at = updated_at
  AND EXISTS (
    SELECT 1 FROM items
    WHERE items.id = waiting_requests.item_id
      AND items.status = '対応待ち'
  );
