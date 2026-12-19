// 段7-A-5（見た目ラウンド第2段、仕様 §10.8／§10.13 の 7A-6、
// subtask 1806）の回帰テスト：待ち時間表示の移設。
//
// 受け入れ条件：
// - 要約帯の確認依頼セルは同形（数字＋短いラベル＋色バー）だけ
//   にし、セル内に案件名や待ち時間を入れない。
// - 最長待ち時間は確認依頼セクションの見出しへ置く（分離方式）。
// - 個別の待ち時間は各確認依頼カード（ヒーロー）の中に小さく
//   従属的に置く。起算点は受付時刻（waiting_request.created_at）
//   からの経過分で、最長待ちと同じ物差し。
//   【W1（item 69 subtask 1884）で前提が変わった】個別の待ち
//   時間は「N分待ち」の別チップでは出さず、状態行（「応答待ち
//   ・ N分前に受付」）へ一本化した（統合決定
//   waiting_clutter_integration_20261129.md、Claude案「『18分
//   待ち』の別表示もいらない」）。このファイルのヒーロー待ち
//   時間2件のテストも W1 の形に書き換えた。
// - 確認依頼の並び順は変えない（本人の決定3）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import { ItemCard, type SummaryItem } from "./App";
import { InboxHome } from "./inbox/Home";

const homeSource = readFileSync(
  join(import.meta.dir, "inbox/Home.tsx"),
  "utf8",
);
const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

const NOW = new Date("2026-11-29T01:00:00+09:00");

function renderHome(props: {
  waitingCount: number;
  longestWaiting: { title: string; minutes: number } | null;
}): string {
  const noop = () => {};
  return renderToStaticMarkup(
    <InboxHome
      waitingCount={props.waitingCount}
      workingCount={1}
      unreadReportCount={0}
      longestWaiting={props.longestWaiting}
      onOpenWaiting={noop}
      onOpenReports={noop}
      onOpenReportsTab={noop}
      waitingHasDisplay={false}
      waitingSlot={null}
      liveSlot={null}
      queueSlot={null}
      sectionsSlot={null}
      onOpenList={noop}
      onOpenValidation={noop}
      onOpenPlans={noop}
      onOpenFiles={noop}
      totalReportCount={0}
      poolHeadSlot={null}
      queueCount={0}
      todayPlansSlot={null}
      poolSlot={null}
      todayReportsSlot={null}
      overlayOpen={false}
    />,
  );
}

describe("待ち時間表示の移設（段7-A-5・要約帯と見出し）", () => {
  test("最長待ちは見出しにだけ出て、セルには案件名も待ち時間も入らない", () => {
    const html = renderHome({
      waitingCount: 2,
      longestWaiting: { title: "最長待ちの案件名", minutes: 125 },
    });
    // 最長待ち（2時間5分）は画面に1回だけ＝見出しに出る。
    expect(html.split("最長").length - 1).toBe(1);
    expect(html).toContain("最長 2時間5分待ち");
    // セルの aria-label にも最長待ちは付けない（行き先はタブ集約
    // T1で第1章へのスクロールに統一。subtask 1992 で更新）。
    expect(html).toContain('aria-label="確認依頼 2件の章へ移動"');
    // 案件名は帯にも見出しにも出さない。
    expect(html).not.toContain("最長待ちの案件名");
  });

  test("確認依頼が0件なら最長待ちは出ず、セクション自体も出ない（subtask 1828）", () => {
    const html = renderHome({ waitingCount: 0, longestWaiting: null });
    expect(html).not.toContain("最長");
    // 本人決定（2026-11-29）：0件では確認依頼セクションごと
    // 出さない（旧条件の空状態文言も出ない）。
    expect(html).not.toContain('aria-label="確認依頼"');
    expect(html).not.toContain("確認依頼はありません");
  });

  test("ソース：Home は longestWaiting.title を描画しない", () => {
    expect(homeSource).not.toContain("longestWaiting.title");
    expect(homeSource).toContain(
      "最長 {formatWaitMinutes(longestWaiting.minutes)}待ち",
    );
  });
});

function makeItem(overrides: Record<string, unknown> = {}): SummaryItem {
  return {
    id: 1,
    category: "テスト",
    title: "確認してほしい案件",
    status: null,
    waiting_request_id: "r1",
    waiting_request: {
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
      // 受付時刻：NOW（01:00）の150分前＝前日22:30。
      created_at: "2026-11-28T22:30:00+09:00",
      published_at: "2026-11-28T22:30:00+09:00",
    },
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      created_at: "2026-11-28T22:30:00+09:00",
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
    updated_at: "2026-11-28T22:30:00+09:00",
    content_updated_at: "2026-11-28T22:30:00+09:00",
    subtasks: [],
    files: [],
    subtask_count: 0,
    subtask_done_count: 0,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
    ...overrides,
  } as unknown as SummaryItem;
}

function renderItemCard(item: SummaryItem, extra: object = {}): string {
  return renderToStaticMarkup(
    <QueryClientProvider client={spaceQueryClient}>
      <ul>
        <ItemCard
          item={item}
          now={NOW}
          onEdit={() => {}}
          activityMap={new Map()}
          {...extra}
        />
      </ul>
    </QueryClientProvider>,
  );
}

describe("待ち時間表示の移設（段7-A-5・カード内）", () => {
  test("ヒーロー：待ち時間は状態ラベル脇の経過時間に1回だけ出て、別チップは出ない（subtask 2007）", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 【対応待ち練り直し・subtask 2007】畳んだ状態の状態表示は
    // 短いラベル「あなたの番」＋経過時間の1行。W1 の状態行
    // （「応答待ち ・ …」）は廃止。時刻部分は VM のタイムゾーン
    // に依存するため書式だけを見る。旧チップ「2時間30分待ち」
    // は出ない。
    expect(html).toContain("あなたの番");
    expect(html).not.toContain("応答待ち ・ ");
    expect(html).not.toContain("2時間30分待ち");
    // 個別待ちは「最長」とは書かない（最長は見出し側だけ）。
    expect(html).not.toContain("最長");
    // 依頼文と案件名は従来どおり出る。
    expect(html).toContain("この内容で進めてよいか確認してください");
    expect(html).toContain("確認してほしい案件");
  });

  test("非ヒーロー（保持カード）には個別の待ち時間を出さない", () => {
    const html = renderItemCard(makeItem(), { compact: true });
    expect(html).not.toContain("2時間30分待ち");
  });

  test("ソース：個別待ちチップは廃止し、待ちは状態行へ一本化（W1）", () => {
    // W1：heroWaitMinutes の計算と「N分待ち」チップを廃止。
    // 待ち時間の表示は waitingStatusLineText（状態行）に集約。
    expect(appSource).not.toContain("const heroWaitMinutes = (() => {");
    expect(appSource).not.toContain(
      "{formatWaitMinutes(heroWaitMinutes)}待ち",
    );
    expect(appSource).toContain("export function waitingStatusLineText(");
  });
});
