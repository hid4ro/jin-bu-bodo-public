// 報告の全文一覧シート（タブ集約T2・subtask 1980）の回帰テスト。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  REPORT_SHEET_INITIAL_COUNT,
  ReportListSheet,
  ReportSheetExpanded,
  collectOpenedReportMs,
  formatReportGroupLabel,
  groupReportSheetItems,
  maxOpenedReportMs,
  newestUnreadReportId,
  reportSheetIsUnread,
  reportSheetTimeLabel,
  unreadReportIds,
  visibleReportSheetItems,
  type ReportSheetItem,
} from "./reportSheet";

const NOW = new Date(2026, 10, 30, 6, 30); // 2026-11-30 06:30（ローカル）

function item(partial: Partial<ReportSheetItem> & { id: number }): ReportSheetItem {
  return {
    title: `案件${partial.id}`,
    category: "テスト",
    report_updated_at: null,
    updated_at: "2026-11-30T06:00:00+09:00",
    deliverable_url: null,
    deliverable_label: null,
    ...partial,
  };
}

describe("formatReportGroupLabel", () => {
  test("今日は「今日」", () => {
    expect(formatReportGroupLabel("2026-11-30", NOW)).toBe("今日");
  });

  test("昨日は「昨日」", () => {
    expect(formatReportGroupLabel("2026-11-29", NOW)).toBe("昨日");
  });

  test("それ以外は M月D日（曜）", () => {
    // 2026-11-28 は土曜日。
    expect(formatReportGroupLabel("2026-11-28", NOW)).toBe("11月28日（土）");
  });
});

describe("groupReportSheetItems", () => {
  test("日付ごとに分け、新しい順を保つ", () => {
    const groups = groupReportSheetItems(
      [
        item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
        item({ id: 2, report_updated_at: "2026-11-30T05:00:00+09:00" }),
        item({ id: 3, report_updated_at: "2026-11-29T22:05:00+09:00" }),
      ],
      NOW,
    );
    expect(groups.map((g) => g.label)).toEqual(["今日", "昨日"]);
    expect(groups[0]?.items.map((i) => i.id)).toEqual([1, 2]);
    expect(groups[1]?.items.map((i) => i.id)).toEqual([3]);
  });

  test("report_updated_at が無ければ updated_at で分ける", () => {
    const groups = groupReportSheetItems(
      [item({ id: 1, updated_at: "2026-11-29T10:00:00+09:00" })],
      NOW,
    );
    expect(groups.map((g) => g.label)).toEqual(["昨日"]);
  });
});

describe("reportSheetTimeLabel", () => {
  test("report_updated_at の HH:MM を出す", () => {
    expect(
      reportSheetTimeLabel(
        item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
      ),
    ).toBe("06:12");
  });

  test("report_updated_at が無ければ updated_at の HH:MM で代用する", () => {
    expect(
      reportSheetTimeLabel(
        item({ id: 1, updated_at: "2026-11-29T22:05:00+09:00" }),
      ),
    ).toBe("22:05");
  });

  test("時刻部分が無ければ null", () => {
    expect(
      reportSheetTimeLabel(item({ id: 1, updated_at: "2026-11-29" })),
    ).toBeNull();
  });
});

describe("UTC（Z付き）で届く実データの表示（2026-12-01 本人指摘の回帰）", () => {
  // サーバーは report_updated_at / updated_at を toISOString()
  // （UTC）で返す。文字列をそのまま読むと 9 時間早く表示され、
  // 日付グループまでずれていた。本人のスクショ（12月1日 05:35
  // JST）の実例で固定する。
  const NOW_JST = new Date("2026-12-01T05:35:00+09:00");

  test("UTC 17:30 は翌日 02:30（今日）になる", () => {
    const groups = groupReportSheetItems(
      [item({ id: 1, report_updated_at: "2026-11-30T17:30:00.000Z" })],
      NOW_JST,
    );
    expect(groups.map((g) => g.label)).toEqual(["今日"]);
    expect(
      reportSheetTimeLabel(
        item({ id: 1, report_updated_at: "2026-11-30T17:30:00.000Z" }),
      ),
    ).toBe("02:30");
  });

  test("UTC 11:23 は同日 20:23（昨日）になる", () => {
    const groups = groupReportSheetItems(
      [item({ id: 1, report_updated_at: "2026-11-30T11:23:00.000Z" })],
      NOW_JST,
    );
    expect(groups.map((g) => g.label)).toEqual(["昨日"]);
    expect(
      reportSheetTimeLabel(
        item({ id: 1, report_updated_at: "2026-11-30T11:23:00.000Z" }),
      ),
    ).toBe("20:23");
  });

  test("UTC 11月29日 17:19 は 11月30日 02:19（昨日）になる", () => {
    const groups = groupReportSheetItems(
      [item({ id: 1, report_updated_at: "2026-11-29T17:19:00.000Z" })],
      NOW_JST,
    );
    expect(groups.map((g) => g.label)).toEqual(["昨日"]);
    expect(
      reportSheetTimeLabel(
        item({ id: 1, report_updated_at: "2026-11-29T17:19:00.000Z" }),
      ),
    ).toBe("02:19");
  });
});

