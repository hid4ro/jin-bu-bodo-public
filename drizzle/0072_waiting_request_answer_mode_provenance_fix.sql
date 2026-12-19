-- 応答方式の是正：作成経路の証拠で証明できる行だけを直し、
-- 曖昧な行は書き換えない（item 139 subtask 1285、2026-11-23、
-- Codexの再々々々レビュー指摘・高）：
--
-- migration 0070／0071 は、どちらも「全行をいったん standalone
-- へ倒してから、条件に合う行だけ legacy へ戻す」という再判定
-- だったため、作成時に記録された応答方式（0069 以後の作成経路
-- が answer_mode へ書いた値）自体を捨ててしまった。しかも判定
-- の証拠に使った published_at／updated_at は、掲載・取り下げ
-- （publishWaitingRequest／unpublishWaitingRequest）で後から
-- 変わる列であり、次の2方向の誤分類が残った：
-- (1) 属性を持たない単独依頼を掲載済みで作り、後で案件が引き
--     継いだ行は、出生プロファイル（属性なし・published_at =
--     created_at = updated_at・案件が参照）がトリガー作成行
--     と重なるため legacy へ倒れた。「済」の有効範囲が、依頼
--     だけの完了から案件の確認サブタスク全完了へ変わってし
--     まうため、記録済みの standalone を証拠なく倒すことは
--     許容できない（Codexの指摘）。
-- (2) 逆に、トリガー作成の従来依頼を取り下げ→再掲載すると
--     published_at が created_at と食い違うため、0071 の戻し
--     条件から外れて standalone のまま残った。再掲載後の
--     「済」が意図した確認サブタスクを完了せず、追加の確認
--     依頼が出てしまう。
--
-- 0072 の方針（Codexの修正案）：作成時に記録された応答方式を
-- 正とし、一括の再判定はしない。現在の値が誤りだと「作成経
-- 路の証拠」で証明できる行だけを直し、由来を特定できない
-- open 依頼は値を書き換えずに残す。残った曖昧な行は、アプ
-- リ側の listAmbiguousWaitingRequestModes アクションで案件・
-- 依頼IDを棚卸しし、個別に判定して
-- setWaitingRequestAnswerMode で反映する（この migration の
-- 対象は、応答判定で読まれる open 行だけ。解決・終了済みの
-- 行の answer_mode は読まれないため触らない）。
--
-- 証拠として使うのは、後からの操作で書き換わらない情報だけ：
-- (a) 直接作成の経路（createWaitingRequest／
--     registerWaitingRecheck）だけが書く属性（instruction／
--     target_label／target_version／prerequisites／
--     done_criteria／target_subtask_id／source_operation_id）。
--     どのトリガー生成（0046／0055／0056）もこれらの列は書
--     かないため、1つでも持つ行は直接作成＝standalone と証明
--     できる。
-- (b) 案件から参照されていない open 行。トリガー作成行は
--     「案件が参照する依頼」として生まれ、参照が外れる書き
--     込み（対応待ちからの退出、「済」バッチの参照解除）は
--     常に行の解決・終了と対になっているため、open のまま
--     参照されていない行はトリガー作成行ではあり得ず、直接
--     作成＝standalone と消去法で証明できる。
-- (c) 順位の待避（waiting_queue_holds）の作成時刻と、依頼の
--     作成時刻の関係。待避は案件が対応待ちへ入る書き込みの
--     中で作られ、そのとき案件が参照していた依頼IDを記録す
--     る（migration 0040）。トリガー作成行はその書き込みで
--     生まれるため、作成時刻は待避の作成時刻（秒精度）と同
--     一ウィンドウ（±1000ms）に入る。逆に、引き継がれた単
--     独依頼は入場より前に作られているため、待避の作成時刻
--     は依頼の作成時刻より明確に（1000msを超えて）後になる。
--     待避の request_id がその行を指している場合だけを証拠
--     とする（待避が別の入場サイクルのものなら証拠にしな
--     い）。
--
-- 既知の限界：対応待ちへ入った時点で進められるサブタスクが
-- 残っていた案件は入場時に待避が作られず、後でサブタスクの
-- 完了を契機に待避が作られる。その待避の作成時刻はトリガー
-- 作成行の出生より明確に後になるため、(c) の後段だけを見る
-- と直接作成の引き継ぎに見える。この形は (a)(b) でも判別で
-- きないため、 migration のコメントに限界として明記し、実
-- データで疑わしい場合は棚卸し側の個別判定で扱う。
--
-- なお 0070／0071 が既に適用された DB では、両 migration が
-- 上書きした answer_mode 自体は復元できない。0072 は
-- answer_mode 以外の列と待避（0070／0071 が触っていない作成
-- 経路の情報）から再判定するため、(a)〜(c) の証拠が残る行は
-- 正しい方式に戻る。証拠の残らない行は上記のとおり棚卸しへ
-- 回す。

