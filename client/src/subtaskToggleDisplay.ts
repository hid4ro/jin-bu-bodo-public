// サブタスク欄の「サブタスクを隠す」下部トグルの表示条件（純粋
// 関数。bun test で検証）。
// 2026-11-23、item 207 の実機確認スクショでの本人指摘（subtask
// 1320）：案件カードのサブタスク欄は、リストの上（結果報告の
// 下）と下（リストの末尾）の両方に「サブタスクを隠す」ボタンが
// 無条件に出て、サブタスク1件でも「隠す」が2つ並んで見えた。
// 本人指示「10件以上なかったら一個でいい」を受け、成果物ファイ
// ルの下部トグル（subtask 1218、itemFilesDisplay.ts）と全く同
// じ扱いに揃える：
// - 上のトグルは常時出す（畳む操作の置き場所は従来どおり）。
// - 下のトグルは、サブタスクが多い時だけ追加で出す。
// 閾値は完了サブタスク側の DONE_COLLAPSE_THRESHOLD（App.tsx、
// 完了が10件以上で畳みトグルを出す）と同値の10件で、数える対象
// はサブタスクの総数（畳み対象そのもの）。

export const SUBTASK_BOTTOM_TOGGLE_THRESHOLD = 10;

export function showsBottomSubtaskHideToggle(subtaskCount: number): boolean {
  return subtaskCount >= SUBTASK_BOTTOM_TOGGLE_THRESHOLD;
}