describe("visibleReportSheetItems", () => {
  test("最初は20件まで", () => {
    const items = Array.from({ length: 25 }, (_, i) => item({ id: i + 1 }));
    expect(visibleReportSheetItems(items, false)).toHaveLength(
      REPORT_SHEET_INITIAL_COUNT,
    );
    expect(visibleReportSheetItems(items, false)[0]?.id).toBe(1);
    expect(visibleReportSheetItems(items, true)).toHaveLength(25);
  });
});

describe("reportSheetIsUnread", () => {
  test("最後に見た時刻より新しい報告は未読", () => {
    expect(
      reportSheetIsUnread(
        item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
        new Date("2026-11-30T06:00:00+09:00").getTime(),
      ),
    ).toBe(true);
  });

  test("最後に見た時刻より古い報告は既読", () => {
    expect(
      reportSheetIsUnread(
        item({ id: 1, report_updated_at: "2026-11-29T22:05:00+09:00" }),
        new Date("2026-11-30T06:00:00+09:00").getTime(),
      ),
    ).toBe(false);
  });

  test("日時が無ければ未読にしない", () => {
    expect(reportSheetIsUnread(item({ id: 1 }), 0)).toBe(false);
  });
});

describe("collectOpenedReportMs / maxOpenedReportMs", () => {
  // AI Studioレビュー・高①の修正（subtask 1986）：既読化は閲覧中では
  // なくシートを閉じるときにまとめて行う。ためる対象は report_updated_at
  // のある報告だけで、無い報告は updated_at で代用しない。
  test("report_updated_at のある報告はためる", () => {
    const opened = collectOpenedReportMs(
      [],
      item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
    );
    expect(opened).toEqual([
      new Date("2026-11-30T06:12:00+09:00").getTime(),
    ]);
  });

  test("report_updated_at の無い報告はためない（updated_at が新しくても）", () => {
    // フォールバック罠の回帰：report_updated_at が null なのに
    // updated_at が新しい報告を開いただけで、他の未読まで既読に
    // 飛ばされていた。未読判定（reportSheetIsUnread）と同じく対象外。
    const opened = collectOpenedReportMs(
      [],
      item({ id: 1, updated_at: "2026-11-30T06:12:00+09:00" }),
    );
    expect(opened).toEqual([]);
    expect(maxOpenedReportMs(opened)).toBeNull();
  });

  test("日時が読めない報告はためない", () => {
    const opened = collectOpenedReportMs(
      [],
      item({ id: 1, report_updated_at: "not-a-date" }),
    );
    expect(opened).toEqual([]);
  });

  test("複数ためて最も新しい日時を取り出せる", () => {
    const opened = collectOpenedReportMs(
      collectOpenedReportMs(
        [],
        item({ id: 1, report_updated_at: "2026-11-29T22:05:00+09:00" }),
      ),
      item({ id: 2, report_updated_at: "2026-11-30T06:12:00+09:00" }),
    );
    expect(opened).toHaveLength(2);
    expect(maxOpenedReportMs(opened)).toBe(
      new Date("2026-11-30T06:12:00+09:00").getTime(),
    );
  });

  test("何も開いていなければ既読化しない（null）", () => {
    expect(maxOpenedReportMs([])).toBeNull();
  });
});

describe("unreadReportIds（subtask 2246、item 293 のやり直し）", () => {
  // 要約帯の数字タップ／第4章「全文一覧」から開くときに
  // initialExpandedIds へ渡す対象。未読すべてを新しい順のまま返す。
  const lastSeen = new Date("2026-11-30T05:30:00+09:00").getTime();

  test("未読が複数ある場合はすべて返す（新しい順のまま）", () => {
    expect(
      unreadReportIds(
        [
          item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
          item({ id: 2, report_updated_at: "2026-11-30T05:45:00+09:00" }),
          item({ id: 3, report_updated_at: "2026-11-30T05:00:00+09:00" }),
        ],
        lastSeen,
      ),
    ).toEqual([1, 2]);
  });

  test("未読が無ければ空配列", () => {
    expect(
      unreadReportIds(
        [item({ id: 1, report_updated_at: "2026-11-30T05:00:00+09:00" })],
        lastSeen,
      ),
    ).toEqual([]);
  });

  test("report_updated_at の無い報告は未読にしない", () => {
    expect(
      unreadReportIds(
        [item({ id: 1, updated_at: "2026-11-30T06:12:00+09:00" })],
        0,
      ),
    ).toEqual([]);
  });

  test("空配列なら空配列", () => {
    expect(unreadReportIds([], lastSeen)).toEqual([]);
  });
});

