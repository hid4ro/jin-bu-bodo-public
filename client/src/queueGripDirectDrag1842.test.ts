// subtask 1842（2026-11-29 本人指示）の回帰テスト。
//
// 受け入れ条件：
// - キュー行の左列に、6点グリップ（クリリンの額マーク風、
//   本人の愛称「グリリン」）を常時表示で追加する。左列内の
//   並びは subtask 1887（2026-11-29 三者面談で決定、
//   2026-11-30 本人指示で実施）で上から「…」→順位→グリリンの
//   順に変更した。
// - グリリンは並べ替えモードのオンオフ切替なしで、そのまま
//   掴んでドラッグして並べ替えできるハンドルにする（段7-A-2／
//   subtask 1820 の「見出しの点々トグルでモードに入ってから
//   ドラッグ」方式を、モードレスな直接ドラッグへ置き換える）。
// - 見出し「キュー」の左にあった切替用グリップトグル
//   （subtask 1820 で導入）は廃止する。
// - 順位の保存・並べ替えの確定ロジック（reorderItems 等）は
//   既存のものを使い回す。固定行（rank_locked）は従来どおり
//   掴めない。ドラッグ開始はグリリンの掴み操作だけに限定し
//   （行全体はドラッグ可能にしない）、当たり判定は44px目安。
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

// キュー行の左列（「…」＋順位数字＋グリリン）。
const queueLeftColumnBlock = blockOf(
  queueRowBlock,
  "flex w-[70px] shrink-0 flex-col items-center pt-2",
  "</button>",
);

describe("グリリン（行の6点グリップ）の直接ドラッグ（subtask 1842）", () => {
  test("左列の中で 「…」 → 順位数字 → グリップ の順に並ぶ", () => {
    const rankIdx = queueLeftColumnBlock.indexOf("<InboxRankNumber");
    const opsIdx = queueLeftColumnBlock.indexOf("の操作を開く");
    const gripIdx = queueLeftColumnBlock.indexOf("<GripIcon");
    expect(opsIdx).toBeGreaterThanOrEqual(0);
    expect(rankIdx).toBeGreaterThan(opsIdx);
    expect(gripIdx).toBeGreaterThan(rankIdx);
  });

  test("グリップはドラッグ可能な行だけに出し、固定行には出さない", () => {
    expect(queueRowBlock).toContain("draggable && !item.rank_locked");
  });

  test("グリップにポインタ操作のハンドラが一式付いている", () => {
    expect(queueRowBlock).toContain(
      "onPointerDown={(e) => onHandlePointerDown?.(e, item.id)}",
    );
    expect(queueRowBlock).toContain("onPointerMove={onHandlePointerMove}");
    expect(queueRowBlock).toContain("onPointerUp={onHandlePointerUp}");
    expect(queueRowBlock).toContain(
      "onPointerCancel={onHandlePointerCancel}",
    );
    expect(queueRowBlock).toContain(
      "onLostPointerCapture={onHandlePointerCancel}",
    );
    expect(queueRowBlock).toContain("を掴んで並べ替え");
  });

  test("ドラッグ開始はグリップだけに限定する（行の他の部分に付けない）", () => {
    // QueueRowView の中で onPointerDown が付くのはグリップの
    // 1か所だけ。行全体やタイトル側には付けない。
    const count = queueRowBlock.split("onPointerDown").length - 1;
    expect(count).toBe(1);
  });

  test("グリップは当たり判定44px目安と、スクロールと競合しない指定を持つ", () => {
    expect(queueRowBlock).toContain("h-11 w-11");
    expect(queueRowBlock).toContain("cursor-grab");
    expect(queueRowBlock).toContain("touch-none");
    expect(queueRowBlock).toContain("select-none");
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

  test("ⓘ の説明文は直接ドラッグの形に合わせてある", () => {
    expect(nowNextBlock).toContain(
      "ドラッグでの並べ替えは、行の左端の点々（グリップ）を掴んでそのまま動かせます。",
    );
    expect(nowNextBlock).not.toContain("「並べ替えモード」を切り替える");
  });
});
