// subtask 1827（2026-11-29 本人指示「二重すぎ。色だけでいい」）
// の回帰テスト。
//
// 受け入れ条件：
// - キュー行の作業中表示は「色＋アイコン」だけ。行の作業中色
//   （.working-row の薄い染み＋タイトル横の「作業中」バッジ）は
//   残し、担当の顔アイコン（PersonAvatar）だけを並べる。
// - subtask 1824 で入れたタイル同形ブロック（QueueRowWorkingSub：
//   名前・種別チップ・作業文・進捗数字・進捗バー・推定）は廃止し、
//   キュー行には出さない（誰が何を・進捗は「いま動いている人」
//   側に一本化）。
// - 異常系は分かる形を残す：メタ行の「⚠ 確認が必要」は常時表示
//   のまま、顔のパルスは「確認が必要」な担当だけ止まる。
// - 担当の帰属は sWorkingAssignmentCount と同じ規則（担当なしは
//   案件の主担当へ寄せ、ひろむは出さない）。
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

describe("キュー行の作業中表示は色＋アイコンだけ（subtask 1827）", () => {
  test("タイル同形ブロック（QueueRowWorkingSub）は廃止されている", () => {
    expect(appSource).not.toContain("function QueueRowWorkingSub(");
    expect(queueRowBlock).not.toContain("<QueueRowWorkingSub");
  });

  test("キュー行は担当アイコンだけを出す", () => {
    expect(queueRowBlock).toContain("<QueueRowWorkingFaces");
    expect(facesBlock).toContain("<PersonAvatar");
    expect(facesBlock).toContain('variant="working"');
  });

  test("顔の並びに名前・作業文・進捗・推定は含まれない", () => {
    expect(facesBlock).not.toContain("AnimatedNumber");
    expect(facesBlock).not.toContain("vis-live-track");
    expect(facesBlock).not.toContain("formatEstMinutes");
    expect(facesBlock).not.toContain("personKindLabels");
    expect(facesBlock).not.toContain("subPeopleNote");
    expect(facesBlock).not.toContain("s.title");
  });

  test("行の作業中色は残る（染み＋作業中バッジ）", () => {
    expect(queueRowBlock).toContain('working ? "working-row" : ""');
    expect(queueRowBlock).toContain("<InboxWorkingBadge");
  });

  test("異常系は残る（確認が必要はメタ行に常時表示、顔のパルスが止まる）", () => {
    expect(queueRowBlock).toContain("⚠ 確認が必要");
    expect(queueRowBlock).toContain("checkNeeded");
    expect(facesBlock).toContain('data-signal={live ? "live"');
    expect(facesBlock).toContain('!states.includes("stale")');
  });

  test("担当の帰属は割り当て単位の規則と同じ（主担当へ寄せ、ひろむは出さない）", () => {
    expect(facesBlock).toContain("parsePeople(sub.people).main ?? itemMain");
    expect(facesBlock).toContain("PEOPLE_STRIP_EXCLUDED");
  });
});
