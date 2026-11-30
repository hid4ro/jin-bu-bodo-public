// 今日の予定（タブ集約T1・subtask 1975）の回帰テスト。
// 受け入れ条件：
// - 締切が今日の案件・開始予定が今日の案件・期間が今日を含む
//   案件が出る。完了案件は出ない。
// - 1案件につき1行で、種別の優先は 締切 ＞ 開始予定 ＞ 期間中。
// - 並びは時刻の早い順で、時刻の無い行は後ろへ。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  calendarDaysUntil,
  collectTodayPlans,
  deadlineDaysLabel,
  groupTodayPlans,
  isoDateKey,
  localDateKey,
  TodayPlanRows,
  type TodayPlan,
  type TodayPlanInput,
} from "./todayPlans";

const NOW = new Date(2026, 10, 30, 6, 30); // 2026-11-30 06:30（ローカル）

function item(partial: Partial<TodayPlanInput> & { id: number }): TodayPlanInput {
  return {
    title: `案件${partial.id}`,
    category: "テスト",
    status: null,
    deadline: null,
    est_start_at: null,
    est_end_at: null,
    people: null,
    ...partial,
  };
}

describe("localDateKey / isoDateKey", () => {
  test("now のローカル日付を YYYY-MM-DD で返す", () => {
    expect(localDateKey(NOW)).toBe("2026-11-30");
  });

  test("ISO 文字列の日付部分だけを抜く", () => {
    expect(isoDateKey("2026-11-30T07:30:00+09:00")).toBe("2026-11-30");
    expect(isoDateKey("2026-11-30")).toBe("2026-11-30");
    expect(isoDateKey(null)).toBeNull();
    expect(isoDateKey("not-a-date")).toBeNull();
  });
});

describe("collectTodayPlans", () => {
  test("締切が今日の案件が出る（時刻つき）", () => {
    const plans = collectTodayPlans(
      [item({ id: 1, deadline: "2026-11-30T12:00:00+09:00" })],
      NOW,
    );
    expect(plans).toEqual([
      {
        id: 1,
        title: "案件1",
        category: "テスト",
        people: null,
        kind: "締切",
        time: "12:00",
      },
    ]);
  });

  test("締切が今日で日付だけの値は終日（time null）", () => {
    const plans = collectTodayPlans(
      [item({ id: 1, deadline: "2026-11-30" })],
      NOW,
    );
    expect(plans[0]?.kind).toBe("締切");
    expect(plans[0]?.time).toBeNull();
  });

  test("開始予定が今日の案件が出る", () => {
    const plans = collectTodayPlans(
      [item({ id: 2, est_start_at: "2026-11-30T09:00:00+09:00" })],
      NOW,
    );
    expect(plans[0]?.kind).toBe("開始予定");
    expect(plans[0]?.time).toBe("09:00");
  });

  test("期間が今日を含む案件は「期間中」で出る", () => {
    const plans = collectTodayPlans(
      [
        item({
          id: 3,
          est_start_at: "2026-11-28T10:00:00+09:00",
          est_end_at: "2026-12-02T10:00:00+09:00",
        }),
      ],
      NOW,
    );
    expect(plans[0]?.kind).toBe("期間中");
    expect(plans[0]?.time).toBeNull();
  });

  test("期間の終了が今日より前なら出ない", () => {
    const plans = collectTodayPlans(
      [
        item({
          id: 4,
          est_start_at: "2026-11-25T10:00:00+09:00",
          est_end_at: "2026-11-29T10:00:00+09:00",
        }),
      ],
      NOW,
    );
    expect(plans).toEqual([]);
  });

  test("完了案件は出ない", () => {
    const plans = collectTodayPlans(
      [
        item({
          id: 5,
          status: "完了",
          deadline: "2026-11-30T12:00:00+09:00",
        }),
      ],
      NOW,
    );
    expect(plans).toEqual([]);
  });

  test("締切も開始予定も今日なら締切が優先され1行だけ", () => {
    const plans = collectTodayPlans(
      [
        item({
          id: 6,
          deadline: "2026-11-30T18:00:00+09:00",
          est_start_at: "2026-11-30T09:00:00+09:00",
        }),
      ],
      NOW,
    );
    expect(plans.length).toBe(1);
    expect(plans[0]?.kind).toBe("締切");
  });

  test("並びは時刻の早い順で、時刻の無い行は後ろへ", () => {
    const plans = collectTodayPlans(
      [
        item({ id: 7, deadline: "2026-11-30T18:00:00+09:00" }),
        item({ id: 8, est_start_at: "2026-11-30T09:00:00+09:00" }),
        item({
          id: 9,
          est_start_at: "2026-11-28T10:00:00+09:00",
          est_end_at: "2026-12-02T10:00:00+09:00",
        }),
      ],
      NOW,
    );
    expect(plans.map((p) => p.id)).toEqual([8, 7, 9]);
  });

  test("明日以降の締切・開始予定は出ない", () => {
    const plans = collectTodayPlans(
      [
        item({ id: 10, deadline: "2026-12-01T12:00:00+09:00" }),
        item({ id: 11, est_start_at: "2026-12-03T09:00:00+09:00" }),
      ],
      NOW,
    );
    expect(plans).toEqual([]);
  });
});

