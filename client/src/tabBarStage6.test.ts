import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { boardTabs, pastTabs } from "./inbox/boardNavigation";

const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");

test("三つの画面タブと、これまでの四つの行き先", () => {
  expect(boardTabs).toEqual([["now", "いま"], ["today", "今日"], ["past/cases", "これまで"]]);
  expect(pastTabs).toEqual([
    ["past/cases", "案件"], ["past/reports", "報告"], ["past/look", "検証"], ["past/files", "ファイル"],
  ]);
  expect(app).toContain("<BoardHeader");
  expect(app).toContain("<PastTab");
});

test("既存の案件、報告、検証、成果物はこれまでから開ける", () => {
  expect(app).toContain('now: "概要", today: "予定", "past/cases": "一覧"');
  expect(app).toContain('"past/reports": "報告", "past/look": "検証", "past/files": "成果物"');
  expect(app).toContain("<PastReportRows");
  expect(app).toContain("<PastFilesRows");
  const pastAt = app.indexOf("<PastTab");
  const verificationAt = app.indexOf("<BoardVerification", pastAt);
  expect(verificationAt).toBeGreaterThan(pastAt);
  expect(verificationAt).toBeLessThan(app.indexOf("</PastTab>", pastAt));
  expect(app).toContain('<div className="list" aria-label="全案件"');
  expect(app).not.toContain("InboxBackButton");
});