describe("newestUnreadReportId（subtask 2223、item 293）", () => {
  // 要約帯の数字タップ／第4章「全文一覧」から開くときに
  // initialExpandedId へ渡す対象。未読が複数ある場合の展開対象は
  // 「最新の未読1件」と決める。
  const lastSeen = new Date("2026-11-30T05:30:00+09:00").getTime();

  test("未読が複数ある場合は最も新しい未読のIDを返す", () => {
    expect(
      newestUnreadReportId(
        [
          item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
          item({ id: 2, report_updated_at: "2026-11-30T05:45:00+09:00" }),
          item({ id: 3, report_updated_at: "2026-11-30T05:00:00+09:00" }),
        ],
        lastSeen,
      ),
    ).toBe(1);
  });

  test("並びが新しい順でなくても書いた日時が最も新しい未読を返す", () => {
    expect(
      newestUnreadReportId(
        [
          item({ id: 2, report_updated_at: "2026-11-30T05:45:00+09:00" }),
          item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
        ],
        lastSeen,
      ),
    ).toBe(1);
  });

  test("未読が無ければ null", () => {
    expect(
      newestUnreadReportId(
        [item({ id: 1, report_updated_at: "2026-11-30T05:00:00+09:00" })],
        lastSeen,
      ),
    ).toBeNull();
  });

  test("report_updated_at の無い報告は未読にしない", () => {
    expect(
      newestUnreadReportId(
        [item({ id: 1, updated_at: "2026-11-30T06:12:00+09:00" })],
        0,
      ),
    ).toBeNull();
  });

  test("同日時の未読が複数ある場合は並びの先頭を取る", () => {
    expect(
      newestUnreadReportId(
        [
          item({ id: 7, report_updated_at: "2026-11-30T06:12:00+09:00" }),
          item({ id: 8, report_updated_at: "2026-11-30T06:12:00+09:00" }),
        ],
        lastSeen,
      ),
    ).toBe(7);
  });

  // subtask 2225（Google AI Studioレビュー指摘 d3）：境界ケース。
  test("空配列なら null", () => {
    expect(newestUnreadReportId([], lastSeen)).toBeNull();
  });

  test("書いた日時が読めない報告だけなら null（Number.isNaN 分岐）", () => {
    expect(
      newestUnreadReportId(
        [item({ id: 1, report_updated_at: "not-a-date" })],
        lastSeen,
      ),
    ).toBeNull();
  });

  test("書いた日時が読めない報告が混ざっても読める未読を返す", () => {
    expect(
      newestUnreadReportId(
        [
          item({ id: 1, report_updated_at: "not-a-date" }),
          item({ id: 2, report_updated_at: "2026-11-30T06:12:00+09:00" }),
        ],
        lastSeen,
      ),
    ).toBe(2);
  });
});

