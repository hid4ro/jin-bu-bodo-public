// drizzle/meta/_journal.json の整合の回帰テスト（item 139
// subtask 1330、2026-11-23、Codex先生の再々々レビュー指摘・
// 高2）。
//
// 背景：migration の適用は配信経路ではジャーナル経由で行われ
// るが、0074（waiting_requests.instruction_auto の追加）の
// SQL ファイルだけがあってジャーナルへの登録が漏れていた。
// ジャーナル経由では 0074 が適用されず、新サーバーが参照す
// る列が無いまま配信される状態だった。テストハーネス
// （confirmationQueue.test.ts 等）は .sql を直接列挙して適用
// するため、この欠落は全件成功でも拾えなかった。
//
// ここでは配信と同じ経路（ジャーナルの登録順に適用する）を
// 再現し、(1) ジャーナルが .sql ファイル全件と一致すること、
// (2) 0073 まで適用済みの DB がジャーナル経由の続き適用で
// 0074 を得られることを固定する。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const drizzleDir = join(import.meta.dir, "../../drizzle");

type JournalEntry = { idx: number; version: string; when: number; tag: string };
type Journal = { entries: JournalEntry[] };

function readJournal(): Journal {
  return JSON.parse(
    readFileSync(join(drizzleDir, "meta/_journal.json"), "utf8"),
  ) as Journal;
}

async function applyEntries(
  client: ReturnType<typeof createClient>,
  entries: JournalEntry[],
) {
  for (const entry of entries) {
    await client.executeMultiple(
      readFileSync(join(drizzleDir, `${entry.tag}.sql`), "utf8"),
    );
  }
}

async function columnNames(
  client: ReturnType<typeof createClient>,
  table: string,
): Promise<string[]> {
  const res = await client.execute(`PRAGMA table_info(${table})`);
  return res.rows.map((r) => String(r.name));
}

describe("migration ジャーナルの整合（item 139 subtask 1330）", () => {
  test("J1 ジャーナルの登録が drizzle の .sql ファイル全件と一致し、idx が連番になっている", () => {
    const files = readdirSync(drizzleDir)
      .filter((f) => f.endsWith(".sql"))
      .sort()
      .map((f) => f.replace(/\.sql$/, ""));
    const journal = readJournal();
    expect(journal.entries.map((e) => e.tag)).toEqual(files);
    expect(journal.entries.map((e) => e.idx)).toEqual(
      files.map((_, i) => i),
    );
  });

  test("J2 0073 まで適用済みの DB は、ジャーナル経由の続き適用で instruction_auto 列を得る", async () => {
    const journal = readJournal();
    const boundary = "0073_waiting_request_answer_mode_evidence_scope";
    const upto = journal.entries.filter((e) => e.tag <= boundary);
    const rest = journal.entries.filter((e) => e.tag > boundary);
    // 0073 の後に続きがあること自体が前提（0074 がジャーナル
    // に無ければ、ここで既に欠落が分かる）。
    expect(rest.map((e) => e.tag)).toContain(
      "0074_waiting_request_instruction_auto",
    );
    const client = createClient({ url: ":memory:" });
    await applyEntries(client, upto);
    expect(await columnNames(client, "waiting_requests")).not.toContain(
      "instruction_auto",
    );
    // 配信と同じ経路：ジャーナルの残りを順に適用する。
    await applyEntries(client, rest);
    expect(await columnNames(client, "waiting_requests")).toContain(
      "instruction_auto",
    );
  });

  test("J3 更地の DB へジャーナル全件を適用すると instruction_auto 列がある", async () => {
    const client = createClient({ url: ":memory:" });
    await applyEntries(client, readJournal().entries);
    expect(await columnNames(client, "waiting_requests")).toContain(
      "instruction_auto",
    );
  });
});
