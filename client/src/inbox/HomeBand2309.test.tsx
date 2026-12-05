// subtask 2309（2026-12-05、item 301）の受け入れテスト。
// 本人＋くろこ先生で決定した要約帯改修：
// - 数字下の色バー（下線）を全部外す
// - 空いた分で数字を拡大（最大段の上限は旧 68px にバー撤去で
//   空いた 13px を足した 81px まで。約1.19倍。subtask 2312 で
//   88px（約1.3倍）から抑制。390px 幅で3桁×3が1行に収まる
//   範囲が上限）
// - 帯の高さは上げない／同数同サイズ・逆転なしは維持
// - 代替：①タップ時の色フィードバック ②マス間の薄い縦線
//   ③0のマスを少し薄くする ④確認依頼>=1のときだけそのマスに地
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BAND_ZERO_CELL_OPACITY,
  bandNumberFontPxAt,
  bandNumberFontSizeAt,
  bandNumberWidthPxAt,
  InboxHome,
} from "./Home";

const themeSource = readFileSync(
  join(import.meta.dir, "../theme.css"),
  "utf8",
);
const homeSource = readFileSync(join(import.meta.dir, "Home.tsx"), "utf8");

// 390px 幅のセル幅（subtask 2312 で導出を直した。あいすたん
// レビュー P2-3：旧 106px は縦線・面の余白を引いていなかった）。
// 画面390 − ページ余白20px×2 − 帯の px-1 4px×2 ＝ 342px の中に、
// セル3つ＋縦線2本（1px）＋ gap 12px×4 が並ぶ。セルは負マージン
// -4px×2 で外枠が 8px 広がるため、ボーダーボックス幅は
// (342 − 12×4 − 1×2 ＋ 8×3) / 3 ≒ 105px。数字が入る内容幅は
// さらに padding 10px×2 を引いた約85px。
const CELL_WIDTH_AT_390 = 105;
const CELL_INNER_WIDTH_AT_390 = 85;
// 320px 幅のセル幅（同じ導出）：(320 − 40 − 8 − 48 − 2 ＋ 24) / 3 ＝ 82。
const CELL_WIDTH_AT_320 = 82;

function renderBand(counts: {
  waitingCount: number;
  workingCount: number;
  unreadReportCount: number;
}): string {
  const noop = () => {};
  return renderToStaticMarkup(
    <InboxHome
      waitingCount={counts.waitingCount}
      workingCount={counts.workingCount}
      unreadReportCount={counts.unreadReportCount}
      longestWaiting={null}
      onOpenWaiting={noop}
      onOpenReports={noop}
      onOpenReportsTab={noop}
      waitingHasDisplay={false}
      onOpenList={noop}
      onOpenValidation={noop}
      onOpenPlans={noop}
      onOpenFiles={noop}
      totalReportCount={0}
      overlayOpen={false}
      waitingSlot={null}
      liveSlot={null}
      queueSlot={null}
      sectionsSlot={null}
      poolHeadSlot={null}
      queueCount={0}
      todayPlansSlot={null}
      poolSlot={null}
      todayReportsSlot={null}
    />,
  );
}

function countOccurrences(html: string, needle: string): number {
  return html.split(needle).length - 1;
}

