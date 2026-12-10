// 報告のコンパクトな行（タブ集約T1・subtask 1975）の回帰テスト。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  formatReportTime,
  isReportToday,
  LatestReportBlock,
  type CompactReportInput,
} from "./reportRows";

const NOW = new Date(2026, 10, 30, 6, 30); // 2026-11-30 06:30（ローカル）

function item(partial: Partial<CompactReportInput> & { id: number }): CompactReportInput {
  return {
    title: `案件${partial.id}`,
    category: "テスト",
    report_updated_at: null,
    ...partial,
  };
}

describe("isReportToday", () => {
  test("今日の報告は true", () => {
    expect(
      isReportToday(item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }), NOW),
    ).toBe(true);
  });

  test("昨日の報告は false", () => {
    expect(
      isReportToday(item({ id: 2, report_updated_at: "2026-11-29T22:00:00+09:00" }), NOW),
    ).toBe(false);
  });

  test("日時が無ければ false", () => {
    expect(isReportToday(item({ id: 3 }), NOW)).toBe(false);
  });
});

describe("formatReportTime", () => {
  test("今日なら HH:MM だけ", () => {
    expect(
      formatReportTime(item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }), NOW),
    ).toBe("06:12");
  });

  test("今日以外なら M/D HH:MM", () => {
    expect(
      formatReportTime(item({ id: 2, report_updated_at: "2026-11-29T22:05:00+09:00" }), NOW),
    ).toBe("11/29 22:05");
  });

  test("日時が無ければ null", () => {
    expect(formatReportTime(item({ id: 3 }), NOW)).toBeNull();
  });
});

describe("UTC（Z付き）で届く実データの表示（2026-12-01 本人指摘の回帰）", () => {
  // サーバーは report_updated_at を toISOString()（UTC）で返す。
  // 文字列をそのまま読むと 9 時間ずれる。本人のスクショ
  // （12月1日 05:35 JST）の実例で固定する。
  const NOW_JST = new Date("2026-12-01T05:35:00+09:00");

  test("UTC 17:30 は翌日 02:30 で今日の報告になる", () => {
    const it = item({ id: 1, report_updated_at: "2026-11-30T17:30:00.000Z" });
    expect(isReportToday(it, NOW_JST)).toBe(true);
    expect(formatReportTime(it, NOW_JST)).toBe("02:30");
  });

  test("UTC 11月29日 17:19 は 11/30 02:19 と出す", () => {
    const it = item({ id: 2, report_updated_at: "2026-11-29T17:19:00.000Z" });
    expect(isReportToday(it, NOW_JST)).toBe(false);
    expect(formatReportTime(it, NOW_JST)).toBe("11/30 02:19");
  });
});

// 第4章「報告」の面の中身（subtask 1999、統合案 §4 第4章）：
// 最新報告が主役（17px/700・最大2行＋種別と時刻）、残りの
// 本日分は下に続ける。
describe("LatestReportBlock", () => {
  test("先頭が最新報告として大きく出て、残りも続く", () => {
    const html = renderToStaticMarkup(
      <LatestReportBlock
        items={[
          item({ id: 1, report_updated_at: "2026-11-30T06:12:00+09:00" }),
          item({ id: 2, report_updated_at: "2026-11-30T05:00:00+09:00" }),
        ]}
        now={NOW}
        onOpenItem={() => {}}
        emptyText="本日の報告はまだありません"
      />,
    );
    expect(html).toContain("案件1");
    expect(html).toContain("案件2");
    expect(html).toContain("テスト");
    expect(html).toContain("06:12");
    expect(html).toContain("text-[17px] font-bold");
    expect(html).toContain("line-clamp-2");
    expect(html).not.toContain("本日の報告はまだありません");
  });

  test("0件なら空状態を1行出す", () => {
    const html = renderToStaticMarkup(
      <LatestReportBlock
        items={[]}
        now={NOW}
        onOpenItem={() => {}}
        emptyText="本日の報告はまだありません"
      />,
    );
    expect(html).toContain("本日の報告はまだありません");
  });
});
