// subtask 1842（2026-11-29 本人指示）の回帰テスト。sub 2017
// （2026-12-06、2026-11-30 本人決定 20:05、くろにゃん案 回答①）
// で左列の形が変わったため書き換えた。
//
// 受け入れ条件：
// - キュー行の左列は順位数字だけにし、グリップは数字の真下に
//   小さく（16px）添える。左の枠全体（幅48・高さ44以上）を掴める
//   よう、ドラッグ開始は左列全体（グリップだけでなく列自体）が
//   担う。従来の左列3段（…→順位→グリップ、subtask 1887）は
//   この決定で置き換える。… は畳んだ行の右上へ引っ越した。
// - 左列は並べ替えモードのオンオフ切替なしで、そのまま掴んで
//   ドラッグして並べ替えできるハンドルにする（段7-A-2／
//   subtask 1820 の「見出しの点々トグルでモードに入ってから
//   ドラッグ」方式を、モードレスな直接ドラッグへ置き換える）。
// - 見出し「キュー」の左にあった切替用グリップトグル
//   （subtask 1820 で導入）は廃止する。
// - 順位の保存・並べ替えの確定ロジック（reorderItems 等）は
//   既存のものを使い回す。固定行（rank_locked）は従来どおり
//   掴めない。ドラッグ開始は左列の掴み操作だけに限定し
//   （行全体はドラッグ可能にしない）。列自体が touch-none のため、
//   左列からのスクロール開始は効かない。設計書の指示どおりで
//   受け入れる。
// - subtask 2113（2026-12-01 本人✅承認）で、固定行でもグリップ
//   を消さず「掴めない見た目」（--faint 色＋ cursor-not-allowed、
//   ポインタ操作なし）で残す形に変えた。掴めない挙動は不変。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

const queueRowBlock = blockOf(
  appSource,
  "function QueueRowView(",
  "const QueueRow = memo",
);
const nowNextBlock = blockOf(
  appSource,
  "function NowNext(",
  "function ReservePoolSheet(",
);

// キュー行の左列（順位数字＋その真下の小さなグリップ）。
const queueLeftColumnBlock = blockOf(
  queueRowBlock,
  "flex w-12 shrink-0 flex-col items-center pt-3.5",
  "</button>",
);

describe("グリリン（行の6点グリップ）の直接ドラッグ（subtask 1842、sub 2017）", () => {
  test("左列の中で 順位数字 → グリップ の順に並ぶ（… は左列に無い）", () => {
    expect(queueLeftColumnBlock).not.toContain("の操作を開く");
    const rankIdx = queueLeftColumnBlock.indexOf("<InboxRankNumber");
    const gripIdx = queueLeftColumnBlock.indexOf("<GripIcon");
    expect(rankIdx).toBeGreaterThanOrEqual(0);
    expect(gripIdx).toBeGreaterThan(rankIdx);
    expect(queueLeftColumnBlock).toContain("GripIcon size={16}");
  });

  test("掴める左列はドラッグ可能な行だけに出す", () => {
    expect(queueRowBlock).toContain("draggable && !item.rank_locked");
  });

  test("固定行には掴めない見た目のグリップを残す（subtask 2113）", () => {
    // 固定行用の表示グリップがあり、色は --faint、カーソルは
    // 掴めない形。ポインタ操作は付かない（ドラッグ開始は
    // 掴める左列の1か所だけ、という下のテストで担保）。
    expect(queueRowBlock).toContain("draggable && item.rank_locked");
    expect(queueRowBlock).toContain("cursor-not-allowed");
    expect(queueRowBlock).toContain("text-[var(--faint)]");
    expect(queueRowBlock).toContain("GripIcon size={16}");
  });

  test("左列にポインタ操作のハンドラが一式付いている", () => {
    // ハンドラは左列の div へ条件付きで広げる形（スプレッド）で
    // 付ける。グリップの表示だけの div には付けない。
    expect(queueRowBlock).toContain("onPointerDown: (e) =>");
    expect(queueRowBlock).toContain("onHandlePointerDown?.(e, item.id)");
    expect(queueRowBlock).toContain("onPointerMove: onHandlePointerMove");
    expect(queueRowBlock).toContain("onPointerUp: onHandlePointerUp");
    expect(queueRowBlock).toContain("onPointerCancel: onHandlePointerCancel");
    expect(queueRowBlock).toContain(
      "onLostPointerCapture: onHandlePointerCancel",
    );
    expect(queueRowBlock).toContain("を掴んで並べ替え");
  });

  test("ドラッグ開始は左列だけに限定する（行の他の部分に付けない）", () => {
    // QueueRowView の中で onPointerDown が付くのは左列の
    // 1か所だけ。行全体やタイトル側には付けない。
    const count = queueRowBlock.split("onPointerDown").length - 1;
    expect(count).toBe(1);
  });

  test("当たり判定は左列全体（幅48・行の高さ）で、スクロールと競合しない指定を持つ", () => {
    expect(queueRowBlock).toContain("flex w-12 shrink-0");
    expect(queueRowBlock).toContain("cursor-grab");
    expect(queueRowBlock).toContain("touch-none");
    expect(queueRowBlock).toContain("select-none");
    // グリップ自体は数字の真下の小さな表示（16px）にする。
    expect(queueRowBlock).toContain("h-4 w-4");
  });

  test("並べ替えモードと見出しの切替トグルは廃止した", () => {
    // 対象はキュー（NowNext）の行だけ。サブタスク行には subtask
    // 2042（くろにゃんレイアウト処方）で並べ替えモードが別途
    // 入ったため、全体ソースへの断言ではなく NowNext の範囲で見る。
    expect(nowNextBlock).not.toContain("reorderMode");
    expect(nowNextBlock).not.toContain("handleVisible");
    expect(nowNextBlock).not.toContain("aria-pressed");
    expect(nowNextBlock).not.toContain("並べ替えモード中：");
    // 見出しは「キュー」の文字から始まる（左にトグルを置かない）。
    const headingIdx = nowNextBlock.indexOf("キュー\n");
    expect(headingIdx).toBeGreaterThanOrEqual(0);
  });

  test("順位の保存は既存の reorderItems を使い回す", () => {
    expect(nowNextBlock).toContain("api.reorderItems({");
    expect(nowNextBlock).toContain("onHandlePointerDown = useCallback");
  });

  test("ⓘ の説明文は左列を掴む形に合わせてある", () => {
    expect(nowNextBlock).toContain(
      "ドラッグでの並べ替えは、行の左端（順位の列）を掴んでそのまま動かせます。",
    );
    expect(nowNextBlock).not.toContain("「並べ替えモード」を切り替える");
  });
});