describe("要約帯のバー全廃（subtask 2309）", () => {
  test("バーが描画されない（ vis-bar-anim が出ない）", () => {
    const html = renderBand({
      waitingCount: 5,
      workingCount: 3,
      unreadReportCount: 13,
    });
    expect(html).not.toContain("vis-bar-anim");
    // バー撤去に合わせて CSS 側のバー定義も残っていない。
    expect(themeSource).not.toContain(".vis-bar-anim");
    expect(homeSource).not.toContain("vis-bar-anim");
  });

  test("数字が拡大される：390px で現行上限（68px）を超え、約1.19倍の天井は超えない", () => {
    const px = bandNumberFontPxAt(13, [13, 3, 0], 390);
    expect(px).toBeGreaterThan(68);
    expect(px).toBeLessThanOrEqual(68 * 1.19);
    // 広い画面でも上限は 81px（68px にバー撤去で空いた 13px を足した値）。
    expect(bandNumberFontPxAt(13, [13, 3, 0], 1280)).toBe(81);
    expect(bandNumberFontSizeAt(13, [13, 3, 0])).toBe(
      "clamp(34px, 20.5vw, 81px)",
    );
  });

  test("390px 幅で3桁×3が1行に収まる（上限の検算）", () => {
    const counts = [123, 123, 123];
    for (const c of counts) {
      // 3桁は数字が内容幅（padding を引いた内側）に収まる。
      expect(bandNumberWidthPxAt(c, counts, 390)).toBeLessThanOrEqual(
        CELL_INNER_WIDTH_AT_390,
      );
    }
    // 2桁の最大段も390pxのセル幅に収まる。数字は padding 域
    // （10px）まで使ってよく、クリッピングは無いため比べるのは
    // ボーダーボックス幅。さらに数字の右端（padding-left 10px
    // ＋数字幅）が縦線（ボーダーボックス右端＋gap 12px）に
    // 届かないことも確認する。
    const twoDigitWidth = bandNumberWidthPxAt(13, [13, 3, 0], 390);
    expect(twoDigitWidth).toBeLessThanOrEqual(CELL_WIDTH_AT_390);
    expect(twoDigitWidth + 10).toBeLessThanOrEqual(CELL_WIDTH_AT_390 + 12);
    // 320px でも2桁がセル幅に収まる。
    expect(bandNumberWidthPxAt(12, [12, 3, 0], 320)).toBeLessThanOrEqual(
      CELL_WIDTH_AT_320,
    );
  });

  test("[108,3,0] で逆転しない・同数同サイズは維持される", () => {
    const counts = [108, 3, 0];
    for (const width of [320, 390, 1280]) {
      expect(bandNumberFontPxAt(108, counts, width)).toBeGreaterThanOrEqual(
        bandNumberFontPxAt(3, counts, width),
      );
      expect(bandNumberFontPxAt(3, counts, width)).toBeGreaterThanOrEqual(
        bandNumberFontPxAt(0, counts, width),
      );
    }
    // 同値（1・1）は同じ clamp になる：片方はリテラルで、もう片方
    // は並び順を変えた counts で確認する（同じ式の自己比較にしない）。
    expect(bandNumberFontSizeAt(1, [10, 1, 1])).toBe(
      "clamp(28px, 16vw, 65px)",
    );
    expect(bandNumberFontSizeAt(1, [1, 10, 1])).toBe(
      "clamp(28px, 16vw, 65px)",
    );
    // 全て同値なら全て最大の段。
    expect(bandNumberFontSizeAt(5, [5, 5, 5])).toBe(
      "clamp(34px, 20.5vw, 81px)",
    );
    // 描画でも同値の2セルに同じ clamp が付く。
    const htmlSame = renderBand({
      waitingCount: 10,
      workingCount: 1,
      unreadReportCount: 1,
    });
    expect(countOccurrences(htmlSame, "clamp(28px, 16vw, 65px)")).toBe(2);
  });

  test("数字は等幅（tabular-nums）のまま", () => {
    expect(themeSource).toContain("font-variant-numeric: tabular-nums");
    const html = renderBand({
      waitingCount: 5,
      workingCount: 3,
      unreadReportCount: 13,
    });
    expect(html).toContain("vis-num");
  });

  test("ラベルは12px未満にならない", () => {
    const html = renderBand({
      waitingCount: 5,
      workingCount: 3,
      unreadReportCount: 13,
    });
    expect(html).toContain("font-size:12px");
    expect(html).not.toContain("clamp(10px, 3.4vw, 12px)");
  });
});

