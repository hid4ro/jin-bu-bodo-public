-- 応答方式の是正の証拠範囲の見直し（item 139 subtask 1289、
-- 2026-11-23、Codexの再々々々々レビュー指摘・高2件）：
--
-- migration 0072 は「作成経路の証拠で誤りと証明できる open 行
-- だけを直す」方針だったが、証拠のうち2つが実コードの検証で
-- 証明にならないことが分かったため、0073 でその2つを撤回す
-- る。撤回する証拠で 0072 が既に書き換えた値は、書き換え前
-- の記録が残っていないため、この migration でも推測で戻さな
-- い（誤分類するくらいなら書き換えない、が 0072 以来の芯）。
-- 対象の行は、棚卸し（listAmbiguousWaitingRequestModes）の
-- 定義を是正条件と一致させることで、個別判定へ確実に回す。
--
-- 撤回する証拠1：(c) 順位の待避（waiting_queue_holds）の作
-- 成時刻と依頼の作成時刻の関係。待避の作成時刻は「依頼が生
-- まれた時刻」ではなく「案件の順位が待避された時刻」で、両
-- 者は別の出来事である：
-- - 対応待ちへ入った時点で進められるサブタスクが残っていた
--   案件は入場時に待避が作られず、後でサブタスクの完了を契
--   機に待避が作られる（0072 のコメントで既知の限界として
--   明記していた形）。この形では、入場の書き込みで生まれた
--   トリガー作成行でも待避の作成時刻が依頼より明確に後に
--   なり、(c-2) が従来依頼を単独依頼へ誤分類する。T26 の再
--   掲載ケースでも、待避は入場時に作られたもので、再掲載の
--   前後で待避は作り直されていない。
-- - 逆に、直接作成の単独依頼が作られた直後（1000ms 以内）
--   に案件がその依頼を引き継いで対応待ちへ入り、待避が同
--   一ウィンドウで作られれば、(c-1) が単独依頼を従来依頼へ
--   誤分類する。
-- 代わりになる作成経路そのものの証拠は、実コードの検証で
-- も見つからなかった：トリガー生成（0046／0055／0056）の
-- INSERT が書く列は item_id／request_id／kind／state／
-- created_at／updated_at／published_at だけで、直接作成が
-- 掲載つきで作る行も出生プロファイルは同じであり、依頼ID
-- も同じ生成器の値である。よって (c) の対象だった行は、証
-- 拠なしとして棚卸しへ回す。
--
-- 撤回する証拠2：(b) 案件から参照されていない open 行。
-- 0072 は「参照が外れる書き込みは常に行の解決・終了と対に
-- なっている」ことを前提に消去法で単独依頼と証明していた。
-- Codexの指摘どおり、この前提はデータに対する証明にはなら
-- ない（参照の解除と解決が対にならない経路が残る限り、従
-- 来依頼が open のまま参照を失った行を単独依頼へ書き換え
-- てしまう）。よって参照されていない open 行も、(b) では
-- 書き換えず棚卸しの対象として残す。
--
-- 残る証拠は (a) だけである：直接作成の経路
-- （createWaitingRequest／registerWaitingRecheck）だけが
-- 書く属性（instruction／target_label／target_version／
-- prerequisites／done_criteria／target_subtask_id／
-- source_operation_id）。どのトリガー生成もこれらの列は書
-- かないため、1つでも持つ open 行は直接作成＝standalone
-- と証明できる。0073 ではこの (a) だけを再適用する（0072
-- の (a) と同じ文で冪等）。
--
-- あわせて、棚卸しの範囲を「この migration の適用時点で存
-- 在した行」に固定する。0070／0071／0072 の一括再判定にさ
-- らされたのは適用時点までの既存行だけであり、それ以降に
-- 実行時コードが作る行は作成時に記録された方式（直接作成
-- ＝'standalone' 明示、トリガー作成行＝列 DEFAULT の
-- 'legacy'）がそのまま正しく、棚卸しに出す必要はない。適
-- 用時点の最大の行IDを waiting_request_mode_inventory_
-- scope に記録し、棚卸しはこの範囲内の行だけを対象にする。

-- (a) 直接作成だけが書く属性を持つ open 行は standalone
-- （0072 の (a) と同じ。撤回した (b)(c) では書き換えない）。
UPDATE waiting_requests SET answer_mode = 'standalone'
WHERE state = 'open'
  AND (
    instruction IS NOT NULL
    OR target_label IS NOT NULL
    OR target_version IS NOT NULL
    OR prerequisites IS NOT NULL
    OR done_criteria IS NOT NULL
    OR target_subtask_id IS NOT NULL
    OR source_operation_id IS NOT NULL
  );
--> statement-breakpoint
-- 棚卸しの範囲（この migration の適用時点で存在した行の
-- 最大ID）。listAmbiguousWaitingRequestModes はこの範囲内
-- の行だけを棚卸しの対象にする。
CREATE TABLE IF NOT EXISTS waiting_request_mode_inventory_scope (
  id integer PRIMARY KEY CHECK (id = 1),
  max_request_row_id integer NOT NULL
);
--> statement-breakpoint
INSERT OR REPLACE INTO waiting_request_mode_inventory_scope (id, max_request_row_id)
SELECT 1, COALESCE(MAX(id), 0) FROM waiting_requests;
