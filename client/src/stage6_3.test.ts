// 段6-3（見た目ラウンド第2段、仕様 §9.7／§10.1、subtask 1805）の
// 回帰テスト。
//
// 受け入れ条件：
// - QueueRow の責務分離：外観（背景・角丸・影）は行ではなく面
//   クラス .vis-row-surface（theme.css）が担当し、.vis-queue-row
//   は面の定義を持たない。キュー行と一覧の ItemCard が同じ面を
//   共有する。
// - 一覧の ItemCard（非 compact）の階層をキュー行へ統一する：
//   順位数字は 52px（size="queue"）、状態はチップ
//   （InboxStatusLabel）、進捗はメタ行の「サブタスク done/total」、
//   操作は ▲▼・「編集」の素ボタンではなく ⋯ アイコンボタン
//   （44px）＋操作シート（シート行：前へ／後ろへ／編集）。
// - 対応待ち（compact）のヘッダーは確認依頼カードの段（§10.3／
//   7A-1）の範囲として据え置く：順位数字 28px、▲▼・編集ボタン。
//   【W1（item 69 subtask 1884）で前提が変わった】compact の状態
//   表示はライフサイクルの状態行（「応答待ち ・ N分前に受付」）
//   へ一本化し、メタ行の StatusLabel は廃止した（統合決定
//   waiting_clutter_integration_20261129.md）。このファイルの
//   「compact の状態表示」テストも W1 の形に書き換えた。
//   【段7-A-1（2026-11-29、subtask 1809）で範囲が変わった分】
//   確認依頼カード（ヒーロー）は §10.3 の情報分離を実施し、順位
//   数字・▲▼・編集はカードから外れた（操作は ⋯＋操作シート
//   へ）。本ファイルの「据え置き」検証は、応答済みの保持カード
//   （compact かつ非ヒーロー）に残る従来ボタンの範囲で読む。
//   ヒーロー側の検証は stage7a1.test.tsx が担う。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
const themeSource = readFileSync(join(srcDir, "theme.css"), "utf8");
const sheetSource = readFileSync(
  join(srcDir, "inbox", "ActionSheet.tsx"),
  "utf8",
);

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
const itemCardBlock = blockOf(
  appSource,
  "export function ItemCard({",
  "/* 対応待ちタブ専用のリスト",
);

describe("面の分離（段6-3・§9.7／§10.1）", () => {
  test(".vis-row-surface が面の定義（背景・階調・角丸・影）を持つ", () => {
    const rule = cssRuleOf(themeSource, ".vis-row-surface");
    expect(rule).toContain("background: var(--surface)");
    expect(rule).toContain("background-image: var(--card-grad)");
    // 角丸は段7-B-1 で面の格「中」のトークンへ統一（旧 18px）。
    expect(rule).toContain("border-radius: var(--radius-md)");
    expect(rule).toContain("box-shadow: var(--sheet-shadow)");
  });

  test(".vis-queue-row は面の定義を持たない（識別専用）", () => {
    const rule = cssRuleOf(themeSource, ".vis-queue-row");
    expect(rule).not.toContain("background");
    expect(rule).not.toContain("border-radius");
    expect(rule).not.toContain("box-shadow");
  });

  test("キュー行は .vis-row-surface を併記して面を受ける", () => {
    // 段7-A-2（§10.4）でキューの行は1枚シート化し、面はシート側
    // （.vis-queue-sheet）が持つ形へ移行した。キュー行はシート内
    // （inSheet）では面クラスを付けず、キュー外の各欄の行だけが
    // 従来どおり .vis-row-surface を併記して面を受ける。
    expect(queueRowBlock).toContain('inSheet ? "" : "vis-row-surface"');
  });

  test("一覧の ItemCard も同じ .vis-row-surface を使う", () => {
    expect(itemCardBlock).toContain(
      '"vis-row-surface border border-transparent p-4"',
    );
    // 旧来の直書きの面（角丸20px＋地＋影）はカード側に残っていない。
    expect(itemCardBlock).not.toContain("rounded-[20px]");
    // 展開時ヘッダーの「…」はシート面、カードは .vis-row-surface を使う。
    expect(itemCardBlock).toContain("popover-menu");
    expect(itemCardBlock).not.toContain("bg-[var(--surface)]");
  });
});

describe("一覧 ItemCard の階層の統一（段6-3・§9.7）", () => {
  test("順位数字は一覧ではキュー行と同じ size=\"queue\"（52px）", () => {
    expect(itemCardBlock).toContain(
      'size={compact ? "compact" : "queue"}',
    );
  });

  test("状態はキュー行と同じチップ（InboxStatusLabel）で出す", () => {
    expect(itemCardBlock).toContain(
      "<InboxStatusLabel status={effStatus} small waitingSince={waitingGuiltSince(item)} now={now} />",
    );
  });

  test("進捗はメタ行にキュー行と同じ「サブタスク done/total」で出す", () => {
    expect(itemCardBlock).toContain(
      "サブタスク {item.subtask_done_count}/{item.subtask_count}",
    );
  });

  test("操作は ⋯ アイコンボタン＋操作シート（前へ／後ろへ／編集）", () => {
    expect(itemCardBlock).toContain("label={`「${item.title}」の操作を開く`}");
    expect(itemCardBlock).toContain("<MoreIcon size={20} />");
    expect(itemCardBlock).toContain('ariaLabel={`「${item.title}」の操作`}');
    expect(itemCardBlock).toContain('label="前へ"');
    expect(itemCardBlock).toContain('label="後ろへ"');
    expect(itemCardBlock).toContain('label="編集"');
    expect(itemCardBlock).toContain("<PencilIcon size={20} />");
  });

  test("編集アイコン（PencilIcon）は様式部品側に線画で用意される", () => {
    expect(sheetSource).toContain("export function PencilIcon");
  });
});

describe("対応待ち（compact・非ヒーロー）の据え置き（段6-3・範囲外の維持）", () => {
  test("compact（非ヒーロー）分岐の中にだけ ▲▼・編集の従来ボタンが残る", () => {
    const compactOps = blockOf(
      itemCardBlock,
      "{compact ? (",
      "/* 一覧の操作入口（段6-3、仕様 §9.7）",
    );
    expect(compactOps).toContain("<ChevronUpIcon size={14} />");
    expect(compactOps).toContain("<ChevronDownIcon size={14} />");
    expect(compactOps).toContain("編集");
    expect(compactOps).not.toContain("MoreIcon");
  });

  test("compact の状態表示はライフサイクル表示へ一本化（StatusLabel は廃止）", () => {
    // W1（item 69 subtask 1884、統合決定）：compact の状態表示は
    // ライフサイクル表示へ一本化し、メタ行の StatusLabel は廃止
    // した。段6-3 時点の「compact は従来の StatusLabel のまま」
    // は W1 で置き換え。
    // 【対応待ち練り直し・subtask 2007】表示の中身は、畳んだ状態
    // では短いラベル＋経過時間、展開した詳細では A1 の細い1段に
    // 切り替わるため、呼び出しに expanded を渡す。
    expect(itemCardBlock).toContain("expanded={expanded}");
    expect(itemCardBlock).not.toContain("<StatusLabel");
  });
});
