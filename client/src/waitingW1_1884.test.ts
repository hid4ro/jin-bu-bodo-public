// W1 対応待ちカード・詳細の構造再編（item 69 subtask 1884）の回帰テスト。
// 仕様の正は waiting_clutter_integration_20261129.md の W1 行。
// - タイトルは依頼内容（instruction の先頭文）。案件名は小さなメタ1行へ。
//   【subtask 2028、Claude処方③】タイトル下の切れた副題（案件名の
//   truncate）は廃止し、案件名の全文は展開した詳細の「くわしい情報」
//   （WaitingDetailMeta）に残す。
// - 状態行「応答待ち ・ 18分前に受付」は1回だけ。4段階ドットはその直下1か所。
// - 56pxヘッダー（戻る＋「…」）。構成順：タイトル→状態行→「次」→サブタスク→報告と成果物。
// - 一覧に回答ボタンなし（畳んだヒーローでは済み／やり直しが出ない）。
// - 「詳細を表示」「確認依頼 1件」見出し・確認依頼側進捗バー・重複タイトル／重複ライフサイクルは無い。
// 展開状態の検証は useState のためソース文面で確認する。描画テストは
// 畳んだヒーロー（初期状態）だけを対象にする。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import {
  ItemCard,
  WaitingDetailMeta,
  waitingStatusLineText,
} from "./App";
import type { SummaryItem } from "./App";

// WaitingLifecycle 型は export されていないため、SummaryItem から派生させる。
type WaitingLifecycle = NonNullable<SummaryItem["waiting_lifecycle"]>;

const NOW = new Date("2026-11-28T01:00:00+09:00");

// App.draw.test.tsx と同じ fixture の形（ItemCard が触る欄を全部持つ）。
function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 77,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: "r1",
    waiting_request: {
      request_id: "r1",
      instruction:
        "ホーム画面の表示を確認してください。ライト・ダーク両モードで崩れがないか見てください。",
      instruction_auto: false,
      answer_mode: "standalone",
      target_subtask_id: null,
      target_label: "ホーム画面",
      target_version: "v3.9.36",
      prerequisites: null,
      done_criteria: null,
    },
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
    next_step: null,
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
  return { ...item, ...overrides } as unknown as SummaryItem;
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

// 段階表示（.vis-lifecycle）の区間だけを切り出す。
function lifecycleSlice(html: string): string {
  const start = html.indexOf('class="vis-lifecycle');
  expect(start).toBeGreaterThanOrEqual(0);
  const end = html.indexOf("</div>", start);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end);
}

// 時刻は NOW（2026-11-28T01:00:00+09:00）の30分前で、オフセット付き
// ISO にする。relativeAgo の「N分前」は時差に依存しないため、VM の
// タイムゾーンが何でも同じ結果になる。
const CREATED_30_MIN_AGO = "2026-11-28T00:30:00+09:00";

describe("waitingStatusLineText（状態行は1回だけの新形式）", () => {
  test("応答待ち：受付の時刻付き", () => {
    expect(
      waitingStatusLineText(
        {
          stage: "awaiting_response",
          created_at: CREATED_30_MIN_AGO,
        } as WaitingLifecycle,
        NOW,
      ),
    ).toBe("応答待ち ・ 30分前に受付");
  });

  test("処理中：応答を受けた時刻付き", () => {
    expect(
      waitingStatusLineText(
        {
          stage: "processing",
          created_at: "2026-11-28T00:00:00",
          resolved_at: CREATED_30_MIN_AGO,
          resolved_kind: "done",
        } as WaitingLifecycle,
        NOW,
      ),
    ).toBe("処理中 ・ 30分前に応答を受け付けました");
  });

  test("処理中：応答の時刻が無いときは時刻なし", () => {
    expect(
      waitingStatusLineText(
        {
          stage: "processing",
          created_at: "2026-11-28T00:00:00",
        } as WaitingLifecycle,
        NOW,
      ),
    ).toBe("処理中 ・ 応答を受け付けました");
  });

  test("完了（済み）", () => {
    expect(
      waitingStatusLineText(
        {
          stage: "completed",
          created_at: "2026-11-28T00:00:00",
          resolved_at: CREATED_30_MIN_AGO,
          resolved_kind: "done",
        } as WaitingLifecycle,
        NOW,
      ),
    ).toBe("完了 ・ 済み ・ 30分前");
  });

  test("完了（やり直し）", () => {
    expect(
      waitingStatusLineText(
        {
          stage: "completed",
          created_at: "2026-11-28T00:00:00",
          resolved_at: CREATED_30_MIN_AGO,
          resolved_kind: "redo",
        } as WaitingLifecycle,
        NOW,
      ),
    ).toBe("完了 ・ やり直し ・ 30分前");
  });

  test("終了（種別なし）", () => {
    expect(
      waitingStatusLineText(
        {
          stage: "completed",
          created_at: "2026-11-28T00:00:00",
          resolved_at: CREATED_30_MIN_AGO,
        } as WaitingLifecycle,
        NOW,
      ),
    ).toBe("終了 ・ 30分前");
  });
});