describe("ReportListSheet", () => {
  test("件数・日付グループ・行が出る", () => {
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={[
          item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
          item({ id: 2, report_updated_at: "2026-11-29T22:05:00+09:00" }),
        ]}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={(i) => `本文${i.id}`}
        onClose={() => {}}
      />,
    );
    expect(html).toContain("結果報告 2件");
    expect(html).toContain("今日");
    expect(html).toContain("昨日");
    expect(html).toContain("案件1");
    expect(html).toContain("案件2");
  });

  test("20件を超えると「さらに表示」が出る", () => {
    const items = Array.from({ length: 25 }, (_, i) => item({ id: i + 1 }));
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={items}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={() => "本文"}
        onClose={() => {}}
      />,
    );
    expect(html).toContain("さらに 5件を表示");
    expect(html).not.toContain("案件25");
  });

  test("0件なら空状態を出す", () => {
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={[]}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={() => "本文"}
        onClose={() => {}}
      />,
    );
    expect(html).toContain("結果報告はまだありません。");
  });

  // AI Studioレビュー・高①の修正（subtask 1986）：既読化は閲覧中では
  // なく閉じるときにまとめて行う。説明文もその動きに合わせる。
  test("説明文が「閉じるときにまとめて既読化」と一致する", () => {
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={[item({ id: 1 })]}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={() => "本文"}
        onClose={() => {}}
      />,
    );
    expect(html).toContain(
      "閉じるときに、開いた報告とそれ以前が既読になります。",
    );
    expect(html).not.toContain("本文を開いた報告から既読になります。");
  });

  // タブ集約T5指摘3件目・subtask 1981：長い案件名の専用テスト。
  // 空白の無い長い名前でも、タイトル行は折り返して（[overflow-wrap:
  // anywhere]）全文が出る。jsdom では実寸のはみ出しは測れないため、
  // 折り返しクラスと全文の存在で見る。
  test("空白の無い長い案件名でも折り返して全文が出る", () => {
    const longTitle = "あ".repeat(120);
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={[item({ id: 1, title: longTitle })]}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={() => "本文"}
        onClose={() => {}}
      />,
    );
    expect(html).toContain(longTitle);
    expect(html).toContain("[overflow-wrap:anywhere]");
  });

  // subtask 2021：ホームの報告行タップから開くときは、対象の報告を
  // 最初から展開して本文を見せる（編集フォームへは飛ばない）。
  test("initialExpandedId の報告だけが最初から展開される", () => {
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={[
          item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
          item({ id: 2, report_updated_at: "2026-11-30T05:00:00+09:00" }),
        ]}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={(i) => `本文${i.id}`}
        onClose={() => {}}
        initialExpandedId={2}
      />,
    );
    expect(html).toContain("本文2");
    expect(html).not.toContain("本文1");
    expect(html).toContain('aria-expanded="true"');
  });

  test("initialExpandedId が無ければ何も展開されない", () => {
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={[item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" })]}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={(i) => `本文${i.id}`}
        onClose={() => {}}
      />,
    );
    expect(html).not.toContain("本文1");
    expect(html).toContain('aria-expanded="false"');
  });

  // subtask 2246（item 293 のやり直し）：要約帯の数字タップから
  // 開くときは、未読すべてを initialExpandedIds として渡す（App 側
  // の openReportsSheet が unreadReportIds で決める）。subtask 2223
  // では最新の未読1件だけだったが、本人が実機で「１件目しか展開
  // されてない」とやり直しを出したため全未読へ広げた。閉じるときの
  // 既読化は現行ルール（本文を開いた報告とそれ以前が既読）のため、
  // ここでは展開の見た目だけを見る。
  test("数字タップ経路：未読すべてを initialExpandedIds に渡すと全部が展開されて開く", () => {
    const items = [
      item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
      item({ id: 2, report_updated_at: "2026-11-30T05:45:00+09:00" }),
      item({ id: 3, report_updated_at: "2026-11-30T05:00:00+09:00" }),
    ];
    const lastSeenMs = new Date("2026-11-30T05:30:00+09:00").getTime();
    // 数字タップ経路が渡す値は unreadReportIds の結果（未読すべて）。
    expect(unreadReportIds(items, lastSeenMs)).toEqual([1, 2]);
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={items}
        now={NOW}
        lastSeenMs={lastSeenMs}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={(i) => `本文${i.id}`}
        onClose={() => {}}
        initialExpandedIds={unreadReportIds(items, lastSeenMs)}
      />,
    );
    // 未読（本文1・本文2）は両方とも展開される。既読（本文3）は
    // 畳まれたまま。
    expect(html).toContain("本文1");
    expect(html).toContain("本文2");
    expect(html).not.toContain("本文3");
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-expanded="false"');
  });

  test("initialExpandedIds が無ければ何も展開されない（行タップ経路と共通）", () => {
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={[item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" })]}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={(i) => `本文${i.id}`}
        onClose={() => {}}
        initialExpandedIds={[]}
      />,
    );
    expect(html).not.toContain("本文1");
    expect(html).toContain('aria-expanded="false"');
  });

  // subtask 2037（本人の直接指示）：行は「最近の動き」と同じ
  // タイムライン形式。カードの箱は無く、左列に HH:MM、カテゴリは
  // タイトルの上の小さい補足、未読／既読はドット＋文字で出す。
  test("タイムライン形式：左列に時刻、カテゴリは補足、未読／既読が出る", () => {
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={[
          item({
            id: 1,
            category: "マスコット",
            report_updated_at: "2026-11-30T06:12:00+09:00",
          }),
          item({
            id: 2,
            category: "進捗ボード",
            report_updated_at: "2026-11-29T22:05:00+09:00",
          }),
        ]}
        now={NOW}
        lastSeenMs={new Date("2026-11-30T06:00:00+09:00").getTime()}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={() => "本文"}
        onClose={() => {}}
      />,
    );
    // 左列の時刻（HH:MM）と縦線。
    expect(html).toContain("06:12");
    expect(html).toContain("22:05");
    expect(html).toContain("left-[43px] top-3 w-px bg-[var(--border)]");
    expect(html).toContain("w-11 shrink-0");
    // カテゴリはタイトル本文より前に小さい補足として出る
    // （タイトル文字列は行ボタンの aria-label にも含まれるため、
    // 本文の出現位置「案件1</span>」と比べる）。
    expect(html.indexOf("マスコット")).toBeLessThan(
      html.indexOf("案件1</span>"),
    );
    // 未読は青い塗りドット＋「未読」、既読は中抜きドット＋「既読」。
    expect(html).toContain("未読");
    expect(html).toContain("既読");
    expect(html).toContain("var(--unread-report)");
    expect(html).toContain("rounded-full border-2 border-[var(--text)]");
    // カードの箱（角丸＋枠＋面）は行に付かない。
    expect(html).not.toContain(
      "rounded-xl border border-[var(--border)] bg-[var(--surface)]",
    );
  });

  test("初期展開の対象が21件目以降でも全件表示で本文が出る", () => {
    const items = Array.from({ length: 25 }, (_, i) => item({ id: i + 1 }));
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={items}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={(i) => `本文${i.id}`}
        onClose={() => {}}
        initialExpandedId={25}
      />,
    );
    expect(html).toContain("案件25");
    expect(html).toContain("本文25");
    expect(html).not.toContain("さらに");
  });

  // subtask 2246：未読が21件目以降にあっても、未読すべてが展開
  // された状態で開く（初期展開の対象が1件でも20件より後ろにあれば
  // 全件表示で開く）。
  test("initialExpandedIds に21件目以降の未読が含まれても全件表示で全部展開される", () => {
    const items = Array.from({ length: 25 }, (_, i) => item({ id: i + 1 }));
    const html = renderToStaticMarkup(
      <ReportListSheet
        items={items}
        now={NOW}
        lastSeenMs={0}
        onMarkRead={() => {}}
        onOpenItem={() => {}}
        renderBody={(i) => `本文${i.id}`}
        onClose={() => {}}
        initialExpandedIds={[1, 25]}
      />,
    );
    expect(html).toContain("案件25");
    expect(html).toContain("本文1");
    expect(html).toContain("本文25");
    expect(html).not.toContain("さらに");
  });
});

