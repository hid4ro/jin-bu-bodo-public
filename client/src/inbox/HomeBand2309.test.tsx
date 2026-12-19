// subtask 2309（2026-12-05、item 301）の受け入れテスト。
// 本人＋Claude Codeで決定した要約帯改修：
// - 数字下の色バー（下線）を全部外す
// - 空いた分で数字を拡大（最大段の上限は旧 68px にバー撤去で
//   空いた 13px を足した 81px まで。約1.19倍。subtask 2312 で
//   88px（約1.3倍）から抑制。390px 幅で3桁×3が1行に収まる
//   範囲が上限）
// - 帯の高さは上げない／同数同サイズ・逆転なしは維持
// - 代替：①タップ時の色フィードバック ②0のマスを少し薄くする
//   ③確認依頼>=1のときだけそのマスに地（マス間の薄い縦線は
//   subtask 2319 で全廃し、Claudeのモックに寄せた）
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

// 390px 幅のセル幅（subtask 2322、案A：帯コンテナの px-1 と
// セルの左右負マージン -4px を無くし、gap-3 を正味の隙間にした）。
// 画面390 − ページ余白20px×2 ＝ 350px の中に、セル3つ＋
// gap 12px×2 が並ぶ。負マージン無しのため、ボーダーボックス幅は
// (350 − 12×2) / 3 ≒ 108.7px。数字が入る内容幅はさらに
// padding 10px×2 を引いた約88.7px。
const CELL_WIDTH_AT_390 = (350 - 12 * 2) / 3;
const CELL_INNER_WIDTH_AT_390 = CELL_WIDTH_AT_390 - 20;
// 320px 幅のセル幅（同じ導出）：(320 − 40 − 24) / 3 ≒ 85.3。
const CELL_WIDTH_AT_320 = (320 - 40 - 12 * 2) / 3;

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
    // ＋数字幅）が隣のセル（ボーダーボックス右端＋gap 12px）に
    // 届かないことも確認する。
    // 【subtask 2322】実効隙間は正味 12px（負マージン無し）に
    // なったため、「ボーダーボックス右端＋gap 12px」は実幾何
    // と一致する。検算：2桁幅は 79.95px×0.616×2 ≒ 98.5px で、
    // セル幅 108.7px・隣セル到達 108.7＋12＝120.7px のどちら
    // にも収まる。320px でも 65.6px×0.616×2 ≒ 80.8px が
    // セル幅 85.3px に収まる。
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
    // padding "8px 10px"＋margin "-8px 0" が付く。
    // 【subtask 2322、案A】左右の負マージン -4px はやめ、セル間
    // は gap-3（12px）の正味の隙間になる。
    expect(countOccurrences(html, "padding:8px 10px")).toBe(3);
    expect(countOccurrences(html, "margin:-8px 0")).toBe(3);
    expect(html).not.toContain("margin:-8px -4px");
  });

  test("マス間の縦線が無い（余白で分ける）", () => {
    const html = renderBand({
      waitingCount: 5,
      workingCount: 3,
      unreadReportCount: 13,
    });
    // 【subtask 2319、2026-12-05 本人「間の線いらーん」】縦線は
    // 全廃し、Claudeのモック（セルに面・枠・線なし、余白で
    // 分ける形）に寄せた。線要素は描画されない。
    expect(countOccurrences(html, 'data-band-divider="true"')).toBe(0);
    expect(homeSource).not.toContain("data-band-divider");
    // 角丸ボタンへの左罫も付けない。
    expect(html).not.toContain("border-left:1px solid var(--border)");
    // セルは3つとも残り、間は flex の gap だけで分ける。
    expect(countOccurrences(html, 'data-band-cell="true"')).toBe(3);
    expect(html).toContain("gap-3");
    // 【subtask 2322、P2-3】否定アサーションだけだと別手段での
    // 縦線復活を検知できないため、帯のコンテナ部分を取り出して
    // 検証する。セルは button 要素だけで div を含まないため、
    // コンテナの閉じタグは開始タグの直後の最初の </div> である。
    const bandLabelAt = html.indexOf('aria-label="概要"');
    expect(bandLabelAt).toBeGreaterThanOrEqual(0);
    const bandTagStart = html.lastIndexOf("<div", bandLabelAt);
    const bandTagEnd = html.indexOf(">", bandLabelAt);
    const bandTag = html.slice(bandTagStart, bandTagEnd + 1);
    // コンテナの class に gap-3 があり、仕切りクラスが無い。
    expect(bandTag).toContain("gap-3");
    for (const cls of [
      "divide-x",
      "border-l",
      "border-r",
      "w-px",
      "bg-[var(--border)]",
    ]) {
      expect(bandTag).not.toContain(cls);
    }
    // 直下の子要素は data-band-cell の3つのボタンだけ。
    const bandCloseAt = html.indexOf("</div>", bandTagEnd);
    const bandInner = html.slice(bandTagEnd + 1, bandCloseAt);
    expect(countOccurrences(bandInner, "<button")).toBe(3);
    expect(countOccurrences(bandInner, 'data-band-cell="true"')).toBe(3);
    for (const needle of [
      "data-band-divider",
      "divide-x",
      "border-l",
      "border-r",
      "w-px",
      "bg-[var(--border)]",
      "border-left",
      "border-right",
    ]) {
      expect(bandInner).not.toContain(needle);
    }
  });

  test("②0のマスだけが少し薄くなる", () => {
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

  test("③確認依頼が1件以上のときだけ、そのマスに地が敷かれる", () => {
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
