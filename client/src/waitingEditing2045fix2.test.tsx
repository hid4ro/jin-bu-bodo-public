// 対応待ちの編集中ピンと質問フォームの退行修正
// （item 69 subtask 2045 fix2、Claudeレビュー指摘2・3・4と
// 細かい点(a)(b)(c)）。
//
// Claudeが公開リポジトリのコミット b789b1a を読んで出した指摘：
// - 指摘2一覧カードで回答を送るとカードが固まる：送信成功後も
// 入力値が残るためピンが外れず、依頼が解決しても部品が消えない。
// → 送信成功時に明示的にピンを外し、入力も空に戻す。
// - 指摘3カードを畳むと回答の下書きが消える：フォーム内の
// state だけなのに展開中しかフォームを描かない分岐のため、畳むと
// 入力が全部消える（旧シート版は閉じても保持していたため退行）。
// → フォームをマウントしたままティーザー表示へ切り替える方針。
// 下書きの永続化（リロード越し）は従来の質問フォームに無い仕様で
// 今回の指摘範囲外のため、ストアへの持ち上げはしない。畳んだまま
// ピンが残り続けるのを避けるため、畳んだときはピンを外す。
// - 指摘4共有ピンが2つの部品で奪い合いになる：持ち主ごとの
// キー（WaitingResponseActions の useId）＋参照カウントにし、
// 自分が立てたピンだけ外す形にする。
// - 細かい点(a) 回答ボタンが buttonsDisabled を見ていない → fix1 で
// 対応済み（送信ボタンの disabled に buttonsDisabled を含めた）。
// ここでは描画で担保する。
// - 細かい点(b) next_step 分岐に defaultOpen が無い → request 分岐と
// 同じく依頼があるときは既定で開く。【item 69 subtask 2091、
// 2026-12-01 本人指示で上書き】この「依頼があれば既定で開く」は
// 廃止され、初期表示は subtask 2007 のルール（5項目以下は全開、
// 6項目以上は畳む。依頼の有無では変えない）へ復帰した。下の
// (b) の検証は新仕様に合わせて書き換えてある。
// - 細かい点(c) 同じ案件の応答カードが2つ出ると done-comment-… や
// アンカーIDが重複する → 呼び出し側固有の接尾辞を付け、一覧側の
// アンカー id は付けない（行き先は詳細側だけ）。
//
// 描画は既存の流儀どおり renderToStaticMarkup で行う。クリックや
// 入力の操作そのものはこのハーネスでは再現できないため、操作の
// 前後で変わる「描画される部品の有無」と、操作の前提になる
// ストア／純関数の挙動で固定する。
import { describe, expect, test} from "bun:test";
import { renderToStaticMarkup} from "react-dom/server";
import { createElement} from "react";
import { readFileSync} from "node:fs";
import { join} from "node:path";
import { QueryClientProvider} from "@tanstack/react-query";
import { spaceQueryClient} from "@hatch/space-sdk/client";
import {
ItemCard,
QueueDetail,
waitingResolvedKeepCandidates,
} from "./App";
import type { SummaryItem} from "./App";
import {
setWaitingEditing,
useWaitingEditingIds,
} from "./waitingEditingStore";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

const NOW = new Date("2026-11-28T01:00:00+09:00");

