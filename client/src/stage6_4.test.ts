// 段6-4（見た目ラウンド第2段、仕様 §9.8／§10.1、subtask 1802）の
// 回帰テスト。
//
// 受け入れ条件：
// - 本文フォントの明示指定：--font-body（Inter 基本＋日本語
//   フォールバック）をアプリの土台（.hatch-space-root）に適用し、
//   端末依存の無指定を廃する。あわせて tabular-nums を数字表示の
//   既定とし、全画面で桁が揃うようにする。
// - 数字・英字フォントの採否（subtask 1787、§10.1）：Plus Jakarta
//   Sans は採用せず Inter に一本化する（理由は theme.css の
//   --font-body のコメントに記録）。Jakarta の @import は無い。
// - 見出し階梯の統一：階梯クラス .vis-title（24px）／.vis-heading
//   （18px）は INBOX のサイズトークン＋太さ800＋字詰め -0.025em。
//   旧ビューの見出し（h2／h3）の既定太字（font-bold）は廃し、
//   ホーム系の font-extrabold＋tracking-tight へ寄せる。セクション
//   見出し（text-lg の h2）は .vis-heading を使う。
// - 案件名の見出し（ItemCard／報告行の h3、text-base＋leading-snug）
//   は、キュー行の案件名（span、font-bold）との統一（段6-3）を
//   守るため据え置く。
// - 検証ビューの統計数字（大きな KPI 数字）は .vis-num を明示する。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(srcDir, "theme.css"), "utf8");
const tokensSource = readFileSync(
  join(srcDir, "inbox", "tokens.ts"),
  "utf8",
);

/** CSS のクラスルール1つ分（セレクタから閉じ括弧まで）を切り出す。 */
function cssRuleOf(source: string, selector: string) {
  const start = source.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("}", start);
  return source.slice(start, end);
}

const appLines = appSource.split("\n");
const headingLines = appLines.filter(
  (ln) => ln.includes("<h2") || ln.includes("<h3"),
);

describe("本文フォントの明示指定（段6-4・§9.8）", () => {
  test("--font-body は Inter を先頭に日本語フォールバックを並べる", () => {
    const start = themeSource.indexOf("--font-body:");
    expect(start).toBeGreaterThanOrEqual(0);
    const def = themeSource.slice(start, themeSource.indexOf(";", start));
    expect(def).toContain('"Inter"');
    expect(def.indexOf('"Inter"')).toBeLessThan(
      def.indexOf('"Noto Sans CJK JP"'),
    );
    expect(def).toContain('"Hiragino Kaku Gothic ProN"');
    expect(def).toContain('"Yu Gothic UI"');
    expect(def).toContain("sans-serif");
  });

  test("土台ルールが --font-body と tabular-nums を全体へ適用する", () => {
    const rule = cssRuleOf(
      themeSource,
      ".hatch-space-root[data-hatch-space-root]",
    );
    expect(rule).toContain("font-family: var(--font-body)");
    expect(rule).toContain("font-variant-numeric: tabular-nums");
  });

  test("tokens.ts の INBOX_TYPE が本文フォントを --font-body で参照する", () => {
    expect(tokensSource).toContain('bodyFontFamily: "var(--font-body)"');
  });
});

describe("数字・英字フォントの採否（段6-4・subtask 1787／§10.1）", () => {
  test("Plus Jakarta Sans は採用しない判断が theme.css に記録される", () => {
    expect(themeSource).toContain("Plus Jakarta Sans は採用しない");
  });

  test("Jakarta の Web フォント読み込みは無い（Inter のみ）", () => {
    expect(themeSource).not.toContain("Plus+Jakarta+Sans");
    expect(themeSource).not.toContain("family=Plus");
    expect(themeSource).toContain("family=Inter:wght@400..900");
  });
});