describe("ヒーローカード（畳んだ状態）の描画", () => {
  test("タイトルは依頼内容の先頭文で、案件名はタイトル下に出ない（subtask 2028）", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // タイトルは instruction の先頭文（18px・太字）。
    expect(html).toContain("ホーム画面の表示を確認してください。");
    expect(html).toContain("text-[18px] font-bold");
    // 【subtask 2028、処方③】タイトル下の切れた副題は出ない。
    expect(html).not.toContain("block truncate text-xs");
    // 「確認依頼 1件」の見出しは無い。
    expect(html).not.toContain("確認依頼 1件");
  });

  test("案件名の全文は展開した詳細の「くわしい情報」に残る（subtask 2028）", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      expandedOverride: true,
      onExpandedChange: () => {},
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 展開した詳細には「くわしい情報」の折りたたみがある。
    expect(html).toContain("くわしい情報");
    // 【再レビュー修正】開いた状態では案件名の全文が出ることまで見る。
    const metaHtml = renderToStaticMarkup(
      createElement(WaitingDetailMeta, {
        item,
        now: NOW,
        defaultOpen: true,
      }),
    );
    expect(metaHtml).toContain("案件名：進捗ボード UI改善");
    // 閉じた状態では案件名は折りたたみの中（出ない）。
    const closedMetaHtml = renderToStaticMarkup(
      createElement(WaitingDetailMeta, { item, now: NOW }),
    );
    expect(closedMetaHtml).toContain("くわしい情報");
    expect(closedMetaHtml).not.toContain("案件名：進捗ボード UI改善");
  });

  test("状態は短いラベルで1回だけ、ドットは出ない（subtask 2007）", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 【対応待ち練り直し・subtask 2007、2026-11-30 本人決定】
    // 畳んだ状態の状態表示は短いラベル「あなたの番」＋経過時間
    // の1行だけ。W1 の状態行（「応答待ち ・ …」）と4段階ドット
    // は廃止した（ドットだけの表示は残さない）。段階の並び
    // （A1 の細い1段）は展開した詳細でのみ出る。
    expect(html).toContain("あなたの番");
    expect(html.match(/あなたの番/g)?.length).toBe(1);
    expect(html).not.toContain("応答待ち ・ ");
    // 段階表示は1か所だけ。
    expect(html.match(/vis-lifecycle/g)?.length).toBe(1);
    const slice = lifecycleSlice(html);
    expect(slice).toContain("あなたの番");
    expect(slice).not.toContain("lc-dot");
    expect(slice.match(/h-2 w-2 shrink-0 rounded-full/g) ?? []).toHaveLength(0);
    // 旧形式の文面は出ない。畳んだ状態では段階ラベルの並びも
    // 出ない。
    expect(html).not.toContain("確認依頼：応答待ち");
    expect(html).not.toContain(">受付</span>");
    expect(html).not.toContain(">処理中</span>");
    expect(html).not.toContain(">完了</span>");
  });

  test("畳んだヒーローにも回答ボタンが出る（subtask 2007）", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 【subtask 2007】一覧カードから直接押せる（W1 の「畳んだ
    // ヒーローに回答ボタンは出ない」は本人の決定で置き換え）。
    expect(html).toContain("済み");
    expect(html).toContain("やり直し");
    expect(html).toContain("を済みにする");
    expect(html).toContain("を依頼する");
  });

  test("「詳細を表示」開閉ボタンは無い。開閉はタイトルで行う", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).not.toContain("詳細を表示");
    expect(html).not.toContain("▸ 詳細を表示");
    expect(html).not.toContain("▾ 閉じる");
    expect(html).toContain("の内容を確認する");
  });

  test("畳んだヒーローでは「次」の1行だけが出る", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // instruction の先頭文の残り（2文目）が1行で出る。
    expect(html).toContain("ライト・ダーク両モードで崩れがないか見てください。");
    // 展開時に出る詳細（サブタスク・報告・回答）は畳んだままでは出ない。
    expect(html).not.toContain("サブタスク");
  });

  test("instruction が空のときは対象（案件名／バージョン）がタイトルになる", () => {
    const item = makeItem({
      waiting_request: {
        request_id: "r1",
        instruction: "",
        instruction_auto: false,
        answer_mode: "standalone",
        target_subtask_id: null,
        target_label: "ホーム画面",
        target_version: "v3.9.36",
        prerequisites: null,
        done_criteria: null,
      },
    } as unknown as Partial<SummaryItem>);
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    expect(html).toContain("ホーム画面 / v3.9.36");
    expect(html).not.toContain("対象：");
  });
});