function makeRequest(
  overrides: object = {},
): NonNullable<SummaryItem["waiting_request"]> {
return {
request_id: "req-2045-fix2",
kind: "standalone",
state: "open",
created_at: "2026-11-28T00:00:00",
source_operation_id: null,
published_at: "2026-11-28T00:00:00",
published: true,
target_version: "v1",
instruction: "これでいいか確認してほしい",
instruction_auto: false,
answer_mode: "standalone",
target_subtask_id: null,
target_label: null,
prerequisites: null,
done_criteria: null,
questions: [
{ text: "どちらがいい？", options: ["A案", "B案"], allow_free_text: true},
{ text: "自由記述でどうぞ", options: [], allow_free_text: true},
],
answers: null,
...overrides,
};
}

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
const item = {
id: 78,
category: "UI改修",
title: "進捗ボード UI改善",
status: "対応待ち",
waiting_request_id: "req-2045-fix2",
waiting_request: makeRequest(),
waiting_listed: true,
waiting_lifecycle: {
stage: "awaiting_response",
request_id: "req-2045-fix2",
kind: "standalone",
created_at: "2026-11-28T00:00:00",
resolved_at: null,
resolved_kind: null,
resolved_operation_id: null,
},
work_availability: null,
queue_excluded: false,
queue_cleanup_candidate: false,
queue_cleanup_hold: false,
permanent_mission: false,
homework_default: false,
priority: "中",
rank: 1,
rank_locked: false,
rank_restore_pending: false,
status_note: null,
deliverable_label: null,
deliverable_url: null,
next_step:
"実機で表示を確認する\n1. 問題なければOK\nOKなら「済」を押してください",
report: null,
report_updated_at: null,
people: "Muse サブエージェント 1",
deadline: null,
start_at: null,
end_at: null,
est_start_at: null,
est_end_at: null,
updated_at: "2026-11-28T00:30:00",
content_updated_at: "2026-11-28T00:00:00",
subtasks: [],
files: [],
subtask_count: 0,
subtask_done_count: 0,
has_report: false,
live_subtasks: [],
sub_range_start: null,
};
return {...item,...overrides} as unknown as SummaryItem;
}

function renderItemCard(item: SummaryItem, extra: object = {}) {
return renderToStaticMarkup(
createElement(
QueryClientProvider,
{ client: spaceQueryClient},
createElement(ItemCard, {
item,
now: NOW,
onEdit: () => {},
activityMap: new Map(),
...extra,
}),
),
);
}

function renderQueueDetail(item: SummaryItem) {
return renderToStaticMarkup(
createElement(
QueryClientProvider,
{ client: spaceQueryClient},
createElement(QueueDetail, {
item,
now: NOW,
onEdit: () => {},
}),
),
);
}

// ピンの有無を描画で読むための探り部品。
function EditingProbe({ itemId}: { itemId: number}) {
const ids = useWaitingEditingIds();
return createElement("span", null, ids.has(itemId)? "pinned": "free");
}

function probeHtml(itemId: number) {
return renderToStaticMarkup(createElement(EditingProbe, { itemId}));
}

// aria-label で特定したボタンのタグに disabled があるか。
function buttonTagHasDisabled(html: string, labelFragment: string) {
const at = html.indexOf(labelFragment);
expect(at).toBeGreaterThanOrEqual(0);
const close = html.indexOf(">", at);
expect(close).toBeGreaterThan(at);
return html.slice(at, close).includes("disabled");
}

describe("指摘4：ピンは持ち主ごとに数える（waitingEditingStore）", () => {
test("一覧が立てたピンは、詳細の false では外れない", () => {
const id = 9101;
setWaitingEditing("list-9101", id, true);
expect(probeHtml(id)).toContain("pinned");
// 詳細側フォームの初回 effect（入力なし → false 相当）。
setWaitingEditing("detail-9101", id, false);
expect(probeHtml(id)).toContain("pinned");
// 詳細を閉じたときのクリーンアップ。
setWaitingEditing("detail-9101", id, false);
expect(probeHtml(id)).toContain("pinned");
setWaitingEditing("list-9101", id, false);
expect(probeHtml(id)).toContain("free");
});

test("両方の持ち主が外したときだけピンが消える", () => {
const id = 9102;
setWaitingEditing("list-9102", id, true);
setWaitingEditing("detail-9102", id, true);
expect(probeHtml(id)).toContain("pinned");
setWaitingEditing("list-9102", id, false);
expect(probeHtml(id)).toContain("pinned");
setWaitingEditing("detail-9102", id, false);
expect(probeHtml(id)).toContain("free");
});

test("同じ持ち主の重複した立て／外しは冪等", () => {
const id = 9103;
setWaitingEditing("list-9103", id, true);
setWaitingEditing("list-9103", id, true);
expect(probeHtml(id)).toContain("pinned");
setWaitingEditing("list-9103", id, false);
setWaitingEditing("list-9103", id, false);
expect(probeHtml(id)).toContain("free");
});
});

