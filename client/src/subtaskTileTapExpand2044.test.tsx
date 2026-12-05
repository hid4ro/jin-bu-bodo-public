// subtask 2044（item 69）の回帰テスト。
//
// 仕様（subtask 2044 のタイトルが正。2026-12-01 の本人指摘
// 「編集画面終わってるUI、編集しないし」が発端）：
// 1. 作業中タイルのタップ編集UIを廃止する：鉛筆ボタンと、タップで
//    開く編集画面（入力欄＋保存／自動表示に戻す／取消）をなくす。
// 2. 活動文が長い時はタップでカードを横に広げて全文表示する：
//    タップで開いたタイルはグリッドで col-span-2 になり、活動文の
//    全文を表示する。再タップで閉じる。閉じている間は従来どおり
//    2行まで（line-clamp-2）。
// 3. 編集導線はタイル以外の場所へ逃がす：名簿側の renderMeta
//    「編集」（renderRosterRow・renderEditForm）は残す。タイル側に
//    新しい編集ボタンは足さない。
// なお、subtask 1825 の鉛筆仕様（タップで開いたタイルだけに鉛筆を
// 出す）は 2044 が上書きする。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

const peopleStripBlock = blockOf(
  appSource,
  "function PeopleStrip(",
  "function usePrefersReducedMotion(",
);
const renderCardBlock = blockOf(
  appSource,
  "const renderCard = ",
  "// 名簿の1人分を2列タイルで出す",
);
const renderRosterRowBlock = blockOf(
  appSource,
  "const renderRosterRow = ",
  "  // 待機中リスト内のグループ行",
);
const renderMetaBlock = blockOf(
  appSource,
  "const renderMeta = ",
  "  // 作業中の1割り当て分を2列タイルで出す",
);

describe("タイルのタップで展開（subtask 2044）", () => {
  test("タップで開いたタイルは col-span-2 で横に広がる", () => {
    expect(peopleStripBlock).toContain("revealedCardKey");
    expect(renderCardBlock).toContain(
      "setRevealedCardKey((cur) => (cur === key ? null : key))",
    );
    expect(renderCardBlock).toContain('revealed ? " col-span-2" : ""');
  });

  test("開いたタイルは活動文の全文を表示し、閉じている間は2行まで", () => {
    expect(renderCardBlock).toContain(
      'revealed ? "text-[var(--text)]" : "line-clamp-2 text-[var(--text)]"',
    );
  });

  test("再タップで閉じる（同じキーのトグル）", () => {
    // 開閉は同じキーのトグル1つで賄い、別のタイルをタップすれば
    // そちらへ移る（開いているキーは1つだけ）。
    expect(renderCardBlock).toContain("revealedCardKey === key");
    expect(renderCardBlock).toContain("(cur === key ? null : key)");
  });
});

describe("タイルに編集UIが無い（subtask 2044）", () => {
  test("鉛筆ボタンが無い", () => {
    expect(renderCardBlock).not.toContain("の活動を編集");
    // 鉛筆アイコンの SVG パス（M17 3a2.83 ...）もタイルに無い。
    expect(renderCardBlock).not.toContain("M17 3a2.83");
  });

  test("編集画面（renderEditForm）の呼び出しがタイルに無い", () => {
    expect(renderCardBlock).not.toContain("renderEditForm");
    expect(renderCardBlock).not.toContain("setEditing(target)");
    // 編集状態の分岐もタイルには残らない。
    expect(renderCardBlock).not.toContain("isEditing(target)");
  });
});

describe("名簿側の編集は残る（subtask 2044）", () => {
  test("名簿行は renderMeta「編集」から編集フォームを開く", () => {
    // sub 2307 で同期済み：renderRosterRow の第3引数は稼働版と
    // 同じ metaEntry（sub 2177 の resolveTileUpdateAt 解決）。
    // 呼び出し自体は同じ renderMeta「編集」導線で、判定の趣旨は
    // 変えていない。
    expect(renderRosterRowBlock).toContain(
      "renderMeta(target, shown, metaEntry",
    );
    expect(renderRosterRowBlock).toContain(
      "renderEditForm(target, entry != null, assignment?.title)",
    );
  });

  test("renderMeta の「編集」ボタンが残っている", () => {
    expect(renderMetaBlock).toContain("setEditing(target)");
    expect(renderMetaBlock).toContain("編集");
  });

  test("renderEditForm 自体は残っている（名簿側で使うため）", () => {
    expect(appSource).toContain("const renderEditForm = (");
    expect(appSource).toContain("自動表示に戻す");
  });
});
