// 成果物タブの横断検索のテスト（INBOX ステージ6）。
import { describe, expect, test } from "bun:test";
import {
  buildInboxFileRows,
  filterInboxFiles,
  type InboxFileItem,
  type InboxFileRow,
} from "./FilesTab";

function row(partial: Partial<InboxFileRow> = {}): InboxFileRow {
  return {
    file: {
      id: 1,
      name: "myuchan_mascot_v3935.apk",
      url: "https://example.invalid/v3935.apk",
      size_bytes: 123,
      expires_at: null,
      created_at: "2026-11-26T21:00:00+09:00",
    },
    itemId: 1,
    itemTitle: "常駐マスコット",
    itemCategory: "マスコット",
    ...partial,
  };
}

describe("filterInboxFiles", () => {
  const rows = [
    row(),
    row({
      file: {
        id: 2,
        name: "spot_v89_notes.md",
        url: "https://example.invalid/notes.md",
        size_bytes: 45,
        expires_at: null,
        created_at: "2026-11-26T20:00:00+09:00",
      },
      itemTitle: "行きたいスポット通知",
      itemCategory: "スポット",
    }),
  ];
  test("空欄なら全件（並びは変えない）", () => {
    expect(filterInboxFiles(rows, "")).toEqual(rows);
    expect(filterInboxFiles(rows, "   ")).toEqual(rows);
  });
  test("ファイル名の部分一致", () => {
    expect(filterInboxFiles(rows, "mascot").map((r) => r.file.id)).toEqual([1]);
  });
  test("案件名の部分一致", () => {
    expect(filterInboxFiles(rows, "スポット").map((r) => r.file.id)).toEqual([2]);
  });
  test("カテゴリの部分一致", () => {
    expect(filterInboxFiles(rows, "マスコット").map((r) => r.file.id)).toEqual([1]);
  });
  test("大文字小文字を区別しない", () => {
    expect(filterInboxFiles(rows, "APK").map((r) => r.file.id)).toEqual([1]);
  });
  test("合うものが無ければ空", () => {
    expect(filterInboxFiles(rows, "存在しない名前")).toEqual([]);
  });
});

describe("buildInboxFileRows", () => {
  // ステージ7指摘3・中（subtask 1650）：通常非表示の完了案件
  // （完了＋予定なしで baseItems から外れる）のファイルも、横断
  // 検索の行に含める。App.tsx は全件の items を渡す。
  const completedItem: InboxFileItem = {
    id: 99,
    title: "終わった案件",
    category: "転職",
    files: [
      {
        id: 9,
        name: "done_report.pdf",
        url: "https://example.invalid/done.pdf",
        size_bytes: 10,
        expires_at: null,
        created_at: "2026-11-20T10:00:00+09:00",
      },
    ],
  };
  const activeItem: InboxFileItem = {
    id: 100,
    title: "進んでいる案件",
    category: "スポット",
    files: [
      {
        id: 10,
        name: "active_notes.md",
        url: "https://example.invalid/active.md",
        size_bytes: 20,
        expires_at: null,
        created_at: "2026-11-26T10:00:00+09:00",
      },
    ],
  };
  test("完了案件のファイルも行に含める", () => {
    const rows = buildInboxFileRows([completedItem, activeItem]);
    expect(rows.map((r) => r.file.id)).toEqual([10, 9]);
  });
  test("完了案件のファイルを検索で拾える", () => {
    const rows = buildInboxFileRows([completedItem, activeItem]);
    expect(filterInboxFiles(rows, "done_report").map((r) => r.file.id)).toEqual([9]);
    expect(filterInboxFiles(rows, "終わった案件").map((r) => r.file.id)).toEqual([9]);
  });
});
