// 対応待ち画面の練り直し（item 69 subtask 2007、2026-11-30 本人
// 決定）の回帰テスト。仕様の正は
// consult_waiting_redesign_integration_20261130.md。
// - A1：詳細のライフサイクルは細い1段（受付 → あなたの番 →
//   処理中 → 完了、文字ラベル、現在地だけ太字＋暖色）。ドット廃止。
// - B：済・やり直しボタンは左右均等・高さ44px。一覧カードにも置く。
// - C：詳細の確認手順は項目数で分ける（5以下は全開、6以上は畳む）。
// - 一覧では手順は件数表示＋タップで展開。
// - 結果報告・管理用メタは詳細の下に畳む。全面オレンジは戻さない。
//   【subtask 2051 で本人が再決定】地は元のオレンジ
//   （--waiting-grad）へ復帰した。クラス名は .vis-waiting-card
//   のまま（.vis-hero-card クラスは使わない）で、地と内部変数
//   は theme.css 側でヒーローと同じ橙地＋白系にしている。
// - 見出し整理（subtask 2005 分を含む）：対象の見出しラベルは付けない。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import {
  ItemCard,
  WaitingProcedureText,
  waitingCardStatusLabel,
} from "./App";
import type { SummaryItem } from "./App";

type WaitingLifecycle = NonNullable<SummaryItem["waiting_lifecycle"]>;

const NOW = new Date("2026-11-28T01:00:00+09:00");

const appSource = readFileSync(`${import.meta.dir}/App.tsx`, "utf8");
const homeSource = readFileSync(`${import.meta.dir}/inbox/Home.tsx`, "utf8");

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

function renderHero(item: SummaryItem, extra: object = {}) {
  return renderItemCard(item, {
    compact: true,
    waitingResponse: { latestItem: item, onEditingChange: () => {} },
    ...extra,
  });
}

function lifecycle(
  overrides: Partial<WaitingLifecycle> = {},
): WaitingLifecycle {
  return {
    stage: "awaiting_response",
    created_at: "2026-11-28T00:00:00",
    resolved_at: null,
    resolved_kind: null,
    resolved_operation_id: null,
    ...overrides,
  } as WaitingLifecycle;
}

describe("waitingCardStatusLabel（短い状態ラベル）", () => {
  test("段階ごとに短いラベルを返す", () => {
    expect(waitingCardStatusLabel(lifecycle())).toBe("あなたの番");
    expect(
      waitingCardStatusLabel(
        lifecycle({ stage: "processing", resolved_at: "2026-11-28T00:30:00" }),
      ),
    ).toBe("処理中");
    expect(
      waitingCardStatusLabel(
        lifecycle({
          stage: "completed",
          resolved_at: "2026-11-28T00:30:00",
          resolved_kind: "done",
        }),
      ),
    ).toBe("完了");
    expect(
      waitingCardStatusLabel(
        lifecycle({
          stage: "completed",
          resolved_at: "2026-11-28T00:30:00",
          resolved_kind: "redo",
        }),
      ),
    ).toBe("完了");
    expect(
      waitingCardStatusLabel(
        lifecycle({ stage: "completed", resolved_at: "2026-11-28T00:30:00" }),
      ),
    ).toBe("終了");
  });
});

describe("一覧カード（畳んだ状態）", () => {
  test("面は .vis-waiting-card で、全面オレンジの .vis-hero-card クラスは使わない（地は subtask 2051 で橙へ復帰）", () => {
    const html = renderHero(makeItem());
    expect(html).toContain("vis-waiting-card");
    expect(html).not.toContain("vis-hero-card");
  });

  test("済・やり直しボタンがカードに出て、44px・左右均等", () => {
    const html = renderHero(makeItem());
    expect(html).toContain("を済みにする");
    expect(html).toContain("を依頼する");
    // 両ボタンとも min-h-[44px] flex-1（均等）。
    expect(html.match(/min-h-\[44px\] flex-1/g)?.length).toBe(2);
    expect(html).not.toContain("flex-[1.45]");
  });

  test("状態は短いラベル1行だけで、ドットは出ない", () => {
    const html = renderHero(makeItem());
    expect(html).toContain("あなたの番");
    expect(html).not.toContain("lc-dot");
    // 段階ラベルの並び（A1 の1段）は畳んだ状態では出ない。
    expect(html).not.toContain(">受付</span>");
    expect(html).not.toContain(">完了</span>");
  });

  test("手順は件数表示だけ（本文は畳んだ状態では出ない）", () => {
    const item = makeItem({
      waiting_request: null,
      next_step: "Museが本番へ反映する\n1. タブを開く\n2. カードを見る",
    });
    const html = renderHero(item);
    expect(html).toContain("確認手順（2項目）");
    expect(html).not.toContain("タブを開く");
  });
});

