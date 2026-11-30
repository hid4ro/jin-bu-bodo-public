-- 応答方式を依頼レコード自身に保持する（item 139 subtask 1267、
-- 2026-11-23、Codex先生の再レビュー指摘1・高）：
--
-- これまで「済み」「やり直し」の応答方式（legacy＝案件全体の確認
-- を完了する従来経路／standalone＝ひもづけた対象だけを完了する
-- 単独依頼）は、応答時の案件ステータスで決めていた。ところが
-- subtask 1263 で、単独依頼を引き継いで対応待ちへ移すように
-- なったため、確認Aだけにひもづいた単独依頼へ「済」を押すと、
-- 案件が対応待ちになっているせいで legacy と判定され、単独Bまで
-- 完了してしまった。
--
-- 対処：waiting_requests に answer_mode 列（'legacy' /
-- 'standalone'）を持たせ、作成経路ごとに記録する。応答時の判定
-- はこの列を読み、案件のステータスでは決めない。
-- - createWaitingRequest / registerWaitingRecheck が直接作る行は
--   'standalone'（TS 側で指定する）。
-- - ステータス遷移でトリガーが作る行（従来経路）は、トリガーの
--   INSERT が answer_mode を指定しないため、列の DEFAULT である
--   'legacy' になる。トリガーの作り直しは不要（0056 を単体で
--   適用するテストと衝突しない）。
-- - 0069 より前の行は、列の追加時に DEFAULT の 'legacy' で埋ま
--   る。判別できるものだけ下で 'standalone' へ直す：
--   (a) 対象サブタスクをひもづけた行は単独依頼だけが作るため
--       'standalone'。
--   (b) 指示文を持つ行は直接作成された単独依頼のため
--       'standalone'（トリガー作成行は指示文を持たない）。
-- 読み取り時は NULL の行だけ従来どおり案件のステータスで決める
-- （後方互換のフォールバック。0069 の適用後は NULL の行は生まれ
-- ないが、安全網として残す）。

ALTER TABLE waiting_requests ADD COLUMN answer_mode TEXT NOT NULL DEFAULT 'legacy';
--> statement-breakpoint
UPDATE waiting_requests SET answer_mode = 'standalone'
WHERE target_subtask_id IS NOT NULL;
--> statement-breakpoint
UPDATE waiting_requests SET answer_mode = 'standalone'
WHERE instruction IS NOT NULL;
