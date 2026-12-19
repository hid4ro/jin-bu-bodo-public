// subtask 1830（sub 1819 の⑥、2026-11-29 本人指摘「この…も
// ださい」）の回帰テスト。
//
// 受け入れ条件：
// - 一覧（全案件リスト）の ItemCard 右端の ⋯ は、浮く丸ボタン
//   （地・枠・影）ではなく、キュー側のシート内行（sub 1810）と
//   同じ flat（地に馴染む形）で出す。当たり判定44pxは維持する。
// - 開く先の操作シートの中身・機能は変えない。
// - 対象外の ⋯ は従来のまま：ヒーロー（確認依頼カード）の ⋯ は
//   浮く形を維持する（濃色面の上では flat の --dim 色では読め
//   ないため）。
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

const itemCardBlock = blockOf(
  appSource,
  "export function ItemCard(",
  "function WaitingList(",
);

// 一覧（非 compact・非ヒーロー）分岐の操作入口だけを切り出す。
const listOpsBlock = blockOf(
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

describe("一覧 ItemCard の ⋯ の flat 化（subtask 1830）", () => {
  test("一覧の ⋯ は flat で出す", () => {
    expect(listOpsBlock).toContain("<IconButton");
    expect(listOpsBlock).toContain("flat");
    expect(listOpsBlock).toContain("<MoreIcon size={20} />");
  });

  test("一覧の ⋯ の開く先（操作シート）は従来どおり", () => {
    expect(listOpsBlock).toContain(
      "label={`「${item.title}」の操作を開く`}",
    );
    expect(listOpsBlock).toContain("expanded={opsOpen}");
    expect(itemCardBlock).toContain(
      'ariaLabel={`「${item.title}」の操作`}',
    );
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
