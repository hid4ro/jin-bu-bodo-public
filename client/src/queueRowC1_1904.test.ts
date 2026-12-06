// C1：畳んだキューカードの情報量整理（item 69 subtask 1904）。
// 仕様の正は card_detail_clutter_integration_20261129.md の C1 行
// （2026-11-29 三者面談の統合確定＋本人決定）。
// 畳んだキューカードは2段だけにする：
// - 1段目：タイトル＋作業中表示（＋未回答の確認依頼がある時
//   だけタイトル横に小さな「確認待ち」の印、＋「次に着手」の印）
// - 2段目：「次：」＋1行（＋作業中の時は「作業中：」1行）
// - 最下段（sub 2017、2026-11-30 くろにゃん案 回答①）：作業中の
//   行だけ顔（32px）＋進捗バーを1人1段で出す。タイトル直下の顔の
//   並びは廃止。待ち行にはバーを出さない（未着手のサブタスクだけ
//   の行に 0% のバーが出る旧仕様は sub 2017 で置き換えた。
//   設計書⑥-②「待ち行にはバーを出さない」どおり）。
// 外したもの（行き先は展開時の詳細へ）：「応答を取り消す」ボタン、
// 確認依頼の状態行、「キュー内」チップ、サブタスクの N/M 数字、
// 締切・固定中・「⚠ 確認が必要」のメタ行。
// 順位なしの行（その他の案件）は従来どおり（メタ行あり・「次」
// なし・バーなし）で、ピクセル同一に保つ。
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClientProvider } from "@tanstack/react-query";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  QueueRow,
  firstNextLine,
  type Item,
  type SummaryItem,
} from "./App";

const NOW = new Date("2026-12-01T03:30:00+09:00");

// waitingW1_1884.test.ts と同じ fixture の形（QueueRow が触る欄を
// 全部持つ）。status はキュー行なので null、rank あり。
function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  const item = {
    id: 77,
    category: "UI改修",
    title: "進捗ボード UI改善",
    status: null,
    waiting_request_id: null,
    waiting_request: null,
    waiting_listed: false,
    waiting_lifecycle: null,
    work_availability: null,
    queue_excluded: false,
    queue_cleanup_candidate: false,
    queue_cleanup_hold: false,
    permanent_mission: false,
    homework_default: false,
    priority: "中",
    rank: 3,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: "次の手順を書く",
    next_title: "次のサブタスク名",
    next_startable_title: null,
    report: null,
    report_updated_at: null,
    people: "はなちゃん",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-12-01T03:20:00",
    content_updated_at: "2026-12-01T03:20:00",
    subtasks: [],
    files: [],
    subtask_count: 2,
    subtask_done_count: 1,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
  };
  return { ...item, ...overrides } as unknown as SummaryItem;
}

// 作業中サブタスクの fixture。NOW の30分前に開始、10分前に更新
// されたため「確認が必要」にはならない（3時間ルール）。
function renderQueueRow(item: SummaryItem, extra: object = {}) {
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: spaceQueryClient },
      createElement(QueueRow, {
        item,
        now: NOW,
        expanded: false,
        onToggle: () => {},
        onEdit: () => {},
        inSheet: true,
        ...extra,
      }),
    ),
  );
}



// sub 2328 のあいすたんレビュー裏取り（2026-12-05）で追加した境界の
// 固定。あいすたん提示のテストチェックリストのうち、従来テストで
// 固定されていなかった分（done の絶対優先の件数版、total が 0・
// NaN のときの件数方式スキップ、負の記録%のクランプ、est が 0・
// 負値のときの目安、worked_seconds のみで start_at が無いケース、
// worked_seconds の負値ガード）。




describe("firstNextLine（「次」は先頭の1行だけ）", () => {
  test("複数行なら先頭の空でない行だけ", () => {
    expect(firstNextLine("一行目\n二行目\n三行目")).toBe("一行目");
    expect(firstNextLine("\n  二行目\n三行目")).toBe("二行目");
  });

  test("1行ならそのまま", () => {
    expect(firstNextLine("次のサブタスク名")).toBe("次のサブタスク名");
  });

  test("空・空白だけ・null は null", () => {
    expect(firstNextLine("")).toBeNull();
    expect(firstNextLine("  \n \n")).toBeNull();
    expect(firstNextLine(null)).toBeNull();
    expect(firstNextLine(undefined)).toBeNull();
  });
});

describe("畳んだキューカードの最終形（C1）", () => {










  test("サブタスクが存在しない行にバーが出ない", () => {
    const html = renderQueueRow(makeItem({}));
    expect(html).not.toContain('role="progressbar"');
  });







  test("展開時の「応答を取り消す」は畳んだ行に出ない", () => {
    const html = renderQueueRow(
      makeItem({
        waiting_request_id: "r1",
        waiting_request: openWaitingRequest,
        waiting_listed: true,
        waiting_lifecycle: completedLifecycle,
      }),
    );
    expect(html).not.toContain("取り消す");
  });



  // 再レビュー指摘の穴①：順位なし行×確認依頼。タイトル横の
  // 「確認待ち」とメタ行の「対応待ち」が二重に出ていたため、
  // タイトル横の印は順位ありの行だけに絞った。
  test("順位なし行×確認依頼：メタ行の「対応待ち」だけ出て「確認待ち」は出ない", () => {
    const html = renderQueueRow(
      makeItem({
        rank: null,
        status: "対応待ち",
        waiting_request_id: "r1",
        waiting_request: openWaitingRequest,
        waiting_listed: true,
        waiting_lifecycle: awaitingLifecycle,
      }),
    );
    expect(html).toContain("対応待ち");
    expect(html).not.toContain("確認待ち");
  });

  // 再レビュー指摘の穴②：展開時。行の「次」1行と進捗バーは
  // 畳んだ時だけのもので、展開時は詳細上部の集計バーが担う。

});

describe("畳んだキューカードのソース文面（C1）", () => {
  const appSource = readFileSync(join(__dirname, "App.tsx"), "utf-8");
  const queueRowBlock = (() => {
    const start = appSource.indexOf("function QueueRowView(");
    const end = appSource.indexOf("const QueueRow = memo", start);
    return appSource.slice(start, end);
  })();

  test("メタ行は順位なしの分岐にだけ残る", () => {
    // メタ行は shownRank == null の分岐にだけ残る。
    expect(queueRowBlock).toContain("shownRank == null");
    const metaStart = queueRowBlock.indexOf(
      "{!detailOpen && shownRank == null && (",
    );
    expect(metaStart).toBeGreaterThanOrEqual(0);
    const metaEnd = queueRowBlock.indexOf(
      "{/* C1：畳んだキューカードの2段目。",
      metaStart,
    );
    expect(metaEnd).toBeGreaterThan(metaStart);
    const metaBlock = queueRowBlock.slice(metaStart, metaEnd);
    expect(metaBlock).toContain("サブタスク");
    expect(metaBlock).toContain("締切");
    // 「固定中」は詳細ヘッダーへ移したためメタ行には無い。
    expect(metaBlock).not.toContain("固定中");
  });

  test("行に「確認依頼：」の文言が無い（1824 の断言を維持）", () => {
    expect(queueRowBlock).not.toContain("確認依頼：");
  });
});
