-- 応答方式の埋め戻しの是正（item 139 subtask 1281、
-- 2026-11-23、Codexの再々々レビュー指摘・高）：
--
-- migration 0070 の埋め戻しには2つの穴があった。
-- (a) 案件が参照する依頼を無条件で legacy へ戻すため、0069
--     適用後に単独依頼を引き継いだデータ（answer_mode に
--     'standalone' と記録済みの行）まで上書きしてしまった。
--     次に「済」を押すと、ひもづいた対象以外の確認サブタスク
--     まで完了し得る。
-- (b) 属性プロファイルでの特定は、0056 の部分ユニークイン
--     デックス（open は案件ごとに最大1件）だけを根拠にして
--     いたが、この制約は「親の参照先が閉じていて、別の単独
--     依頼だけが open」という状態も満たす。その単独依頼が
--     プロファイルに一致すると legacy へ誤分類された。
--
-- 是正の方針（Codexの指示）：依頼の作成経路を確認できる情報を
-- 優先し、親の参照やタイムスタンプの形だけで、案件全体を
-- 完了する方式（legacy）へ切り替えない。0071 では埋め戻しを
-- やり直し、legacy へ戻すのは「トリガー作成行であることが
-- 作成経路の情報から確認できる行」だけに限る：
-- - 直接作成の経路（createWaitingRequest／
--   registerWaitingRecheck）だけが書く属性（instruction／
--   target_label／target_version／prerequisites／
--   done_criteria／target_subtask_id／source_operation_id）
--   を1つでも持つ行は standalone。どのトリガー生成
--   （0046／0055／0056）もこれらの列は書かないため、これは
--   作成経路そのものの証拠であり、親に参照されていても
--   （引き継ぎ済みの単独依頼でも）standalone を維持する。
-- - トリガー作成行は「掲載済みで生まれる」ため、published_at
--   が NULL の行は直接作成（未掲載のまま作られた行）で
--   standalone。また掲載が作成より後（published_at <>
--   created_at）の行も、掲載し直しが起きるのは直接作成の
--   経路だけなので standalone。
-- - 残る曖昧な行（属性なし・published_at = created_at =
--   updated_at）は、案件が現在参照している行だけを legacy
--   とする。トリガー作成行は生まれた時点で必ず親に参照
--   され、参照が外れるのは行が closed／resolved になるとき
--   だけ（0056 の差し替えトリガーが他の open を閉じる）た
--   め、open なのに参照されていない行はトリガー作成行では
--   あり得ず、(b) の誤分類は起きない。逆に、属性のない単独
--   依頼を掲載済みで作って引き継いだ行は、この最後の条件で
--   legacy になり得る（作成経路を確認できる情報が残って
--   いない行の限界として受容する。属性を持つ通常の単独
--   依頼は上の条件で standalone が保たれる）。
-- - 解決／終了済みの行の answer_mode は応答判定に使われな
--   い（読まれるのは open の行だけ）ため、履歴行の分類は
--   上の規則の結果に従う。
--
-- なお 0070 が既に適用された DB では、0070 が上書きした
-- answer_mode 自体は復元できない。0071 は answer_mode 以外
-- の列（0070 が触っていない作成経路の情報）から再判定する
-- ため、属性を持つ引き継ぎ済み単独依頼は standalone に戻る。

UPDATE waiting_requests SET answer_mode = 'standalone';
--> statement-breakpoint
UPDATE waiting_requests SET answer_mode = 'legacy'
WHERE instruction IS NULL
  AND target_label IS NULL
  AND target_version IS NULL
  AND prerequisites IS NULL
  AND done_criteria IS NULL
  AND target_subtask_id IS NULL
  AND source_operation_id IS NULL
  AND published_at IS NOT NULL
  AND published_at = created_at
  AND created_at = updated_at
  AND EXISTS (
    SELECT 1 FROM items
    WHERE items.id = waiting_requests.item_id
      AND items.waiting_request_id = waiting_requests.request_id
  );