describe("詳細（展開した状態）", () => {
  test("ライフサイクルは A1 の細い1段（4ラベルを順に、現在地つき）", () => {
    const html = renderHero(makeItem(), { expandedOverride: true });
    const idx = ["受付", "あなたの番", "処理中", "完了"].map((label) =>
      html.indexOf(`>${label}</span>`),
    );
    for (const i of idx) expect(i).toBeGreaterThanOrEqual(0);
    expect(idx[0]!).toBeLessThan(idx[1]!);
    expect(idx[1]!).toBeLessThan(idx[2]!);
    expect(idx[2]!).toBeLessThan(idx[3]!);
    // 現在地は支援技術にも1回で伝わる。
    expect(html).toContain("確認依頼の進み具合：あなたの番");
    // ドットは出ない。
    expect(html).not.toContain("lc-dot");
    // メタ行（受付 HH:MM ・ 経過）。
    expect(html).toMatch(/受付 \d{2}:\d{2}/);
    expect(html).toContain("vis-lifecycle-meta");
  });

  test("大きな詳細ヘッダーは使わず、報告とメタは畳んだまま", () => {
    const item = makeItem({
      has_report: true,
      report: "作業が終わったので報告します\n2行目の詳細です",
      report_updated_at: "2026-11-28T00:30:00",
    });
    const html = renderHero(item, { expandedOverride: true });
    expect(html).not.toContain("vis-detail-header");
    // 結果報告は畳んだ見出し＋冒頭1行だけ（統合案：閉でも冒頭
    // 1行は見せる。2行目以降は開くまで出ない）。
    expect(html).toContain("結果報告");
    expect(html).toContain("作業が終わったので報告します");
    expect(html).not.toContain("2行目の詳細です");
    // 管理用メタは「くわしい情報」に畳む（カテゴリは開くまで出ない）。
    expect(html).toContain("くわしい情報");
    expect(html).not.toContain("UI改修");
  });

  test("確認手順が5項目以下なら最初から全開（C）", () => {
    const item = makeItem({
      waiting_request: null,
      next_step:
        "見出し行です\n1. 手順いち\n2. 手順に\n3. 手順さん",
    });
    const html = renderHero(item, { expandedOverride: true });
    expect(html).toContain("手順いち");
    expect(html).toContain("手順さん");
    expect(html).not.toContain("確認手順を見る");
  });

  test("確認手順が6項目以上なら畳んで件数だけ（C）", () => {
    const steps = Array.from({ length: 7 }, (_, i) => `${i + 1}. 手順${i + 1}番`);
    const item = makeItem({
      waiting_request: null,
      next_step: `見出し行です\n${steps.join("\n")}`,
    });
    const html = renderHero(item, { expandedOverride: true });
    expect(html).toContain("確認手順を見る（全7項目）");
    expect(html).not.toContain("手順7番");
  });

  test("確認手順が6項目以上なら依頼ありでも畳む（subtask 2091 で C へ復帰）", () => {
    // 【item 69 subtask 2091、2026-12-01 本人指示】subtask 2045
    // （ディベート統合案）の「確認依頼があるときは初期展開」は
    // 廃止され、初期表示はこの C のルール（5項目以下は全開、
    // 6項目以上は畳む）だけに戻った。依頼の有無では変えない。
    const steps = Array.from({ length: 7 }, (_, i) => `${i + 1}. 手順${i + 1}番`);
    const base = makeItem();
    const item = makeItem({
      waiting_request: {
        ...base.waiting_request!,
        instruction: "手順を確認してください",
        instruction_auto: true,
        answer_mode: "legacy",
      },
      next_step: `見出し行です\n${steps.join("\n")}`,
    });
    const html = renderHero(item, { expandedOverride: true });
    expect(html).toContain("確認手順を見る（全7項目）");
    expect(html).not.toContain("手順7番");
  });
});

describe("WaitingProcedureText（C の単体）", () => {
  test("手順でない文章はそのまま全文を出す", () => {
    const html = renderToStaticMarkup(
      createElement(WaitingProcedureText, { text: "画面を見てほしい" }),
    );
    expect(html).toContain("画面を見てほしい");
    expect(html).not.toContain("確認手順を見る");
  });
});

describe("見出し整理（subtask 2005 分、ソース）", () => {
  test("対象の見出しラベルは付けない", () => {
    // PeopleStrip の「いま動いている人」。
    expect(appSource).not.toContain(">\n        いま動いている人\n      </h2>");
    // NowNext の「キュー」「対応待ち」。
    expect(appSource).not.toContain(">\n            キュー\n");
    expect(appSource).not.toContain(">\n                対応待ち\n");
    // 確認タブの「対応待ち」。
    expect(appSource).not.toContain(
      'className="flex items-baseline gap-2 text-xl font-extrabold tracking-tight text-[var(--text)]">\n                対応待ち',
    );
    // Home の第1章「確認依頼」と第2章「進行中」。
    expect(homeSource).not.toContain(">\n                確認依頼\n");
    expect(homeSource).not.toContain(">\n          進行中\n        </h2>");
    // ライブの小見出し「動いている」は App から渡さない。
    expect(appSource).not.toContain('title="動いている"');
  });

  test("件数などの情報は小さい行として残る", () => {
    // キューの件数行。
    expect(appSource).toContain("全{ranked.length}件");
    // 確認タブの件数。
    expect(appSource).toContain("{waitingItems.length}");
    // 第1章の残り件数・最長待ち。
    expect(homeSource).toContain("残り{waitingCount}件");
    expect(homeSource).toContain("最長 {formatWaitMinutes(longestWaiting.minutes)}待ち");
  });
});
