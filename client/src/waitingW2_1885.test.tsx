// W2 「次」の手順の整理（item 69 subtask 1885）のテスト。
// 仕様の正は waiting_clutter_integration_20261129.md の W2 行。
// - 本人の確認手順だけを「次」に残し、Muse の作業手順は案件側へ
//   （MuseWorkSteps）。情報は移動するだけで消えない。
// - 背景・理由は項目下の「補足」に畳む（開閉式）。
// - 番号幅20px・本文14px・行高1.6・項目間10px。
// - 判断に必要な手順は全部見せる（全文表示では2行省略をしない）。
// 展開状態の検証は useState のためソース文面で確認する（W1 と
// 同じ扱い）。描画テストは NextStepList／MuseWorkSteps の直接
// 描画と、畳んだヒーローのプレビューを対象にする。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { ItemCard } from "./App";
import type { SummaryItem } from "./App";
import { MuseWorkSteps, NextStepList } from "./inbox/NextStepList";
import { parseNextSteps, splitNextSteps } from "./nextStepSteps";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

const NOW = new Date("2026-11-28T01:00:00+09:00");

// waitingW1_1884.test.ts と同じ fixture の形。
function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 77,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: "対応待ち",
    waiting_request_id: "r1",
    waiting_request: {
      request_id: "r1",
      instruction: "ホーム画面の表示を確認してください",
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

describe("NextStepList（W2 の寸法と補足）", () => {
  test("番号付き手順は番号幅20px・本文14px・行高1.6・項目間10pxで出る", () => {
    const { user } = splitNextSteps(
      "1. 対応待ちタブを開く\n2. カードを展開せずにボタンを探す",
    );
    const html = renderToStaticMarkup(
      createElement(NextStepList, { blocks: user, linkify: true }),
    );
    // 番号幅20px（w-5）、本文14px・行高1.6、項目間10px。
    expect(html).toContain("w-5");
    expect(html).toContain("text-[14px]");
    expect(html).toContain("leading-[1.6]");
    expect(html).toContain("gap-[10px]");
    expect(html).toContain("1.");
    expect(html).toContain("2.");
    expect(html).toContain("対応待ちタブを開く");
    expect(html).toContain("カードを展開せずにボタンを探す");
    // 2行省略はしない。
    expect(html).not.toContain("line-clamp-2");
  });

  test("補足は項目下の「補足」に畳まれ、本文は開閉の中に残る", () => {
    const { user } = splitNextSteps(
      "1. タブを開く\n※ 旧版のタブは対象外\n2. カードを見る",
    );
    const html = renderToStaticMarkup(
      createElement(NextStepList, { blocks: user }),
    );
    expect(html).toContain("補足");
    expect(html).toContain("<details");
    expect(html).toContain("※ 旧版のタブは対象外");
    // 補足は手順の本文とは別要素（details の中）に出る。
    expect(html.indexOf("タブを開く")).toBeLessThan(
      html.indexOf("※ 旧版のタブは対象外"),
    );
  });

  test("URL はリンク化される", () => {
    const blocks = parseNextSteps("手順はこちら https://example.com/steps");
    const html = renderToStaticMarkup(
      createElement(NextStepList, { blocks, linkify: true }),
    );
    expect(html).toContain('href="https://example.com/steps"');
  });
});

describe("MuseWorkSteps（案件側への分離）", () => {
  test("Muse 手順だけが「Muse の作業手順」に出て、本人向けは出ない", () => {
    const html = renderToStaticMarkup(
      createElement(MuseWorkSteps, {
        text: "1. 対応待ちタブを開く\n2. Museが本番へ反映する\n3. カードを見る",
        linkify: true,
      }),
    );
    expect(html).toContain("Muse の作業手順");
    expect(html).toContain("Museが本番へ反映する");
    expect(html).not.toContain("対応待ちタブを開く");
    expect(html).not.toContain("カードを見る");
  });

  test("Muse 手順が無ければ何も出さない", () => {
    const html = renderToStaticMarkup(
      createElement(MuseWorkSteps, {
        text: "1. タブを開く\n2. カードを見る",
      }),
    );
    expect(html).toBe("");
  });
});

describe("ヒーローの「次」1行（畳んだ状態の描画）", () => {
  test("先頭が Muse 手順のときは飛ばして、本人向け手順の件数が出る", () => {
    const item = makeItem({
      waiting_request: null,
      next_step: "Museが本番へ反映する\n1. タブを開く\n2. カードを見る",
    });
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 【対応待ち練り直し・subtask 2007】畳んだカードの手順は
    // 件数表示＋タップで展開に変わったため、畳んだ状態では
    // 本人向け手順の件数（Muse 手順は数えない）だけが出て、
    // 手順の本文は出ない。W2 の firstUserLine（本人向け先頭行）
    // は、手順が無いときの1行プレビューと展開時の表示で生きる。
    expect(html).toContain("確認手順（2項目）");
    expect(html).not.toContain("タブを開く");
  });

  test("Muse 手順だけのときは「次」の1行が出ない", () => {
    const item = makeItem({
      waiting_request: null,
      next_step: "Museが本番へ反映する",
    });
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // ヒーロープレビューの <p> 自体が出ない。
    expect(html).not.toContain(
      '<p class="block truncate text-sm leading-snug',
    );
  });
});

describe("ソース：W2 の配線", () => {
  test("NextStepText は既定で全文表示（full）し、本人向けだけを出す", () => {
    expect(appSource).toContain('variant = "full"');
    expect(appSource).toContain(
      "<NextStepList blocks={user} linkify={linkify} />",
    );
    expect(appSource).toContain("if (user.length === 0) return null;");
  });

  test("一覧の行に「次」のプレビューは無い（subtask 2013 で詳細へ集約）", () => {
    // W2 当初は行の「次」を旧来の2行プレビュー（preview）のまま
    // 残す前提だったが、重複整理（本人決定 C案1）で行の「次」は
    // 廃止し詳細へ集約したため、preview バリアントの利用自体が
    // 無くなった。
    expect(appSource).not.toContain('variant="preview"');
  });

  test("詳細側（案件側）に MuseWorkSteps がある", () => {
    expect(appSource).toContain(
      "<MuseWorkSteps text={nextSourceText} linkify />",
    );
    expect(appSource).toContain(
      "<MuseWorkSteps text={detailNextText} linkify />",
    );
  });

  test("ヒーロープレビューは firstUserLine を使う", () => {
    expect(appSource).toContain("firstUserLine(heroPreviewSource)");
  });
});
