// subtask 1863（2026-11-29 本人指摘「今は下部タブの「概要」からしか
// 戻れず、タブ廃止後は袋小路になる」）の回帰テスト。
//
//
// 1859 作業ツリーでは戻る導線をビュー自体（WaitingView）が持つ形
// だったが、稼働版では対応待ちタブがインラインの section に
// 作り替えられていた（段5、WaitingBulkActions の操作シート移設）
// ため、移植先では「タブの先頭に InboxBackButton を置く」形
// （予定・検証・一覧タブと同じタブ側配線）で受け入れ条件を満たす。
//
// 受け入れ条件：
// - 対応待ちビュー（確認タブ）の画面自体に、検証・一覧タブと同じ
// 「← 概要へ戻る」導線がある（下部タブの「概要」だけに頼らない）。
// - 戻るボタンはバナー・見出しより前（画面の先頭）にある。
// - 対応待ちの中身（バナー・見出し・まとめてコピー・一覧）は残る。
// - 概要タブの確認依頼スロット（先頭3件の WaitingList、タブ集約
// T1・subtask 1975 で先頭1件から3件へ変更）には影響しない。
import { describe, expect, test} from "bun:test";
import { readFileSync} from "node:fs";
import { join} from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const otherScreensSource = readFileSync(
join(srcDir, "inbox", "OtherScreens.tsx"),
"utf8",
);

function blockOf(source: string, startMarker: string, endMarker: string) {
const start = source.indexOf(startMarker);
const end = source.indexOf(endMarker, start);
expect(start).toBeGreaterThanOrEqual(0);
expect(end).toBeGreaterThan(start);
return source.slice(start, end);
}

// 確認タブの戻るボタン（独立ブロック）から section の終わりまで。
const confirmTabBlock = blockOf(
appSource,
'{tab === "確認" && itemsQuery.data && (',
'{tab === "一覧" && itemsQuery.data && (',
);

describe("対応待ちビューの戻る導線（subtask 1863）", () => {
test("確認タブの先頭に概要へ戻るボタンがある", () => {
expect(confirmTabBlock).toContain(
'<InboxBackButton onBack={() => setTab("概要")} />',
);
expect(confirmTabBlock).toContain(
'<section aria-label="対応待ちの確認"',
);
});

test("戻るボタンはバナー・件数表示より前（画面の先頭）にある", () => {
const backIdx = confirmTabBlock.indexOf("<InboxBackButton");
const bannerIdx = confirmTabBlock.indexOf(
"<PendingWaitingBannerDisplay />",
);
// 【見出し整理・subtask 2005／2007、2026-11-30 本人訂正】
// 「対応待ち」の見出し文字は付けないため、見出しの代わりに
// 件数表示（{waitingItems.length}）の位置で順序を確認する。
const headingIdx = confirmTabBlock.indexOf("{waitingItems.length}");
expect(backIdx).toBeGreaterThanOrEqual(0);
expect(bannerIdx).toBeGreaterThan(backIdx);
expect(headingIdx).toBeGreaterThan(backIdx);
});

test("戻る導線は検証・一覧タブと同じ「← 概要へ戻る」", () => {
expect(otherScreensSource).toContain('aria-label="概要へ戻る"');
// 矢印は SVG（ArrowLeftIcon）で、文言は「概要へ戻る」。
    expect(otherScreensSource).toContain("<ArrowLeftIcon");
    expect(otherScreensSource).toContain("概要へ戻る");
// App.tsx 側でも予定・検証・一覧タブが同じボタンを使っていること。
expect(appSource).toContain(
'<InboxBackButton onBack={() => setTab("概要")} />',
);
});

test("対応待ちの中身（バナー・見出し・まとめてコピー・一覧）は残る", () => {
expect(confirmTabBlock).toContain("<PendingWaitingBannerDisplay />");
expect(confirmTabBlock).toContain("対応待ち");
expect(confirmTabBlock).toContain("<WaitingBulkActions");
expect(confirmTabBlock).toContain("<WaitingList");
    // まとめてコピーの中身は WaitingBulkActions が
    // waitingCheckTextSummary で組み立てる。
    expect(appSource).toContain("waitingCheckTextSummary(items, now)");
});

test("概要タブの確認依頼スロット（先頭3件）には影響しない", () => {
expect(appSource).toContain(
"items={waitingItems.slice(0, 3)}",
);
});
});
