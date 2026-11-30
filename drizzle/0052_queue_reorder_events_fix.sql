-- 手動の並べ替えの学習・第1段階の修正（item 139 subtask 1004、
-- 2026-11-22、Codex先生の subtask 963 完成品レビュー指摘の修正）：
--
-- 高：順位だけが確定し、履歴が失われるか別の操作の結果を拾う。
-- 3つの手動並べ替え経路は、順位を保存してから現在順位と案件属性を
-- 読み直し、別の文で履歴を挿入していた。履歴の挿入に失敗すると
-- 利用者には操作失敗が返る一方で順位は変更済みになり、再送しても
-- 順位がすでに変わっているため元の履歴は復元されなかった。保存と
-- 読み直しの間に別の並べ替えが確定すると、先の操作が後の順位を
-- 記録したり、元の順位に戻っていれば記録を省いたりもした。処方に
-- 従い、順位保存とイベント挿入を同じトランザクションで確定させ、
-- イベントは保存に使った変更前後の順序から作る。操作IDを一意に
-- 保存し（operation_id UNIQUE）、応答が失われて再送された場合も
-- 同じ操作は1イベントだけが残る（再送は記録済みのイベントを返して
-- 成功扱いにする）。
--
-- 中1：欠番を詰めながら移動すると、追い越した案件を取りこぼす。
-- 例：Aが1位、Xが2位、Bが10位の状態でXをBの下に移すと、詰め直し
-- 後はAが1位、Bが2位、Xが3位。旧コードは変更前の順位が2より大きく
-- 3以下の案件を探すため、Bを記録しなかった。処方に従い、比較相手
-- は保存前後で対象との相対順が逆転した案件IDから求める（列は変更
-- しない。overtaken_item_ids の意味を「順位範囲」から「相対順の
-- 逆転」に変える）。
--
-- 中2：後から集計したい属性の一部が履歴に残らない。依頼元は常に
-- NULL、ブロック理由は件数だけ、依存関係は確認サブタスク件数だけ
-- だった。処方に従い、既存の構造化分類から取得できる理由は、操作
-- 時点の理由別件数として保存する（blocked_reason_counts／
-- future_reason_counts。classifySubtaskAvailability の reason 別）。
-- 依頼元や明示的な依存関係は取得元が未整備のため、requester の
-- NULL は「不明・未収集」とする（「依頼元なし」ではない）。その
-- 属性を使う集計はデータが揃ってから有効にする（第2段階以降）。

ALTER TABLE queue_reorder_events ADD COLUMN operation_id TEXT;
--> statement-breakpoint

ALTER TABLE queue_reorder_events ADD COLUMN blocked_reason_counts TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint

ALTER TABLE queue_reorder_events ADD COLUMN future_reason_counts TEXT NOT NULL DEFAULT '{}';
--> statement-breakpoint

CREATE UNIQUE INDEX queue_reorder_events_operation_id_idx ON queue_reorder_events(operation_id);