describe("バーの代替要素（subtask 2309）", () => {
  test("①タップ時にマス全体の色が変わるフィードバックがある", () => {
    expect(themeSource).toContain(".vis-band-cell:active");
    expect(themeSource).toContain("var(--band-accent");
    const html = renderBand({
      waitingCount: 5,
      workingCount: 3,
      unreadReportCount: 13,
    });
    expect(countOccurrences(html, "vis-band-cell")).toBe(3);
    // 【subtask 2312、P2-1】タップ時の色フィードバックの余白は
    // 全セル共通：暖色の面を持つセルだけではなく3セルとも
    // padding "8px 10px"＋負マージン "-8px -4px" が付く。
    expect(countOccurrences(html, "padding:8px 10px")).toBe(3);
    expect(countOccurrences(html, "margin:-8px -4px")).toBe(3);
  });

  test("②マス間に薄い縦線が入る（先頭セルには付かない）", () => {
    const html = renderBand({
      waitingCount: 5,
      workingCount: 3,
      unreadReportCount: 13,
    });
    // 【subtask 2312、P1-1】線はセルとは独立した要素で2本。
    expect(countOccurrences(html, 'data-band-divider="true"')).toBe(2);
    expect(html).toContain("bg-[var(--border)]");
    // 角丸ボタンへの左罫は付けない。
    expect(html).not.toContain("border-left:1px solid var(--border)");
    // 線は最初のセルの後・最後のセルの前にだけある。
    const firstCell = html.indexOf('data-band-cell="true"');
    const firstDivider = html.indexOf('data-band-divider="true"');
    const lastDivider = html.lastIndexOf('data-band-divider="true"');
    const lastCell = html.lastIndexOf('data-band-cell="true"');
    expect(firstCell).toBeLessThan(firstDivider);
    expect(firstDivider).toBeLessThan(lastDivider);
    expect(lastDivider).toBeLessThan(lastCell);
  });

  test("③0のマスだけが少し薄くなる", () => {
    const html = renderBand({
      waitingCount: 0,
      workingCount: 3,
      unreadReportCount: 5,
    });
    expect(countOccurrences(html, 'data-band-zero="true"')).toBe(1);
    expect(html).toContain(`opacity:${BAND_ZERO_CELL_OPACITY}`);
    expect(BAND_ZERO_CELL_OPACITY).toBeGreaterThan(0.5);
    expect(BAND_ZERO_CELL_OPACITY).toBeLessThan(1);
    // 0件が無ければ淡色化は出ない。
    const htmlNoZero = renderBand({
      waitingCount: 2,
      workingCount: 3,
      unreadReportCount: 5,
    });
    expect(htmlNoZero).not.toContain('data-band-zero="true"');
    expect(htmlNoZero).not.toContain(`opacity:${BAND_ZERO_CELL_OPACITY}`);
    // 【subtask 2312、P2-2】全件0（small 表示）でも 0.65 と
    // data-band-zero が3セルとも付く。
    const htmlAllZero = renderBand({
      waitingCount: 0,
      workingCount: 0,
      unreadReportCount: 0,
    });
    expect(countOccurrences(htmlAllZero, 'data-band-zero="true"')).toBe(3);
    expect(
      countOccurrences(htmlAllZero, `opacity:${BAND_ZERO_CELL_OPACITY}`),
    ).toBe(3);
  });

  test("④確認依頼が1件以上のときだけ、そのマスに地が敷かれる", () => {
    const surfaceBg =
      "background:color-mix(in srgb, var(--waiting) 12%, var(--surface))";
    const withWaiting = renderBand({
      waitingCount: 2,
      workingCount: 3,
      unreadReportCount: 5,
    });
    // 地は確認依頼のマス1つだけ。
    expect(countOccurrences(withWaiting, surfaceBg)).toBe(1);
    const withoutWaiting = renderBand({
      waitingCount: 0,
      workingCount: 3,
      unreadReportCount: 5,
    });
    expect(withoutWaiting).not.toContain(surfaceBg);
  });
});

describe("帯の高さが増えない・タップが維持される（subtask 2312、P1-2・P2-3）", () => {
  test("帯の高さが増えない：最大段は 81px で頭打ち（400px 以上でも）", () => {
    // バー撤去で空いたのは 13px（mt-2 8px＋バー高さ 5px）だけ
    // なので、旧最大 68px＋13px＝81px が天井。412px〜430px
    // の大型スマホや PC でも 81px を超えない。
    for (const width of [400, 412, 430, 768, 1280]) {
      expect(bandNumberFontPxAt(13, [13, 3, 0], width)).toBeLessThanOrEqual(
        81,
      );
    }
    expect(bandNumberFontPxAt(13, [13, 3, 0], 1280)).toBe(81);
    expect(bandNumberFontSizeAt(13, [13, 3, 0])).toBe(
      "clamp(34px, 20.5vw, 81px)",
    );
    // 例外トークンも同じ天井。
    expect(themeSource).toContain("--hero-band-num: 81px");
  });

  test("タップ先の読み上げ名が3セルとも残っている", () => {
    const html = renderBand({
      waitingCount: 5,
      workingCount: 3,
      unreadReportCount: 13,
    });
    expect(html).toContain('aria-label="確認依頼 5件の章へ移動"');
    expect(html).toContain('aria-label="報告の一覧を開く（未読 13件）"');
    expect(html).toContain('aria-label="作業中の案件 3件の章へ移動"');
    // 実際にクリックしてコールバックが呼ばれることは
    // HomeBandRerender2240.test.tsx（happy-dom）で確認する。
  });
});
