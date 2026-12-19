// 回答を入力したまま依頼が解決・差し替えになると固まる退行の修正
// （item 69 subtask 2045 fix3、Claude再レビュー指摘）。
//
// Claudeが fix1＋fix2（b789b1a → f88e2c0）をブラウザに描画して
// 通しで試した再レビュー：4つの基本動作は通ったが、回答を入力した
// まま依頼が解決・差し替えになるとカードが固まる穴が残っていた。
// - 入力してから「やり直し」を送ると、一覧も詳細も古いフォームが
//   残ったまま（8秒待っても消えない）。入力せずにやり直した場合は
//   消える。
// - 一覧と詳細の両方に入力して一覧から送ると、詳細側のピンが残って
//   一覧は「回答を送りました」のまま消えない。詳細を閉じたら消えた。
// - 畳んでいる間に同じ request_id で target_version だけ変わると、
//   key が request_id だけだから古い下書きが残って、知らせ無しで
//   新しい版への回答として送れそう（コードを読んだだけの指摘）。
// 原因：WaitingQuestionsForm のピン条件が hasAnyInput && expanded
// だけで、依頼がまだ生きているかを見ていない。解決後は
// buttonsDisabled が真になって入力欄も無効になるため、入力を消して
// ピンを外すこともできない。ピン解除が送信成功の経路にしか無かった。
//
// 対応：
// - フォームに最新の依頼（latestItem.waiting_request）を渡し、
//   latest が無くなったら（解決済み）入力を破棄してピンを外し、
//   最新表示へ進む。やり直しパネルが開いている間はパネル側がピン
//   を握るため、解除はパネルが閉じた後に任せる。
// - request_id か target_version が変わったら（差し替え）「依頼が
//   変わりました」お知らせを出し、送信・やり直しを止め、本人の操作
//   （「新しい依頼を表示する」）で新しい版へ切り替える。お知らせを
//   出している間だけピンを保持する（古い版を表示し続けるため）。
//   切り替えボタン・畳む・閉じるのいずれかで外れる。
// - 表示中の依頼の版が変わったとき（畳んでいる間・入力が無い間は
//   表示が最新へ追従する）は effect で state を整え直し、入力が
//   あった場合は破棄した旨のお知らせを出す。key は request_id の
//   ままのため、target_version だけの変化はここで塞ぐ。
// - 詳細の確認依頼セクションを一覧のヒーローカードと同じ暖色カード
//   （.vis-waiting-card）で包む。見出しの色は暖色面で読める
//   --waiting-text にする。
//
// 描画は既存の流儀どおり renderToStaticMarkup で行う。effect で動く
// 解除（解決時のピン解除・表示版の変化検知）はこのハーネスでは再現
// できないため、描画される部品の有無（お知らせ・ボタンの無効化・
// 暖色カード）と、ストア／純関数の挙動とソースの存在で固定する。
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
request_id: "req-2045-fix3",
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
waiting_request_id: "req-2045-fix3",
waiting_request: makeRequest(),
waiting_listed: true,
waiting_lifecycle: {
stage: "awaiting_response",
request_id: "req-2045-fix3",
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

function renderItemCard(item: SummaryItem, latestItem: SummaryItem, extra: object = {}) {
return renderToStaticMarkup(
createElement(
QueryClientProvider,
{ client: spaceQueryClient},
createElement(ItemCard, {
item,
now: NOW,
onEdit: () => {},
activityMap: new Map(),
compact: true,
expandedOverride: true,
onExpandedChange: () => {},
waitingResponse: { latestItem, onEditingChange: () => {}},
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

describe("差し替えのお知らせが出る（フォームが latest と突き合わせる）", () => {
test("request_id が変わったら「確認依頼が差し替わりました」と出る", () => {
const item = makeItem();
const latest = makeItem({
waiting_request_id: "req-2045-fix3-new",
waiting_request: makeRequest({ request_id: "req-2045-fix3-new"}),
});
const html = renderItemCard(item, latest);
expect(html).toContain("確認依頼が差し替わりました");
expect(html).toContain("新しい依頼を表示する");
// 古い版の質問フォーム自体は残る（本人の操作で切り替えるまで）。
expect(html).toContain("どちらがいい？");
});

test("target_version だけ変わったら「対象の版が差し替わりました」と出る", () => {
const item = makeItem();
const latest = makeItem({
waiting_request: makeRequest({ target_version: "v2"}),
});
const html = renderItemCard(item, latest);
expect(html).toContain("対象の版が差し替わりました");
expect(html).toContain("新しい依頼を表示する");
expect(html).not.toContain("確認依頼が差し替わりました");
});

test("差し替えが無ければお知らせは出ない", () => {
const item = makeItem();
const html = renderItemCard(item, item);
expect(html).not.toContain("差し替わりました");
expect(html).not.toContain("新しい依頼を表示する");
});

test("差し替え中は回答ボタンとやり直しボタンが無効になる", () => {
const item = makeItem();
const latest = makeItem({
waiting_request_id: "req-2045-fix3-new",
waiting_request: makeRequest({ request_id: "req-2045-fix3-new"}),
});
const html = renderItemCard(item, latest);
expect(
buttonTagHasDisabled(html, "の質問への回答を送る"),
).toBe(true);
expect(
buttonTagHasDisabled(html, "のやり直しを依頼する"),
).toBe(true);
});
});

describe("解決済み（latest の依頼が無い）のときは送信できない", () => {
test("latest の依頼が無くなると回答ボタンが無効になる", () => {
const item = makeItem();
const latest = makeItem({
waiting_request_id: null,
waiting_request: null,
});
const html = renderItemCard(item, latest);
expect(
buttonTagHasDisabled(html, "の質問への回答を送る"),
).toBe(true);
});

test("解決時のピン解除と入力破棄がある（ソース）", () => {
// 解決済み（latestRequest == null）の分岐で、入力のクリアと
// ピンの明示解除がある。effect は静的描画では走らないため、
// ソースで固定する。
expect(appSource).toContain("const requestResolved = latestRequest == null;");
expect(appSource).toContain("if (requestResolved) {");
expect(appSource).toContain("if (!panelOpen) onEditingChange(item.id, false);");
});

test("両方の持ち主がピンを外すと、解決した行は応答済み保持の対象になる", () => {
// 「両方に入力して片方から送信」の解決後：両マウントのピンが
// 外れていれば、解決した行は応答済みカードとして保持され、その後
// フェードアウトする。片方でも残っている間は対象外（fix2 で固定
// 済みのため、ここでは両方外れた場合だけ確認する）。
const id = 9301;
setWaitingEditing("list-9301", id, true);
setWaitingEditing("detail-9301", id, true);
expect(probeHtml(id)).toContain("pinned");
setWaitingEditing("list-9301", id, false);
expect(probeHtml(id)).toContain("pinned");
setWaitingEditing("detail-9301", id, false);
expect(probeHtml(id)).toContain("free");
const prev = [makeItem({ id: 9301})];
const fresh = makeItem({
id: 9301,
waiting_lifecycle: {
stage: "processing",
request_id: "req-2045-fix3",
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
new Map([[9301, fresh]]),
new Set(),
);
expect(candidates.has(9301)).toBe(true);
});
});

describe("表示中の依頼の版が変わったら state を整え直す（穴3）", () => {
test("表示版の変化検知の effect がある（ソース）", () => {
// key は request_id のままのため、target_version だけの変化は
// 再マウントされず、effect で state を整え直す。入力があった
// 場合は破棄のお知らせを出す。
expect(appSource).toContain("seenDisplayRequestKeyRef");
expect(appSource).toContain(
'`${request.request_id}:${request.target_version ?? ""}`',
);
// 【fix6】切り替えイベントと同時に変わった表示では、切り替え
// 購読側がお知らせを出し分けるため、変化検知は fromSwitch の
// とき立てない（起点側への誤爆防止）。
expect(appSource).toContain(
"if (hadInput && !fromSwitch) setVersionDiscardNotice(true);",
);
});

test("切り替えボタンが入力破棄とピン解除を行う（ソース）", () => {
expect(appSource).toContain("const switchToLatest = () => {");
expect(appSource).toContain("新しい依頼を表示する");
});
});

describe("詳細の確認依頼セクションが暖色カードで包まれる", () => {
test("QueueDetail の確認依頼セクションに vis-waiting-card が付く", () => {
const html = renderQueueDetail(makeItem());
expect(html).toContain(
"vis-waiting-card mt-2.5 rounded-[var(--radius-lg)] px-4 pb-5 pt-3",
);
expect(html).toContain("確認依頼");
expect(html).toContain("これでいいか確認してほしい");
expect(html).toContain("どちらがいい？");
expect(html).toContain("回答して済みにする");
});
});