-- (a) 直接作成だけが書く属性を持つ open 行は standalone。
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
-- (b) 案件から参照されていない open 行は standalone
-- （トリガー作成行は open の間は必ず参照される）。
UPDATE waiting_requests SET answer_mode = 'standalone'
WHERE state = 'open'
  AND NOT EXISTS (
    SELECT 1 FROM items
    WHERE items.id = waiting_requests.item_id
      AND items.waiting_request_id = waiting_requests.request_id
  );
--> statement-breakpoint
-- (c-1) 参照されている属性なしの open 行で、待避の作成時刻が
-- 出生と同一ウィンドウ（±1000ms）に入る行は、入場の書き込み
-- で生まれたトリガー作成行＝legacy。
UPDATE waiting_requests SET answer_mode = 'legacy'
WHERE state = 'open'
  AND instruction IS NULL
  AND target_label IS NULL
  AND target_version IS NULL
  AND prerequisites IS NULL
  AND done_criteria IS NULL
  AND target_subtask_id IS NULL
  AND source_operation_id IS NULL
  AND EXISTS (
    SELECT 1 FROM items
    WHERE items.id = waiting_requests.item_id
      AND items.waiting_request_id = waiting_requests.request_id
  )
  AND EXISTS (
    SELECT 1 FROM waiting_queue_holds h
    WHERE h.item_id = waiting_requests.item_id
      AND h.request_id = waiting_requests.request_id
      AND h.created_at BETWEEN waiting_requests.created_at - 1000
                           AND waiting_requests.created_at + 1000
  );
--> statement-breakpoint
-- (c-2) 参照されている属性なしの open 行で、待避の作成時刻が
-- 依頼の作成時刻より明確に（1000msを超えて）後にある行は、
-- 入場より前に作られていた直接作成の引き継ぎ＝standalone。
UPDATE waiting_requests SET answer_mode = 'standalone'
WHERE state = 'open'
  AND instruction IS NULL
  AND target_label IS NULL
  AND target_version IS NULL
  AND prerequisites IS NULL
  AND done_criteria IS NULL
  AND target_subtask_id IS NULL
  AND source_operation_id IS NULL
  AND EXISTS (
    SELECT 1 FROM items
    WHERE items.id = waiting_requests.item_id
      AND items.waiting_request_id = waiting_requests.request_id
  )
  AND EXISTS (
    SELECT 1 FROM waiting_queue_holds h
    WHERE h.item_id = waiting_requests.item_id
      AND h.request_id = waiting_requests.request_id
      AND h.created_at > waiting_requests.created_at + 1000
  );
--> statement-breakpoint
-- 個別判定の記録テーブルを用意する。証拠が無くこの migration
-- が書き換えなかった曖昧な open 依頼は、
-- listAmbiguousWaitingRequestModes で棚卸しし、個別に判定し
-- た結果を setWaitingRequestAnswerMode が answer_mode へ反
-- 映すると同時にこのテーブルへ記録する。棚卸しはこの記録が
-- ある依頼を「判定済み」として除外する（証拠ベースの条件だ
-- けでは、判定後も条件に一致し続けて棚卸しに残ってしまう
-- ため）。
CREATE TABLE IF NOT EXISTS waiting_request_mode_judgments (
  request_id text PRIMARY KEY,
  answer_mode text NOT NULL,
  judged_at integer NOT NULL
);