// AI Studioレビュー・後方互換(a)の修正（subtask 1985）：展開表示に
// URLなし成果物ラベルと添付ファイル一覧も出す。旧 ReportCard と
// 同じ出し方。行は折りたたまれた状態でしか描画できないため、展開
// 表示だけを切り出した ReportSheetExpanded を直接描画して見る。
describe("ReportSheetExpanded", () => {
  function renderExpanded(partial: Partial<ReportSheetItem> & { id: number }) {
    return renderToStaticMarkup(
      <ReportSheetExpanded
        item={item(partial)}
        renderBody={(i) => `本文${i.id}`}
        renderFiles={(i) => `添付${i.id}`}
        onOpenDetail={() => {}}
      />,
    );
  }

  test("URLなし・ラベルありの成果物は「成果物：ラベル」で出す", () => {
    const html = renderExpanded({ id: 1, deliverable_label: "設計メモ" });
    expect(html).toContain("成果物：設計メモ");
    expect(html).toContain("本文1");
  });

  test("URLありならリンクでラベルを出し、「成果物：」の前置きは付けない", () => {
    const html = renderExpanded({
      id: 1,
      deliverable_url: "https://example.com/x",
      deliverable_label: "設計メモ",
    });
    expect(html).toContain('href="https://example.com/x"');
    expect(html).toContain("設計メモ");
    expect(html).not.toContain("成果物：設計メモ");
  });

  test("URLもラベルも無ければ成果物の行は出ない", () => {
    const html = renderExpanded({ id: 1 });
    expect(html).not.toContain("成果物");
  });

  test("renderFiles が渡されれば展開表示に出る", () => {
    const html = renderExpanded({ id: 1 });
    expect(html).toContain("添付1");
  });

  test("renderFiles が無くても展開表示は出る", () => {
    const html = renderToStaticMarkup(
      <ReportSheetExpanded
        item={item({ id: 1 })}
        renderBody={() => "本文"}
        onOpenDetail={() => {}}
      />,
    );
    expect(html).toContain("本文");
    expect(html).toContain("案件の詳細を開く");
  });
});