describe("指摘2：送信成功後にカードが消える仕組み", () => {
test("ピンが外れていれば、解決した行は応答済み保持の対象になる", () => {
const prev = [makeItem({ id: 9104})];
const fresh = makeItem({
id: 9104,
waiting_lifecycle: {
stage: "processing",
request_id: "req-2045-fix2",
kind: "standalone",
created_at: "2026-11-28T00:00:00",
resolved_at: null,
resolved_kind: null,
resolved_operation_id: null,
},
});
const candidates = waitingResolvedKeepCandidates(
prev,
new Map(),
new Map([[9104, fresh]]),
new Set(),
);
// ピンが外れている（＝送信成功で明示的に外した）ため、解決した
// 行は応答済みカードとして保持され、その後フェードアウトする。
expect(candidates.has(9104)).toBe(true);
});

test("ピンが残っている間は、解決した行も保持対象にならない", () => {
const prev = [makeItem({ id: 9105})];
const fresh = makeItem({
id: 9105,
waiting_lifecycle: {
stage: "processing",
request_id: "req-2045-fix2",
kind: "standalone",
created_at: "2026-11-28T00:00:00",
resolved_at: null,
resolved_kind: null,
resolved_operation_id: null,
},
});
const candidates = waitingResolvedKeepCandidates(
prev,
new Map(),
new Map([[9105, fresh]]),
new Set([9105]),
);
// ピンがある行は古い版のまま保持される（指摘2の「固まる」症状）。
expect(candidates.has(9105)).toBe(false);
});

test("送信成功時にピンを明示的に外す（ソース）", () => {
// submit() の成功直後に、入力のクリアとピンの明示解除がある。
expect(appSource).toContain("setSelections(questions.map(() => null));");
expect(appSource).toContain('setTexts(questions.map(() => ""));');
expect(appSource).toContain(
"if (!panelOpenRef.current) onEditingChange(item.id, false);",
);
});
});

describe("指摘3：畳んで開き直しても入力が残る（フォーム常駐）", () => {
test("畳んだカードでも質問フォームが描かれている", () => {
const item = makeItem();
const html = renderItemCard(item, {
compact: true,
expandedOverride: false,
onExpandedChange: () => {},
waitingResponse: { latestItem: item, onEditingChange: () => {}},
});
// ティーザー（質問数＋「回答する」）が出る。
expect(html).toContain("質問が2件あります");
expect(html).toContain("回答する");
// 旧版はここでフォームごと消えていた。fix2 ではフォームが
// マウントしたままのため、自由入力欄が描画に残る。
expect(html).toContain("q-free-78-0-");
expect(html).toContain("q-free-78-1-");
expect(html).toContain("どちらがいい？");
});

test("展開したカードではフォームと送信ボタンが出る", () => {
const item = makeItem();
const html = renderItemCard(item, {
compact: true,
expandedOverride: true,
onExpandedChange: () => {},
waitingResponse: { latestItem: item, onEditingChange: () => {}},
});
expect(html).toContain("どちらがいい？");
expect(html).toContain("回答して済みにする");
expect(html).toContain("q-free-78-0-");
});

test("畳んだときはピンを外す（ソース：expanded 条件）", () => {
// 【fix4】条件が「入力がある間」から「入力があるか差し替えのお知らせ
// が出ている間」へ広がったが、expanded が条件に入る点は不変。
// 畳んだ（expanded=false）ときはピンを立てず、else 側で外す。
expect(appSource).toContain(
"if (expanded && (hasAnyInput || requestReplaced))",
);
});
});

describe("指摘4(c)：一覧と詳細を同時に開いても id が重複しない", () => {
test("自由入力欄の id は一覧と詳細で異なる", () => {
const item = makeItem();
const listHtml = renderItemCard(item, {
compact: true,
expandedOverride: true,
onExpandedChange: () => {},
waitingResponse: { latestItem: item, onEditingChange: () => {}},
});
const detailHtml = renderQueueDetail(item);
const html = listHtml + detailHtml;
const q0 = [...html.matchAll(/id="q-free-78-0-([^"]+)"/g)].map(
(m) => m[1],
);
expect(q0.length).toBe(2);
expect(q0[0]).not.toBe(q0[1]);
const q1 = [...html.matchAll(/id="q-free-78-1-([^"]+)"/g)].map(
(m) => m[1],
);
expect(q1.length).toBe(2);
expect(q1[0]).not.toBe(q1[1]);
});

