// 「最近の動き」の回帰テスト。
//
// 旧 subtask
// 1766 の「1枚のシート＋3段構造」は廃止し、背景に直接並べる
// タイムラインにした：
// - 左44pxの列に等幅時刻（HH:MM）を出し、列の右端に細い縦線を
// 敷く。右に実施内容14px（最大2行、行タップで全文）。
// - 時刻は1回だけ出す。旧行は relativeAgo（「今日 11:43」を
// 含む）と timeLabel の併記で「今日 11:43 11:43」と二重に
// 出ていた（統合案 §6 の必須検証で解消を確認）。
// - 種類は形＋文字で区別する：完了＝塗りの丸＋「完了」、更新＝
// 中抜きの丸＋「更新」。色だけに頼らない。
// - 連続する同一案件は案件名を12px補足でラン先頭の1回だけ出す
// （時系列で連続した場合のみ。離れたログはまとめない）。
// - 直近24時間分は全部残し、初期表示（5件）を超える分は
// 「ほか○件」で開く。
// - 表示に必要な案件名・完了／更新の区別はサーバーが
// recent_entries に item_title／action として載せる
// （クライアント側で context の文字列を分解しない）。
import { describe, expect, test} from "bun:test";
import { readFileSync} from "node:fs";

describe("最近の動きの行（subtask 1999：背景直置きタイムライン）", () => {
const app = readFileSync(`${import.meta.dir}/../App.tsx`, "utf8");
const actions = readFileSync(
`${import.meta.dir}/../../../server/src/actions.ts`,
"utf8",
);
const demo = readFileSync(`${import.meta.dir}/../demoData.ts`, "utf8");

test("巨大な背景カード（シート）は廃止し、面のクラスを持たない", () => {
expect(app).toContain("function RecentActivityRow({");
expect(app).toContain("function RecentActivity({");
expect(app).not.toContain(
"divide-y divide-[var(--border)] rounded-[var(--radius-md)] bg-[var(--surface)] px-4 py-1 shadow-[var(--sheet-shadow)]",
);
});

test("左44pxの列に等幅時刻、右端に細い縦線を敷く", () => {
expect(app).toContain("w-11 shrink-0");
expect(app).toContain("left-[43px] top-3 w-px bg-[var(--border)]");
expect(app).toContain("tabular-nums");
});

test("時刻は HH:MM を1回だけ出す（二重表示の解消）", () => {
expect(app).toContain("{timeLabel(atIso)}");
// 旧形（「今日 11:43 11:43」の原因）は残っていない。
expect(app).not.toContain("{relativeAgo(atIso, now)} {timeLabel(atIso)}");
});

test("実施内容は初期2行で省略し、行タップで全文になる", () => {
expect(app).toContain(
"whitespace-pre-wrap text-sm font-medium leading-relaxed text-[var(--text)] [overflow-wrap:anywhere]${expanded ? \"\" : \" line-clamp-2\"}",
);
expect(app).toContain("aria-expanded={expanded}");
expect(app).toContain("全文で見る");
});

test("種類は形＋「完了」「更新」の文字で区別する", () => {
expect(app).toContain('entry.action === "subtask-done"');
expect(app).toContain('done ? "完了" : "更新"');
// 更新は中抜き（border）の丸、完了は塗りの丸。
expect(app).toContain("rounded-full border-2 border-[var(--text)]");
});

test("連続する同一案件は案件名をラン先頭の1回だけ出す", () => {
expect(app).toContain("showItemName");
expect(app).toContain("visible[i - 1]?.item_id !== e.item_id");
expect(app).toContain("{entry.item_title}");
// 実施内容はサブタスク名／案件行は context。
expect(app).toContain("const content = isSub ? entry.title : entry.context;");
});

test("初期表示を超える分は「ほか○件」で開く", () => {
expect(app).toContain("RECENT_VISIBLE_COUNT = 5");
expect(app).toContain("ほか{hiddenCount}件");
expect(app).toContain("recent.slice(0, RECENT_VISIBLE_COUNT)");
});

test("サーバーは recent_entries に item_title／action を載せる", () => {
expect(actions).toContain("item_title: z.string(),");
expect(actions).toContain(
"action: z.enum([\"subtask-done\", \"subtask-update\", \"item-update\"]),",
);
expect(actions).toContain(
"action: s.done !== 0 ? \"subtask-done\" : \"subtask-update\",",
);
expect(actions).toContain(
"action: \"item-update\",",
);
});

test("デモデータの recent_entries も新フィールドを持つ", () => {
expect(demo).toContain("item_title: \"サンプル記事の仕上げ\",");
expect(demo).toContain("action: \"subtask-update\",");
expect(demo).toContain("action: \"subtask-done\",");
});
});
