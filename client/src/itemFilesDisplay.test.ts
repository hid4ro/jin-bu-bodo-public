// 成果物ファイル一覧の下部トグルの表示条件（subtask 1218）の回帰テスト。
// 受け入れ条件（本人のスクショ報告・指示）：
// - ファイルが少ない時は、展開しても下部に「隠す」ボタンを出さない
//   （上の1個だけ。実例：ファイル2件＝古い1件で二重に出ていた）。
// - 古いファイルが閾値（10件）以上ある時だけ、展開中に下部にも出す。
// - 畳んでいる時は、件数によらず下部には出さない。
import { describe, expect, test } from "bun:test";
import {
  OLDER_FILES_BOTTOM_TOGGLE_THRESHOLD,
  collapsedFileDownload,
  showsBottomOlderFilesToggle,
} from "./itemFilesDisplay";

describe("showsBottomOlderFilesToggle", () => {
  test("閾値は完了サブタスクの DONE_COLLAPSE_THRESHOLD と同値の10", () => {
    expect(OLDER_FILES_BOTTOM_TOGGLE_THRESHOLD).toBe(10);
  });

  test("スクショの実例：古いファイル1件では展開しても下部に出さない", () => {
    expect(showsBottomOlderFilesToggle(1, true)).toBe(false);
  });

  test("閾値未満（9件）では展開しても下部に出さない", () => {
    expect(showsBottomOlderFilesToggle(9, true)).toBe(false);
  });

  test("閾値ちょうど（10件）で展開中なら下部にも出す", () => {
    expect(showsBottomOlderFilesToggle(10, true)).toBe(true);
  });

  test("閾値超（25件）で展開中なら下部にも出す", () => {
    expect(showsBottomOlderFilesToggle(25, true)).toBe(true);
  });

  test("畳んでいる時は件数が多くても下部に出さない", () => {
    expect(showsBottomOlderFilesToggle(25, false)).toBe(false);
    expect(showsBottomOlderFilesToggle(0, false)).toBe(false);
  });
});

