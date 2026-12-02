// W4 回答バーの固定化（item 69 subtask 1882）。
// 仕様の正は waiting_clutter_integration_20261129.md の W4 の節。
// - 下部タブ（章レール）のすぐ上に固定。高さ52px・角丸12px・間隔12px・
//   文字16px。幅は やり直し4：済み6。済みは主色の塗り、やり直しは枠線
// - タップで下から小さいシート（約3行のコメント欄＋確定ボタン）
// - 本文末尾に固定ボタンとタブに隠れない余白＋セーフエリア
// 固定バーは詳細（QueueDetail）側だけ。一覧カードは従来のインライン
// の並び（44px・均等幅・丸ピル・15px）のまま。構造化質問つき依頼では
// 固定バーは出さない（質問フォームが回答の主役のため）。
// パネルの開閉は useState のため、シートの中身の描画そのものは
// ソース文面で確認する（W1・W2 と同じ扱い）。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { ItemCard, QueueDetail } from "./App";
import type { SummaryItem } from "./App";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

const NOW = new Date("2026-11-28T01:00:00+09:00");

function makeRequest(
  overrides: object = {},
): NonNullable<SummaryItem["waiting_request"]> {
  return {
    request_id: "r1",
    instruction: "この内容で進めてよいか確認してください",
    instruction_auto: false,
    answer_mode: "standalone",
    target_subtask_id: null,
    target_label: null,
    target_version: null,
    prerequisites: null,
    done_criteria: null,
    questions: null,
    published: true,
    ...overrides,
  } as unknown as NonNullable<SummaryItem["waiting_request"]>;
}

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 78,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: "r1",
    waiting_request: makeRequest(),
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      created_at: "2026-11-28T00:00:00",
      resolved_at: null,
      resolved_kind: null,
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
    people: "はなちゃん",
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
  return { ...item, ...overrides } as unknown as SummaryItem;
}

function renderDetail(item: SummaryItem): string {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(QueueDetail, {
        item,
        now: NOW,
        onEdit: () => {},
      }),
    ),
  );
}

function renderItemCard(item: SummaryItem, extra: object = {}) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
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

describe("W4：詳細の回答バーは下部タブのすぐ上に固定される", () => {
  test("固定バーが出る（52px・角丸12px・間隔12px・文字16px・幅4：6）", () => {
    const html = renderDetail(makeItem());
    // 固定バーの目印と置き場。
    expect(html).toContain("vis-answerbar");
    expect(html).toContain("fixed inset-x-0 z-40");
    // 章レール（52px＋セーフエリア）の上に12pxの間隔を空ける。
    expect(html).toContain(
      "calc(52px + max(12px, env(safe-area-inset-bottom, 0px)) + 12px)",
    );
    // ボタンの寸法（仕様どおり）。
    expect(html).toContain("h-[52px]");
    expect(html).toContain("rounded-xl");
    expect(html).toContain("text-base");
    expect(html).toContain("flex-[4]");
    expect(html).toContain("flex-[6]");
    expect(html).toContain("gap-3");
    // やり直しが4、済みが6の順（左＝やり直し、右＝済み）。
    const redoAt = html.indexOf("flex-[4]");
    const doneAt = html.indexOf("flex-[6]");
    expect(redoAt).toBeGreaterThanOrEqual(0);
    expect(doneAt).toBeGreaterThan(redoAt);
    // 済みは主色の塗り、やり直しは枠線（既存の様式をそのまま使う）。
    expect(html).toContain("vis-done-btn");
    expect(html).toContain("vis-redo-btn");
    // ボタンは従来と同じ aria-label で開く。
    expect(html).toContain("のやり直しを依頼する");
    expect(html).toContain("を済みにする");
    // インラインのボタン行は出ない（固定バーに置き換わる）。
    expect(html).not.toContain("vis-confirm-area");
  });

  test("本文末尾に固定バーとタブに隠れない余白＋セーフエリアがある", () => {
    const html = renderDetail(makeItem());
    // バー（52px）＋間隔12px＋章レール（52px＋セーフエリア）。
    expect(html).toContain(
      "calc(52px + 12px + 52px + max(12px, env(safe-area-inset-bottom, 0px)))",
    );
  });

  test("固定バーの可視条件：詳細コンテナに data 属性があり、表示中だけ出す仕組みがある（ソース）", () => {
    const html = renderDetail(makeItem());
    expect(html).toContain("data-waiting-answer-card");
    // 監視対象は確認カード単体ではなく詳細コンテナ全体（sub 2217）。
    expect(html).toContain("data-queue-detail");
    expect(appSource).toContain('closest("[data-queue-detail]")');
    expect(appSource).toContain("IntersectionObserver");
    expect(appSource).toContain("answerDetailVisible");
    // 方式（useFixedBar）と可視（answerDetailVisible）は分離されている。
    expect(appSource).toContain("const useFixedBar = answerBarFixed && !hasQuestions;");
    expect(appSource).toContain("const showFixedBar = useFixedBar && answerDetailVisible;");
  });

  test("構造化質問つき依頼では固定バーも余白も出ない", () => {
    const item = makeItem({
      waiting_request: makeRequest({
        questions: [
          { text: "方式はどちらにしますか", options: ["A", "B"], allow_free_text: true },
        ],
      }),
    });
    const html = renderDetail(item);
    expect(html).not.toContain("vis-answerbar");
    expect(html).not.toContain(
      "calc(52px + 12px + 52px + max(12px, env(safe-area-inset-bottom, 0px)))",
    );
    // 質問フォームが回答の主役のまま。
    expect(html).toContain("方式はどちらにしますか");
  });
});

describe("W4：シート（ソース）", () => {
  test("固定バーのタップではコメント欄を ActionSheet のシートで受ける", () => {
    // パネル本体は固定バー方式（useFixedBar）のときだけ ActionSheet
    // に包む。可視（showFixedBar）では分岐しない（sub 2217。画面外に
    // 出ても開いているシートがアンマウントされないため）。
    expect(appSource).toContain("{useFixedBar ? (");
    expect(appSource).toContain("<ActionSheet");
    expect(appSource).toContain("ariaLabel={`「${item.title}」の回答`}");
    expect(appSource).toContain("{panelBody}");
    // シートの中身はインライン時と同じ panelBody（挙動を変えない）。
    expect(appSource).toContain("const panelBody = (");
    // コメント欄は約3行。
    expect(appSource).toContain("rows={3}");
  });

  test("コメントの必須・任意は変わらない（済みは任意・やり直しは必須）", () => {
    // やり直しは空コメントでは送れない（従来の必須ガード）。
    expect(appSource).toContain(
      'if (kind === "redo" && !comment.trim()) return false;',
    );
    // 済みコメントは空でも送れる（null として送る）。
    expect(appSource).toContain("doneComment.trim() === ");
  });
});

describe("W4：一覧カードは従来のインラインの並びのまま", () => {
  test("一覧のボタンは44px・均等幅・丸ピル・15pxで、固定バーは出ない", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("vis-confirm-area");
    expect(html).toContain("min-h-[44px]");
    expect(html).toContain("rounded-full");
    expect(html).toContain("text-[15px]");
    expect(html).not.toContain("vis-answerbar");
    expect(html).not.toContain("h-[52px]");
  });
});