// 展開状態は useState のためソース文面で確認する。
const appSource = await Bun.file(
  new URL("./App.tsx", import.meta.url),
).text();

function blockOf(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf(endMarker, start);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

const itemCardBlock = blockOf(
  appSource,
  "export function ItemCard({",
  "function WaitingList({",
);

describe("ItemCard のソース（展開時の構成）", () => {
  test("56pxヘッダーは「…」を右端に残す", () => {
    expect(itemCardBlock).toContain("h-14");
    expect(itemCardBlock).not.toContain("対応待ち一覧へ戻る");
    expect(itemCardBlock).toContain('aria-label="その他の操作"');
    expect(itemCardBlock).toContain("確認用にコピー");
  });

  test("「詳細を表示」開閉ボタンと詳細へのジャンプは ItemCard に無い", () => {
    expect(itemCardBlock).not.toContain("詳細を表示");
    expect(itemCardBlock).not.toContain("▾ 閉じる");
    expect(itemCardBlock).not.toContain("<ItemDetailJump");
  });

  test("タイトルは18px・太字で、畳んだときは2行で切れる", () => {
    expect(itemCardBlock).toContain("text-[18px] font-bold");
    expect(itemCardBlock).toContain("line-clamp-2");
  });

  test("回答ボタンは詳細領域の直下に出る（畳んだカードでも押せる）", () => {
    // 【対応待ち練り直し・subtask 2007】回答ボタンは
    // CollapsibleRegion（詳細本体）の外・直下に置き、畳んだ
    // カードでも一覧から直接押せる形にした（W1 の「展開時の
    // 詳細の中だけ」は本人の決定で置き換え）。詳細側の折り畳み
    // の中には入れない。
    const collapsible = blockOf(
      itemCardBlock,
      "<CollapsibleRegion open={expanded}>",
      "</CollapsibleRegion>",
    );
    expect(collapsible).not.toContain("<WaitingResponseActions");
    const afterDetail = blockOf(
      itemCardBlock,
      "</CollapsibleRegion>",
      ") : (\n            detailBody",
    );
    expect(afterDetail).toContain("<WaitingResponseActions");
  });

  test("一覧下部の「確認用にコピー」は compact 時は出ない（ヘッダーの「…」へ移った）", () => {
    expect(itemCardBlock).toContain("{!compact && (");
  });
});
