// 段7-B-1（見た目ラウンド第2段、仕様 §10.14 の 7B-1／7B-2、
// subtask 1812）の回帰テスト：数字スケールと角丸・影。
//
// 受け入れ条件：
// - 要約帯の数字はモック級（clamp 上限 81px＝例外トークン
//   --hero-band-num と同値。subtask 2312 で 68px→81px）になる。
//   桁数連動と3セル一律は維持
//   （数値の検証は inbox/Home.test.tsx 側）。
// - ヒーロー級の大きな文字（81px／25px／26px／56px。詳細系は
//   subtask 1834 の統合案イで 27px／112px から見直し）は、通常
//   の見出し階梯とは別の例外トークン（--hero-*）として名前を
//   付け、使用箇所はトークン参照にする。
// - 角丸は面の格で3段（大26／中22／小16、--radius-*）に分け、
//   面の外殻はトークンで指定する。白シートの影はモック級の
//   3層影（--sheet-shadow）。
// - 要約帯まわりの間隔を詰める（subtask 1819 の④）：ビルド表示行
//   の下余白と、結果待ちチップ行の下余白。
//   【subtask 1829 で前提が変わった】ビルド表示行自体は画面上部
//   から検証タブ末尾へ移設したため、このファイルの該当テストは
//   「行が上部に無い」ことを固定する形に書き換えた（位置の条件
//   は buildLabelRelocate1829.test.ts が固定）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { InboxRankNumber } from "./inbox/QueueRow";

const themeSource = readFileSync(join(import.meta.dir, "theme.css"), "utf8");
const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const homeSource = readFileSync(
  join(import.meta.dir, "inbox/Home.tsx"),
  "utf8",
);
const queueRowSource = readFileSync(
  join(import.meta.dir, "inbox/QueueRow.tsx"),
  "utf8",
);

describe("例外トークンと角丸トークン（段7-B-1・定義）", () => {
  test("theme.css に角丸3段（26／22／16）が定義されている", () => {
    expect(themeSource).toContain("--radius-lg: 26px");
    expect(themeSource).toContain("--radius-md: 22px");
    expect(themeSource).toContain("--radius-sm: 16px");
  });

  test("theme.css にヒーロー級の例外トークン（81／25／26／56）が定義されている", () => {
    // 【subtask 2309→2312】要約帯の数字拡大に合わせ 68px → 88px
    // としたが、2312 で帯の高さが増えないよう 81px へ抑制した。
    expect(themeSource).toContain("--hero-band-num: 81px");
    expect(themeSource).toContain("--hero-ask-title: 25px");
    // 詳細ヘッダーの値は subtask 1834（統合案イ）で 26px／56px に
    // 見直した（旧 27px／112px）。
    expect(themeSource).toContain("--hero-detail-title: 26px");
    expect(themeSource).toContain("--hero-detail-rank: 56px");
  });

  test("白シートの影はモック級の3層影（リング＋小影＋大影）", () => {
    expect(themeSource).toContain("0 0 0 1px rgba(28, 30, 48, 0.04)");
    expect(themeSource).toContain("0 1px 2px rgba(28, 30, 48, 0.07)");
    expect(themeSource).toContain(
      "0 12px 28px -14px rgba(28, 30, 48, 0.22)",
    );
    // 旧の中性2層影には戻さない。
    expect(themeSource).not.toContain("rgba(28, 22, 16, 0.16)");
  });
});

