// subtask 1841（2026-11-29 本人希望「作業中のキューは今やってる人
// と同じ緑にしたい」）の回帰テスト。sub 2017（2026-12-06、
// 2026-11-30 くろにゃん案 回答①）で緑面が変わったため書き換えた。
//
// 受け入れ条件：
// - キュー内の作業中行のヘッダー部は、深いオリーブ #222A1C の
//   フラットな面にする（.working-face）。グラデーションは使わない。
//   旧形の --live-grad（ライブ面と同じ緑グラデーション）は sub 2017
//   で廃止した。--live-grad 変数自体はライブ面（.vis-live-surface）
//   が使い続けるため残す。subtask 1824／1827 の薄い染み
//   （.working-row の地）は廃止済み。
// - 文字色は緑面上で読める白系へ寄せる（--text／--ink は白、
//   --dim は 0.92 白、--working-ink／--next／--prio-* は淡色）。
//   順位数字は作業中の行だけ薄い緑（tone="working"、#9DB86A）で、
//   それ以外は tone="ink" の統一のまま（状態色へ戻さない）。
// - 情報量は増やさない：作業中表示は担当アイコン＋作業中バッジ
//   だけ（subtask 1827 の決定を維持。名前・作業文・進捗は戻さない）。
// - 面は li ではなくヘッダー部に付け、展開した詳細（QueueDetail）
//   は通常面のままにする。行ごとの面（通常行 #1F1C1A、1位 #2A2623、
//   作業中行 #222A1C）は sub 2017 の行の面のテスト（stage7a2）で見る。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(srcDir, "theme.css"), "utf8");

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

/** CSS のクラスルール1つ分（セレクタから閉じ括弧まで）を切り出す。 */
function cssRuleOf(source: string, selector: string) {
  const start = source.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = source.indexOf("}", start);
  return source.slice(start, end);
}

const queueRowBlock = blockOf(
  appSource,
  "function QueueRowView(",
  "const QueueRow = memo",
);
const facesBlock = blockOf(
  appSource,
  "function QueueRowWorkingFaces(",
  "// 成果物ファイル一覧の表示順",
);

describe("作業中キュー行の緑面（subtask 1841）", () => {
  test(".working-face が深いオリーブ #222A1C のフラットな面になる", () => {
    const rule = cssRuleOf(themeSource, ".working-face");
    expect(rule).toContain("background: #222A1C");
    // グラデーションは使わない（点線とグラデは使わない、という
    // 設計書の注意どおり）。
    expect(rule).not.toContain("var(--live-grad)");
    expect(rule).not.toContain("linear-gradient");
    // --live-grad 変数自体はライブ面（.vis-live-surface）が使い
    // 続けるため残す（値は subtask 1838 で比較モックのタイル維持版
    // に合わせた現行値）。
    expect(themeSource).toContain(
      "--live-grad: linear-gradient(160deg, #17705a 0%, #0d4a39 70%, #0a3d30 100%)",
    );
  });

  test("緑面上の文字色は白系へ寄る（--text／--ink 白、--dim 0.92 白）", () => {
    const rule = cssRuleOf(themeSource, ".working-face");
    expect(rule).toContain("--text: #ffffff");
    expect(rule).toContain("--ink: #ffffff");
    expect(rule).toContain("--dim: rgba(255, 255, 255, 0.92)");
    expect(rule).toContain("--working-ink: #ecfccb");
    expect(rule).toContain("--next: #f5f3ff");
    expect(rule).toContain("--prio-mid: #fef3c7");
    expect(rule).toContain("--prio-high: #fff1f2");
  });

  test("状態チップの対（--bg／--sub）は上書きしない", () => {
    const rule = cssRuleOf(themeSource, ".working-face");
    expect(rule).not.toContain("--bg:");
    expect(rule).not.toContain("--sub:");
    expect(rule).not.toContain("--surface:");
  });

  test("薄い染み（旧 .working-row の地）は廃止されている", () => {
    expect(themeSource).not.toContain("var(--working) 5%, var(--surface)");
    // カード側（ItemCard）の染みは対象外で残る。
    const cardRule = cssRuleOf(themeSource, ".working-card");
    expect(cardRule).toContain("var(--working) 7%, var(--surface)");
  });

  test("シート内では面の格が一段小さい（--radius-sm）", () => {
    const rule = cssRuleOf(themeSource, ".vis-queue-sheet .working-face");
    expect(rule).toContain("border-radius: var(--radius-sm)");
  });

  test("緑面上の …（flat）のホバー地は白の半透明へ差し替える", () => {
    const rule = cssRuleOf(
      themeSource,
      '.working-face button[class*="hover:bg-"]:hover',
    );
    expect(rule).toContain("background-color: rgba(255, 255, 255, 0.16)");
  });

  test("作業中行のヘッダー部にだけ .working-face が付く", () => {
    // subtask 2327：展開時（detailOpen）は帯に緑面を付けない
    // 条件が加わった（畳んだ作業中行の緑面は従来どおり）。
    expect(queueRowBlock).toContain(
      'working && !detailOpen ? " working-face" : ""',
    );
    // 行（li）の識別クラスと面の分離は維持する。
    expect(queueRowBlock).toContain('working ? "working-row" : ""');
    expect(queueRowBlock).toContain('inSheet ? "" : "vis-row-surface"');
  });

  test("ドラッグ中の浮いた面も作業中行は深いオリーブのまま（白文字が読める）", () => {
    // 浮いた面は行の面と同じ色（作業中 #222A1C、1位 #2A2623、
    // それ以外 #1F1C1A）。グラデーションは使わない。
    expect(queueRowBlock).toContain('? "#222A1C"');
    expect(queueRowBlock).toContain('? "#2A2623"');
    expect(queueRowBlock).toContain(': "#1F1C1A"');
    expect(queueRowBlock).not.toContain("var(--live-grad)");
  });

  test("情報量は増やさない（担当アイコン＋作業中バッジのまま）", () => {
    expect(queueRowBlock).toContain("<QueueRowWorkingFaces");
    expect(queueRowBlock).toContain("<InboxWorkingBadge");
    expect(facesBlock).toContain("<PersonAvatar");
    expect(facesBlock).not.toContain("AnimatedNumber");
    expect(facesBlock).not.toContain("vis-live-track");
  });

  test("順位数字は作業中だけ薄い緑・それ以外は tone=ink の統一", () => {
    // sub 2017：作業中の行だけ順位数字も薄い緑（#9DB86A）にし、
    // それ以外は tone="ink" の統一のまま（状態色へ戻さない）。
    expect(queueRowBlock).toContain('tone={working ? "working" : "ink"}');
  });
});
