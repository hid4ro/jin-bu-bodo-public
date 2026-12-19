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

describe("キュー行の作業中表示", () => {
  test("作業中色を保ち、担当アイコンと状態チップを省く", () => {
    expect(queueRowBlock).toContain('working ? "working-row" : ""');
    expect(queueRowBlock).not.toContain("<QueueRowWorkingFaces");
    expect(queueRowBlock).not.toContain("<InboxWorkingBadge");
    expect(queueRowBlock).not.toContain("hdot-queue-cue");
  });
});