test("済み／やり直しコメント欄の id にも呼び出し側の接尾辞が付く（ソース）", () => {
expect(appSource).toContain(
"id={`done-comment-${item.id}-${instanceSuffix}`}",
);
expect(appSource).toContain(
"htmlFor={`done-comment-${item.id}-${instanceSuffix}`}",
);
expect(appSource).toContain(
"id={`redo-comment-${item.id}-${instanceSuffix}`}",
);
expect(appSource).toContain(
"htmlFor={`redo-comment-${item.id}-${instanceSuffix}`}",
);
});

test("確認依頼のアンカー id は詳細側だけが持つ", () => {
const item = makeItem();
const listHtml = renderItemCard(item, {
compact: true,
expandedOverride: true,
onExpandedChange: () => {},
waitingResponse: { latestItem: item, onEditingChange: () => {}},
});
const detailHtml = renderQueueDetail(item);
// 一覧側のラッパーにはアンカー id が無い。
expect(listHtml).not.toContain("item-detail-waiting-78");
// 詳細側に1回だけある（ジャンプの行き先）。
expect(
(detailHtml.match(/id="item-detail-waiting-78"/g)?? []).length,
).toBe(1);
});
});

describe("詳細に依頼文が出る（fix1 の指摘1・指摘5を fix2 で壊さない）", () => {
test("QueueDetail に「確認依頼」見出しと依頼文が出る", () => {
const html = renderQueueDetail(makeItem());
expect(html).toContain("確認依頼");
expect(html).toContain("これでいいか確認してほしい");
expect(html).toContain("どちらがいい？");
expect(html).toContain("回答して済みにする");
});
});

describe("細かい点(a)：回答ボタンは buttonsDisabled を見る", () => {
test("未掲載の依頼では「回答して済みにする」が無効になる", () => {
const item = makeItem({
waiting_request: makeRequest({ published: false}),
});
const html = renderItemCard(item, {
compact: true,
expandedOverride: true,
onExpandedChange: () => {},
waitingResponse: { latestItem: item, onEditingChange: () => {}},
});
expect(
buttonTagHasDisabled(html, "の質問への回答を送る"),
).toBe(true);
// 畳んだときの「回答する」も無効。
const collapsedHtml = renderItemCard(item, {
compact: true,
expandedOverride: false,
onExpandedChange: () => {},
waitingResponse: { latestItem: item, onEditingChange: () => {}},
});
expect(
buttonTagHasDisabled(collapsedHtml, "の質問に回答する"),
).toBe(true);
});
});

describe("細かい点(b) の後継（subtask 2091）：next_step 分岐でも依頼の有無で初期表示を変えない", () => {
test("依頼文が空の従来依頼で、6項目の手順は畳まれる（2007 ルール）", () => {
const item = makeItem({
waiting_request: {
request_id: "req-legacy",
kind: "legacy",
state: "open",
created_at: "2026-11-28T00:00:00",
source_operation_id: null,
published_at: "2026-11-28T00:00:00",
published: true,
target_version: null,
instruction: null,
instruction_auto: false,
answer_mode: null,
target_subtask_id: null,
target_label: null,
prerequisites: null,
done_criteria: null,
questions: [],
answers: null,
},
next_step:
"確認の手順です\n1. 手順1\n2. 手順2\n3. 手順3\n4. 手順4\n5. 手順5\n6. 手順6",
});
const html = renderItemCard(item, {
compact: true,
expandedOverride: true,
onExpandedChange: () => {},
waitingResponse: { latestItem: item, onEditingChange: () => {}},
});
expect(html).toContain("確認手順を見る（全6項目）");
expect(html).not.toContain("手順6");
});
});
