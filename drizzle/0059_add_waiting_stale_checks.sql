-- 対応待ち判定リファイン実装3（item 139 subtask 973、2026-11-22、
-- Codexの設計：codex_waiting_refine_20261122.md §3）：
-- 陳腐化候補の「再通知の抑制」を、監視（cron queue-idle-watchdog
-- 手順0.5）の状態ファイルへの手書き記録から、ボード側のデータで
-- 仕組み化する。
--
-- 陳腐化候補は2種類ある。(1) 対応待ちの確認依頼そのもの
-- （waiting_requests の open レコード）、(2) 依頼レコードを持たない
-- オーナー担当の未完了サブタスク（打ち合わせ・試験など、予定を過ぎても
-- 未完了で残っているもの）。候補の同一性は candidate_key で表す：
-- 依頼は "request:<request_id>"、サブタスクは "subtask:<subtask_id>"。
-- request_id とサブタスクIDはどちらも再発行されないため、キーが
-- 別の候補に再利用されることはない。
--
-- レコード1件＝「その候補について本人へ確認を出した」という記録で、
-- 次を持つ：
-- - evidence_fingerprint：確認時点の根拠の指紋（候補の根拠になった
--   材料——予定日時・案件の報告や状態メモ・対象サブタスクの状態
--   など——の要約文字列。監視側が組み立てて渡す）。現在の根拠の
--   指紋がこれと違えば「新しい根拠が出た」として再評価する。
-- - confirmed_at：本人へ確認を出した時刻。
-- - next_check_at：次に確認してよい時刻（通常は confirmed_at +
--   抑制時間。既定24時間）。この時刻に達したら、根拠が同じでも
--   再評価する。
-- - state："confirmed"（確認済み・抑制の対象）／"resolved"（候補が
--   消えた・完了した等で監視側が閉じた。抑制には使わない）。
--
-- 再評価の判定（新しい根拠が出た時だけ再評価し、それ以外は次回
-- 確認時刻まで挙げない）は evaluateStaleCandidates アクションが
-- このテーブルを正として行う。監視は状態ファイルに候補キーと
-- 確認日時を手書きしなくてよくなる。

CREATE TABLE waiting_stale_checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  candidate_key TEXT NOT NULL UNIQUE,
  item_id INTEGER NOT NULL,
  subtask_id INTEGER,
  request_id TEXT,
  evidence_fingerprint TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'confirmed',
  confirmed_at INTEGER,
  next_check_at INTEGER,
  resolved_at INTEGER,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX waiting_stale_checks_item_idx ON waiting_stale_checks (item_id);