describe("見出し階梯の統一（段6-4・§9.8）", () => {
  test(".vis-title は 24px トークン＋800＋字詰め -0.025em", () => {
    const rule = cssRuleOf(themeSource, ".vis-title");
    expect(rule).toContain("font-size: var(--inbox-title)");
    expect(rule).toContain("font-weight: 800");
    expect(rule).toContain("letter-spacing: -0.025em");
  });

  test(".vis-heading は 18px トークン＋800＋字詰め -0.025em", () => {
    const rule = cssRuleOf(themeSource, ".vis-heading");
    expect(rule).toContain("font-size: var(--inbox-heading)");
    expect(rule).toContain("font-weight: 800");
    expect(rule).toContain("letter-spacing: -0.025em");
  });

  test("セクション見出し（text-lg だった h2）は .vis-heading を使う", () => {
    const visHeadings = headingLines.filter((ln) =>
      ln.includes("vis-heading"),
    );
    // 段6-5（§10.10、subtask 1801）で一覧の3表示モードを廃止した
    // ため、モード別見出し3件（カテゴリ別／キュー順／状態別）が
    // 消え、一覧の見出しは「全案件」1件が .vis-heading を使う。
    // 6件→4件はその構造変更による増減で、階梯の統一自体は不変。
    // 【subtask 1992 で更新】タブ集約T3で検証の2見出し（確認・修正／
    // その他の確認）は VerificationGroup の見出し1行に統合され、
    // 4グループ分をその1行が担うため、行数ベースでは 4件→3件。
    expect(visHeadings.length).toBe(3);
    expect(
      headingLines.some((ln) => ln.includes("text-lg font-bold")),
    ).toBe(false);
  });

  test("見出しの既定太字（font-bold）は案件名の h3 とホーム下部の章見出しだけに残る", () => {
    const boldHeadings = headingLines.filter((ln) =>
      ln.includes("font-bold"),
    );
    // 案件名（ItemCard／報告行、leading-snug 付き）の2件は、キュー
    // 行の案件名（span の font-bold）と太さを揃えるための据え置き
    // （段6-3 の部品統一を優先）。
    // 【subtask 1999 で追加】ホーム下部の章見出し（アクション／
    // 最近の動き／締切が近い）は、キュー以下デザイン統合案 §2 の
    // 収束値「章見出し22px/700」に合わせて font-bold（700）へ
    // 寄せた3件。段6-4 の「font-bold は案件名だけ」は、この3件に
    // 限って統合案の新しい決定で置き換える。
    const itemNames = boldHeadings.filter((ln) =>
      ln.includes("leading-snug"),
    );
    const chapterHeads = boldHeadings.filter((ln) =>
      ln.includes("text-[22px]"),
    );
    // 【重複整理 subtask 2011 で更新】報告が受信箱型になり、
    // ReportCard の h3（案件名）が行ボタン内の span へ変わった
    // ため、h3 の案件名は ItemCard の1件だけになった。
    expect(itemNames.length).toBe(1);
    for (const ln of itemNames) {
      expect(ln).toContain("text-base");
    }
    expect(chapterHeads.length).toBe(3);
    expect(boldHeadings.length).toBe(itemNames.length + chapterHeads.length);
  });

  test("旧ビューの小見出しは font-extrabold＋tracking-tight に寄っている", () => {
    const tight = headingLines.filter(
      (ln) =>
        ln.includes("font-extrabold") && ln.includes("tracking-tight"),
    );
    // h3 の小見出し群（検証・報告のサブセクション等）＋従来から
    // ホーム系だった h2 群を合わせて 17 件以上ある。
    expect(tight.length).toBeGreaterThanOrEqual(17);
  });
});

describe("検証ビューの統計数字（段6-4・§9.8）", () => {
  test("大きな KPI 数字は .vis-num を明示する", () => {
    const xl = appSource.split("vis-num mt-1 text-2xl font-black").length - 1;
    const xxl = appSource.split("vis-num mt-1 text-3xl font-black").length - 1;
    expect(xl).toBe(2);
    expect(xxl).toBe(3);
  });
});
