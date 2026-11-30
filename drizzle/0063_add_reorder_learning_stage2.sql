-- 手動の並べ替えの学習・第2段階（集計）（item 139 subtask 1048、
-- 2026-11-22、Codex先生の相談4・相談5（codex_queue_refine_
-- 20261122.md）と stage2/3 相談（codex_stage23_waitingrecheck_
-- consult_20261122.md）の設計）：
--
-- 第2段階は「根拠を見て訂正できる集計」。集計そのものは読み取り
-- （getReorderLearning）が queue_reorder_events から都度計算し、
-- 集計テーブルは作らない。本人の訂正だけを別テーブル
-- （queue_reorder_corrections）に保存する。訂正は2種類を区別する：
-- - 操作単位の除外（event_exclusion）：特定の移動操作を学習対象
--   から外す。集計（有効操作数・傾向）から除かれる。行を消せば復元。
-- - 傾向単位の「提案に使わない」（tendency_disabled）：カテゴリ
--   単位で、その傾向を stage3 の提案に使わない指定。集計の票数
--   自体は変えない（除外とは扱いが違う）。
-- - 傾向の説明の書き換え（tendency_note）：カテゴリ単位で、本人が
--   傾向の説明文を付け替える。票数も提案可否も変えない。
--
-- あわせて、相手との比較（追い越した相手のカテゴリ集計）のため、
-- 新規イベントから相手側の属性を保存する列を足す：
-- - overtaken_categories：追い越した案件の移動時点のカテゴリの
--   配列（JSON文字列、overtaken_item_ids と同じ並び）。0063 以前
--   の既存行は NULL のまま残し、「属性不明」として集計で区別する
--   （stage2/3 相談の処方：既存分は属性不明扱い）。
--
-- 段階ゲート（有効操作数＝全イベント数−除外数）：
-- 0〜29回は「学習中」（集計を表示しない）、30回から集計を表示、
-- 50回から stage3 の提案が可能になる。ゲート判定は読み取り側
-- （server/src/reorderLearning.ts）が行い、この migration は
-- 保存の器だけを用意する。stage3 の提案・自動適用はここに含めない。

ALTER TABLE queue_reorder_events ADD COLUMN overtaken_categories TEXT;
--> statement-breakpoint

CREATE TABLE queue_reorder_corrections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  event_id INTEGER,
  tendency_key TEXT,
  note TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint

CREATE UNIQUE INDEX queue_reorder_corrections_event_idx
  ON queue_reorder_corrections(kind, event_id)
  WHERE event_id IS NOT NULL;
--> statement-breakpoint

CREATE UNIQUE INDEX queue_reorder_corrections_tendency_idx
  ON queue_reorder_corrections(kind, tendency_key)
  WHERE tendency_key IS NOT NULL;
