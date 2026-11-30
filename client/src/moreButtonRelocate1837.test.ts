// subtask 1837（2026-11-29 本人指示）の回帰テスト。
//
// 受け入れ条件：
// - キュー行の ⋯ は右端の縦中央の列をやめ、左列へ移す。空いた
//   右端の分、タイトル・メタの横幅が広がる。左列内の並びは
//   subtask 1887（2026-11-29 三者面談で決定、2026-11-30 本人
//   指示で実施）で上から「…」→順位→グリリンの順に変更した。
// - 一覧・その他欄のカードの ⋯ も、浮く丸／タイトル行右端の形を
//   やめ、メタ行の中（右寄せ）に収まる置き方にする。
// - … はシート内外とも flat（地に馴染む形）で、浮く丸ボタン
//   （地・枠・影）は使わない。当たり判定44pxは維持する。
// - 開く先の操作シートの中身・機能は変えない。
// - ヒーローカード上の ⋯ は対象外（従来の浮く形を維持）。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const srcDir = import.meta.dir;
const appSource = readFileSync(join(srcDir, "App.tsx"), "utf8");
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

const queueRowBlock = blockOf(
  appSource,
  "function QueueRowView(",
  "const QueueRow = memo",
);

const itemCardBlock = blockOf(
  appSource,
  "export function ItemCard(",
  "function WaitingList(",
);

// キュー行の左列（…＋その下の順位数字）。
const queueLeftColumnBlock = blockOf(
  queueRowBlock,
  "flex w-[70px] shrink-0 flex-col items-center pt-2",
  "</button>",
);

// 一覧カードのメタ行の中の …。
const listMetaOpsBlock = blockOf(
  itemCardBlock,
  "一覧の操作入口（段6-3、仕様 §9.7）",
  "</span>",
);

// ヒーロー分岐の操作入口（対象外）。
// 【W1（item 69 subtask 1884）で前提が変わった】待ち時間チップ
// （heroWaitMinutes）を廃止したため、ヒーロー側の ⋯ の抽出は
// ヒーロー分岐の操作入口コメントを起点にする。
const heroOpsBlock = blockOf(
  itemCardBlock,
  "ヒーローの操作入口（段7-A-1）",
  "</IconButton>",
);

describe("… ボタンの置き場所移し（subtask 1837）", () => {
  test("キュー行の左列に … があり、その下に順位数字がある", () => {
    const rankIdx = queueLeftColumnBlock.indexOf("<InboxRankNumber");
    const opsIdx = queueLeftColumnBlock.indexOf("<IconButton");
    expect(opsIdx).toBeGreaterThanOrEqual(0);
    expect(rankIdx).toBeGreaterThan(opsIdx);
    expect(queueLeftColumnBlock).toContain(
      "label={`「${item.title}」の操作を開く`}",
    );
    expect(queueLeftColumnBlock).toContain("flat");
  });

  test("キュー行の右端の縦中央列は通常時には出さない（展開時だけ残す）", () => {
    expect(queueRowBlock).toContain("detailOpen && showOps");
    // 右端列の ⋯ は flat で出す（浮く丸には戻さない）。
    const rightColumnBlock = blockOf(
      queueRowBlock,
      "detailOpen && showOps",
      "</span>",
    );
    expect(rightColumnBlock).toContain("flat");
    expect(queueRowBlock).not.toContain("flat={inSheet}");
  });

  test("一覧カードの … はメタ行の中（右寄せ）にあり flat で出す", () => {
    expect(listMetaOpsBlock).toContain("<IconButton");
    expect(listMetaOpsBlock).toContain("flat");
    expect(itemCardBlock).toContain('className="-my-3 ml-auto shrink-0"');
    expect(listMetaOpsBlock).toContain(
      "label={`「${item.title}」の操作を開く`}",
    );
    expect(listMetaOpsBlock).toContain("expanded={opsOpen}");
  });

  test("ヒーローの ⋯ は対象外（浮く形のまま、flat を付けない）", () => {
    expect(heroOpsBlock).toContain("<IconButton");
    expect(heroOpsBlock).not.toContain("flat");
  });

  test("flat バリアントは当たり判定44px（h-11 w-11）を維持する", () => {
    expect(sheetSource).toContain(
      "flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--dim)]",
    );
  });
});