describe("collapsedFileDownload", () => {
  // now も expires_at もナイーブなローカル時刻文字列で作る（アプリの
  // naive local 規約と同じ）。両辺とも同じローカル時刻で解釈されるため、
  // テスト実行環境のタイムゾーンに依存しない。
  const now = new Date("2026-11-23T08:40:00");
  const file = (
    overrides: Partial<{
      id: number;
      name: string;
      url: string;
      expires_at: string | null;
      created_at: string;
      size_bytes: number | null;
    }> = {},
  ) => ({
    id: 1,
    name: "myuchan-mascot-v3.9.24.apk",
    url: "https://drive.google.com/uc?export=download&id=newest",
    expires_at: "2026-11-25T08:40:00",
    created_at: "2026-11-23T08:00:00",
    size_bytes: null as number | null,
    ...overrides,
  });

  test("ファイルが無ければ null", () => {
    expect(collapsedFileDownload([], now, new Set())).toBeNull();
  });

  test("最新1件だけを返す（古いファイルは返さない）", () => {
    const older = file({
      id: 2,
      name: "myuchan-mascot-v3.9.23.apk",
      url: "https://drive.google.com/uc?export=download&id=older",
      created_at: "2026-11-22T08:00:00",
    });
    const result = collapsedFileDownload([older, file()], now, new Set());
    expect(result).toEqual({
      url: "https://drive.google.com/uc?export=download&id=newest",
      name: "myuchan-mascot-v3.9.24.apk",
      expired: false,
      sizeBytes: null,
    });
  });

  test("登録日時が同じなら id が大きい方を最新とする", () => {
    const a = file({ id: 5, url: "https://example.com/a" });
    const b = file({ id: 6, url: "https://example.com/b" });
    expect(collapsedFileDownload([a, b], now, new Set())?.url).toBe(
      "https://example.com/b",
    );
  });

  // subtask 1317（2026-11-23）：本文に同じ URL が書かれていても
  // ダウンロードチップは常時出す（旧仕様の重複抑制は廃止）。
  test("最新ファイルの URL が既に表示済みでもダウンロードを返す（subtask 1317）", () => {
    const shown = new Set([
      "https://drive.google.com/uc?export=download&id=newest",
    ]);
    expect(collapsedFileDownload([file()], now, shown)).toEqual({
      url: "https://drive.google.com/uc?export=download&id=newest",
      name: "myuchan-mascot-v3.9.24.apk",
      expired: false,
      sizeBytes: null,
    });
  });

  test("URL が表示済みでも最新1件の選択は変わらない（subtask 1317）", () => {
    const shown = new Set([
      "https://drive.google.com/uc?export=download&id=newest",
      "https://example.com/older-valid",
    ]);
    const older = file({
      id: 2,
      name: "myuchan-mascot-v3.9.23.apk",
      url: "https://example.com/older-valid",
      created_at: "2026-11-22T08:00:00",
    });
    expect(collapsedFileDownload([older, file()], now, shown)?.name).toBe(
      "myuchan-mascot-v3.9.24.apk",
    );
  });

  // Codexレビュー指摘1［P2］（subtask 1240）の回帰テスト：期限切れ
  // と URL 重複が組み合わさった時、期限切れを先に判定して
  // expired:true を返す（重複除外で「期限切れ」ごと消えないこと）。
  test("期限切れの最新ファイルは URL が既に表示済みでも expired:true で返す", () => {
    const shown = new Set([
      "https://drive.google.com/uc?export=download&id=newest",
    ]);
    const result = collapsedFileDownload(
      [file({ expires_at: "2026-11-23T08:00:00" })],
      now,
      shown,
    );
    expect(result).toEqual({
      url: "https://drive.google.com/uc?export=download&id=newest",
      name: "myuchan-mascot-v3.9.24.apk",
      expired: true,
      sizeBytes: null,
    });
  });

  test("期限がちょうど今なら URL 重複でも期限切れとして返す", () => {
    const shown = new Set([
      "https://drive.google.com/uc?export=download&id=newest",
    ]);
    const result = collapsedFileDownload(
      [file({ expires_at: "2026-11-23T08:40:00" })],
      now,
      shown,
    );
    expect(result?.expired).toBe(true);
  });

  test("期限切れ＋URL重複でも古い有効ファイルへフォールバックしない", () => {
    const shown = new Set([
      "https://drive.google.com/uc?export=download&id=newest",
    ]);
    const older = file({
      id: 2,
      name: "myuchan-mascot-v3.9.23.apk",
      url: "https://example.com/older-valid",
      expires_at: "2026-11-25T08:40:00",
      created_at: "2026-11-22T08:00:00",
    });
    const result = collapsedFileDownload(
      [older, file({ expires_at: "2026-11-23T08:00:00" })],
      now,
      shown,
    );
    expect(result).toEqual({
      url: "https://drive.google.com/uc?export=download&id=newest",
      name: "myuchan-mascot-v3.9.24.apk",
      expired: true,
      sizeBytes: null,
    });
  });

  test("期限切れの最新ファイルは expired:true で返す（リンクにしない）", () => {
    const result = collapsedFileDownload(
      [file({ expires_at: "2026-11-23T08:00:00" })],
      now,
      new Set(),
    );
    expect(result).toEqual({
      url: "https://drive.google.com/uc?export=download&id=newest",
      name: "myuchan-mascot-v3.9.24.apk",
      expired: true,
      sizeBytes: null,
    });
  });

  test("期限がちょうど今なら期限切れ（ItemFiles と同じ <= 判定）", () => {
    const result = collapsedFileDownload(
      [file({ expires_at: "2026-11-23T08:40:00" })],
      now,
      new Set(),
    );
    expect(result?.expired).toBe(true);
  });

  test("expires_at が無ければ期限切れにならない", () => {
    const result = collapsedFileDownload(
      [file({ expires_at: null })],
      now,
      new Set(),
    );
    expect(result?.expired).toBe(false);
  });

  test("expires_at が読めない文字列でも期限切れにしない", () => {
    const result = collapsedFileDownload(
      [file({ expires_at: "not-a-date" })],
      now,
      new Set(),
    );
    expect(result?.expired).toBe(false);
  });

  // 【item 69 subtask 2045、ふーたんレビュー指摘3】0バイトの
  // ファイルでも sizeBytes: 0 がそのまま残る（null に潰れない
  // こと）。?? null の潰し方が 0 を null にしないかの回帰。
  // 表示側は formatFileSize(0) = "0 B" で出す（描画テストは
  // stage7a1.test.tsx の「0バイトの添付ファイルは「0 B」と出す」）。
  test("0バイトのファイルでも sizeBytes: 0 が残る（null に潰れない）", () => {
    const result = collapsedFileDownload(
      [file({ size_bytes: 0 })],
      now,
      new Set(),
    );
    expect(result).toEqual({
      url: "https://drive.google.com/uc?export=download&id=newest",
      name: "myuchan-mascot-v3.9.24.apk",
      expired: false,
      sizeBytes: 0,
    });
  });

  test("サイズありのファイルは sizeBytes がそのまま残る", () => {
    const result = collapsedFileDownload(
      [file({ size_bytes: 1234567 })],
      now,
      new Set(),
    );
    expect(result?.sizeBytes).toBe(1234567);
  });
});
