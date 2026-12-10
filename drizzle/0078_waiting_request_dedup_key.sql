-- 第1ゲーム最終仕様 項目2＋論点A（item 139 subtask 2146 フェーズ1、
-- 2026-12-02）：登録窓口（createWaitingRequest）の冪等キー。
--
-- waiting_requests に dedup_key を足す。キーは発生経路によらない
-- 識別子（案件ID・成果物ID・対象バージョン・アクション種別を基本
-- とし、再確認が正当に必要な場合は試行番号などで別依頼として識別
-- する）を呼び出し側が組み立てて渡す。未解決（open）の間だけ一意
-- とし、解決・終了した依頼のキーは再利用できる（正当な再確認を
-- 同じキーで別依頼として作り直すことは妨げない）。
--
-- 同じキーの open 依頼への再登録は、createWaitingRequest が新規
-- 作成せず既存IDを返し、未入力項目の補完だけを行う（論点A：先に
-- 作られた既存IDを絶対に維持し、IDの差し替えは禁止。意味を決める
-- 項目＝対象バージョン・確認対象などは後から来た情報で上書き
-- しない）。この部分ユニークインデックスが、その判定の裏側で
-- 「同じキーの open は最大1件」を DB でも保証する。
--
-- 従来経路（ステータス遷移のトリガー作成）・再確認登録
-- （registerWaitingRecheck）の依頼は dedup_key を持たない（NULL）。
-- NULL は一意の対象外で、従来の動きは変えない。dedup の適用範囲
-- は直接作成の経路だけ（フェーズ1）。
ALTER TABLE `waiting_requests` ADD COLUMN `dedup_key` text;
--> statement-breakpoint
CREATE UNIQUE INDEX waiting_requests_open_dedup_key_unique
ON waiting_requests (dedup_key) WHERE state = 'open' AND dedup_key IS NOT NULL;