// 締切の残り日数（subtask 1999、統合案 §6）：基準は暦日ベース
// （時刻を切り捨てて日付同士の差で数える）で確定したことの固定。
describe("calendarDaysUntil / deadlineDaysLabel（暦日ベース）", () => {
  test("当日の締切は時刻にかかわらず 0（今日）", () => {
    expect(calendarDaysUntil("2026-11-30T00:01:00+09:00", NOW)).toBe(0);
    expect(calendarDaysUntil("2026-11-30T23:59:00+09:00", NOW)).toBe(0);
    expect(deadlineDaysLabel(0)).toBe("今日");
  });

  test("翌日は 1（明日）、3日後は「あと3日」", () => {
    expect(calendarDaysUntil("2026-12-01T00:00:00+09:00", NOW)).toBe(1);
    expect(deadlineDaysLabel(1)).toBe("明日");
    expect(calendarDaysUntil("2026-12-03T12:00:00+09:00", NOW)).toBe(3);
    expect(deadlineDaysLabel(3)).toBe("あと3日");
  });

  test("過去日は負数になり、ラベルは「超過」", () => {
    expect(calendarDaysUntil("2026-11-29T23:59:00+09:00", NOW)).toBe(-1);
    expect(deadlineDaysLabel(-1)).toBe("超過");
  });

  test("読めない値・null は null", () => {
    expect(calendarDaysUntil(null, NOW)).toBeNull();
    expect(calendarDaysUntil("not-a-date", NOW)).toBeNull();
  });
});

// 予定のグルーピング（subtask 1999、統合案 §4 第3章）：区分
// ラベルは小見出しに1回だけ。グループ順は種別の優先で固定し、
// グループ内は時刻順を保つ。
describe("groupTodayPlans", () => {
  const plan = (partial: Partial<TodayPlan> & { id: number }): TodayPlan => ({
    title: `案件${partial.id}`,
    category: "テスト",
    people: null,
    kind: "期間中",
    time: null,
    ...partial,
  });

  test("グループは 締切→開始予定→期間中 の順で、空グループは出ない", () => {
    const groups = groupTodayPlans([
      plan({ id: 1, kind: "期間中" }),
      plan({ id: 2, kind: "締切", time: "12:00" }),
      plan({ id: 3, kind: "開始予定", time: "09:00" }),
      plan({ id: 4, kind: "締切", time: "18:00" }),
    ]);
    expect(groups.map((g) => g.kind)).toEqual(["締切", "開始予定", "期間中"]);
    // グループ内は入力（時刻順）の並びを保つ。
    expect(groups[0]?.plans.map((p) => p.id)).toEqual([2, 4]);
  });

  test("TodayPlanRows は区分見出しを1回だけ（件数つき）出す", () => {
    const html = renderToStaticMarkup(
      <TodayPlanRows
        plans={[
          plan({ id: 1, kind: "期間中" }),
          plan({ id: 2, kind: "期間中" }),
        ]}
        onOpenItem={() => {}}
        emptyText="今日の予定はありません"
      />,
    );
    expect(html.split("期間中").length - 1).toBe(1);
    expect(html).toContain("2件");
    // 予定は面で囲まない（背景に直接置く）。
    expect(html).not.toContain("bg-[var(--surface)]");
  });
});

describe("TodayPlanRows", () => {
  const plans: TodayPlan[] = [
    {
      id: 1,
      title: "案件1",
      category: "テスト",
      people: "みゅーちゃん",
      kind: "締切",
      time: "12:00",
    },
    {
      id: 2,
      title: "案件2",
      category: "テスト",
      people: null,
      kind: "期間中",
      time: null,
    },
  ];

  test("行には時刻・案件名・カテゴリ・担当が出る", () => {
    const html = renderToStaticMarkup(
      <TodayPlanRows
        plans={plans}
        onOpenItem={() => {}}
        emptyText="今日の予定はありません"
      />,
    );
    expect(html).toContain("12:00");
    expect(html).toContain("案件1");
    expect(html).toContain("テスト");
    expect(html).toContain("みゅーちゃん");
    // 時刻の無い行は種別が出る。
    expect(html).toContain("期間中");
    expect(html).not.toContain("今日の予定はありません");
  });

  test("0件なら空状態を1行出す", () => {
    const html = renderToStaticMarkup(
      <TodayPlanRows
        plans={[]}
        onOpenItem={() => {}}
        emptyText="今日の予定はありません"
      />,
    );
    expect(html).toContain("今日の予定はありません");
  });

  // タブ集約T5指摘3件目・subtask 1981：長い案件名の専用テスト。
  // 空白の無い長い名前でも、タイトル行は折り返して（[overflow-wrap:
  // anywhere]）全文が出る。jsdom では実寸のはみ出しは測れないため、
  // 折り返しクラスと全文の存在で見る。
  test("空白の無い長い案件名でも折り返して全文が出る", () => {
    const longTitle = "あ".repeat(120);
    const html = renderToStaticMarkup(
      <TodayPlanRows
        plans={[
          {
            id: 1,
            title: longTitle,
            category: "テスト",
            people: null,
            kind: "締切",
            time: "12:00",
          },
        ]}
        onOpenItem={() => {}}
        emptyText="今日の予定はありません"
      />,
    );
    expect(html).toContain(longTitle);
    expect(html).toContain("[overflow-wrap:anywhere]");
  });
});
