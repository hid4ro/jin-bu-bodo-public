// subtask 2327（2026-12-05 本人実機指摘「完了してないよ、両方
// バーないし空間あるし」）の回帰テスト。
//
// 症状：作業中の案件の詳細を展開すると、先頭に中身がほぼ空の
// 大きな緑の帯（右上に小さな ▾ と … だけ）が残っていた。本人は
// これを「謎の空間」と呼んでいた。
//
// 原因：QueueRowView のヘッダー帯は作業中だと .working-face
// （緑面）が付くが、その条件が `working` だけで detailOpen を
// 見ていなかった。展開時は帯の中身（左列・タイトル・担当の顔・
// 「次」・掃除表示・進捗バー）がすべて !detailOpen で消え、
// 詳細側へ移る（subtask 1834／1844）ため、帯には ▾ トグルと
// … しか残らず、緑面だけが「空の帯」として残り続けた。
// subtask 1844 は帯の中身（3点セット）を詳細へ移したが、帯
// 自体の緑面は畳んだ行用として残っており、展開時の出し分けが
// 無かった。
//
// 受け入れ条件：
// - 展開時（detailOpen）はヘッダー帯に .working-face を付け
//   ない（subtask 1844 の「詳細側に緑面を持ち込まない」に
//   合わせる）。▾ トグルと … は通常面に残し、閉じる導線と
//   操作シートの入口は落とさない。
// - 畳んだ状態の作業中行の緑面（subtask 1841）は従来どおり
//   （条件は working && !detailOpen）。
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

describe("展開時の空の緑帯の解消（subtask 2327）", () => {
  test("ヘッダー帯の緑面は working && !detailOpen の時だけ付く", () => {
    expect(queueRowBlock).toContain(
      'working && !detailOpen ? " working-face" : ""',
    );
  });

  test("展開時も緑面が付く旧条件（working だけ）は残っていない", () => {
    expect(queueRowBlock).not.toContain('working ? " working-face" : ""');
    // クラス付与としての working-face は App.tsx 全体で1か所だけ。
    const occurrences = appSource.split('? " working-face" : ""').length - 1;
    expect(occurrences).toBe(1);
  });

  test("展開時に残る導線（▾ の土台と … の右列）は落としていない", () => {
    // トグルボタンの土台（展開時は flex-1 の空きだけが残る形）。
    expect(queueRowBlock).toContain(
      '{detailOpen && <span className="flex-1" />}',
    );
    // 展開時の …（操作シートの入口）は右列に残る。
    expect(queueRowBlock).toContain("{detailOpen && showOps && (");
  });

  test("畳んだ行の中身の出し分けは従来どおり（!detailOpen で出る）", () => {
    expect(queueRowBlock).toContain(
      "{!detailOpen && shownRank == null && <QueueCleanupDisplay item={item} />}",
    );
    expect(queueRowBlock).toContain("!detailOpen && rowNote");
  });
});