describe("角丸の適用（段7-B-1・面の格）", () => {
  test("確認依頼カードは格「大」、いまはカードごとに角丸", () => {
    // 【対応待ち練り直し・subtask 2007】確認依頼カードは全面
    // オレンジ（.vis-hero-card）をやめ、.vis-waiting-card へ。
    // 角丸の格「大」は維持する。【subtask 2051】地は本人の
    // 再決定で元のオレンジ（--waiting-grad）へ復帰済み
    // （クラス名は .vis-waiting-card のまま）。
    expect(appSource).toContain("vis-waiting-card rounded-[var(--radius-lg)]");
    expect(appSource).toContain("hdot-tile");
  });

  test("作業期間の詳細は旧パネル、案件と報告は B+ の面で出る", () => {
    const casePage = readFileSync(join(import.meta.dir, "inbox/CasePage.tsx"), "utf8");
    expect(casePage).toContain('className="page"');
    // 報告の一覧は B+ の面（.list）。広い画面用の見出しの行（.cap）が先頭に入る
    expect(appSource).toMatch(/<div className="list">\s*<div className="cap" aria-hidden="true"><span \/><div><span>案件<\/span><span>だれから<\/span><\/div><span>時刻<\/span><\/div>\s*\{rows\.map\(\(item\) =>/);
    expect(appSource).toContain(
      "rounded-[var(--radius-md)] bg-[var(--surface)] p-3 shadow-[var(--sheet-shadow)]",
    );
    // 報告の行は受信箱型（重複整理 subtask 2011）で面の格「中」
    // のまま、余白は行ボタン側（px-4 py-3）へ移したため、旧来の
    // p-4 付きの形は App.tsx に残っていない。
    expect(appSource).not.toContain(
      "rounded-[var(--radius-md)] border border-transparent bg-[var(--surface)] p-4 shadow-[var(--sheet-shadow)]",
    );
    // divide-y のシートは最近の動きのものだったが、subtask 1999
    // （統合案 §4・§5-2 の本人決定 Y）で最近の動きの巨大な背景
    // カードは廃止され、背景に直接並べるタイムラインになった
    // ため、この形は App.tsx から無くなった。手が空いたら
    // プールの面は統合案 §2 の角丸12px（格「中」とは別の
    // 収束値）で持つ。
    const sheetUl =
      "divide-y divide-[var(--border)] rounded-[var(--radius-md)] bg-[var(--surface)] px-4 py-1 shadow-[var(--sheet-shadow)]";
    expect(appSource.split(sheetUl).length - 1).toBe(0);
    expect(appSource).toContain(
      "rounded-[12px] border border-[var(--border)] bg-[var(--surface)] p-4",
    );
  });

  test("面の外殻に旧角丸（18px／20px）の直書きが残っていない", () => {
    expect(appSource).not.toContain(
      "rounded-[18px] bg-[var(--surface)] px-4 py-1 shadow-[var(--sheet-shadow)]",
    );
    expect(appSource).not.toContain(
      "rounded-[20px] bg-[var(--surface)] p-3 shadow-[var(--sheet-shadow)]",
    );
    expect(appSource).not.toContain(
      "rounded-[20px] border border-transparent bg-[var(--surface)] shadow-[var(--sheet-shadow)]",
    );
  });
});

describe("ヒーロー級の文字の適用（段7-B-1・例外トークン）", () => {
  test("ヒーローの見出し（依頼文）は W1 の 18px タイトルへ（--hero-ask-title は廃止）", () => {
    // W1（item 69 subtask 1884、統合決定）：タイトルは依頼内容の
    // 先頭文を 18px・太字で出す形へ統一し、25px の例外トークン
    // --hero-ask-title を使う見出しは廃止した。トークン自体の
    // 定義（theme.css）は残るが、見出しでは使わない。
    expect(appSource).not.toContain('fontSize: "var(--hero-ask-title)"');
    expect(appSource).toContain("text-[18px] font-bold");
    // 旧の 17px 直書きには戻さない。
    expect(appSource).not.toContain("text-[17px] font-extrabold");
  });

  test("詳細ヘッダーの数字は統合案イの 56px（例外トークンと同値）", () => {
    // 段7-B-1 時点では作り直し相談中のため現行値（112px）を固定
    // していたが、subtask 1834 で統合案イに作り替えた：順位数字
    // は 56px を上に積む形。値は例外トークン --hero-detail-rank
    // （56px）と一致することをここで固定する。
    expect(appSource).not.toContain("fontSize: shrunk ? 17 : 27");
    const html = renderToStaticMarkup(
      <InboxRankNumber rank={3} size="detail" />,
    );
    expect(html).toContain("font-size:56px");
    expect(queueRowSource).toContain("--hero-detail-rank");
  });
});

describe("要約帯まわりの間隔（段7-B-1・subtask 1819 の④）", () => {
  test("ビルド表示行は画面上部から無くなっている（subtask 1829 で移設）", () => {
    // 段7-B-1 では下余白を mb-1 に詰めた行だったが、subtask
    // 1829 で行自体を検証タブ末尾へ移したため、上部の行は無い。
    expect(appSource).not.toContain(
      "mb-1 flex items-center justify-between gap-2",
    );
    expect(appSource).not.toContain(
      "mb-2 flex items-center justify-between gap-2",
    );
  });

  test("結果待ちチップ行は subtask 1840 で削除し、下余白は要約帯側の mb-4 が担う", () => {
    expect(homeSource).not.toContain("flex justify-end px-1");
    // 【subtask 1992 で更新】「件の一覧を開く」は第5章の入口
    // （全案件の一覧を開く）と重なるため、チップ固有の形
    // （結果待ち＋件数の読み上げ名）で不在を固定する。
    expect(homeSource).not.toContain("結果待ち ${");
    // 【subtask 2322、案A】帯コンテナの px-1 を無くしたため、
    // クラスは gap-3 まで（下余白 mb-4 は要約帯側が担うまま）。
    expect(homeSource).toContain("vis-rise mb-4 flex items-stretch gap-3");
  });
});
