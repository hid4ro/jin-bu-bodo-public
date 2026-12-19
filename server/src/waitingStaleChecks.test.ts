// 陳腐化候補の確認記録（waiting_stale_checks）の回帰テスト
// （対応待ち判定リファイン実装3、item 139 subtask 973、2026-11-22、
// Codexの設計 codex_waiting_refine_20261122.md §3）。
//
// 固定する不変条件：
// - 確認の記録は候補キー（request:<依頼ID>／subtask:<サブタスクID>）
//   単位で1件だけ持つ。再記録は上書き（指紋・確認時刻・次回確認
//   時刻を差し替え、resolved は confirmed に戻る）。
// - 再評価の判定（evaluateStaleCandidates）：記録なし／resolved は
//   due、根拠の指紋が変われば次回確認時刻の前でも due、新しい根拠
//   が出た時だけ再評価する。指紋が同じで次回確認時刻より前は
//   suppressed、時刻に達したら due（recheck_time）。
// - 対象の検証：サブタスク・依頼はその案件のものでなければならず、
//   candidate_key は由来（subtask_id／request_id）と一致しなければ
//   ならない。両方指定・両方なしは失敗する。失敗時は何も書かない。
import { describe, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { asc, eq } from "drizzle-orm";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { Ctx } from "@hatch/space-sdk";

type Db = LibSQLDatabase<typeof schema>;

async function makeHarness() {
  const client = createClient({ url: ":memory:" });
  const dir = join(import.meta.dir, "../../drizzle");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of files) {
    await client.executeMultiple(readFileSync(join(dir, f), "utf8"));
  }
  const rawDb = drizzle(client, { schema });
  const ctx = {
    db: () => rawDb,
    slug: "jin-bu-bodo",
    invocationId: "waiting-stale-checks-test",
    spaceDir: "/tmp",
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async () => {
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return { ctx, rawDb };
}

async function createItemWithUserSubtask(ctx: Ctx, title: string) {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title,
    status: null,
  });
  const { id: subId } = await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "打ち合わせに参加",
    people: "オーナー",
  });
  return { itemId: id, subtaskId: subId };
}

async function staleRows(db: Db) {
  return await db
    .select()
    .from(schema.waitingStaleChecks)
    .orderBy(asc(schema.waitingStaleChecks.id));
}

const HOUR = 3600_000;

describe("陳腐化の再通知抑制（subtask 973）", () => {
  test("記録なしの候補は due（no_record）", async () => {
    const { ctx } = await makeHarness();
    const { subtaskId } = await createItemWithUserSubtask(ctx, "候補なし案件");
    const res = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [
        { candidate_key: `subtask:${subtaskId}`, evidence_fingerprint: "fp1" },
      ],
      now_ms: 1_000_000,
    });
    expect(res.results).toEqual([
      {
        candidate_key: `subtask:${subtaskId}`,
        due: true,
        reason: "no_record",
        next_check_at: null,
      },
    ]);
  });

  test("確認を記録すると、同じ根拠では次回確認時刻まで抑制される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "抑制される案件",
    );
    const before = Date.now();
    const rec = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: `subtask:${subtaskId}`,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    const after = Date.now();
    expect(rec.confirmed_at).toBeGreaterThanOrEqual(before);
    expect(rec.confirmed_at).toBeLessThanOrEqual(after);
    // 既定の抑制は24時間。
    expect(rec.next_check_at - rec.confirmed_at).toBe(24 * HOUR);

    const rows = await staleRows(rawDb);
    expect(rows.length).toBe(1);
    expect(rows[0]!.state).toBe("confirmed");
    expect(rows[0]!.evidenceFingerprint).toBe("fp1");

    // 次回確認時刻より前・同じ指紋 → suppressed。
    const suppressed = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [
        { candidate_key: `subtask:${subtaskId}`, evidence_fingerprint: "fp1" },
      ],
      now_ms: rec.next_check_at - 1,
    });
    expect(suppressed.results[0]).toEqual({
      candidate_key: `subtask:${subtaskId}`,
      due: false,
      reason: "suppressed",
      next_check_at: rec.next_check_at,
    });

    // 次回確認時刻に達した → due（recheck_time）。
    const due = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [
        { candidate_key: `subtask:${subtaskId}`, evidence_fingerprint: "fp1" },
      ],
      now_ms: rec.next_check_at,
    });
    expect(due.results[0]).toEqual({
      candidate_key: `subtask:${subtaskId}`,
      due: true,
      reason: "recheck_time",
      next_check_at: rec.next_check_at,
    });
  });

  test("新しい根拠が出たら、次回確認時刻の前でも due（evidence_changed）", async () => {
    const { ctx } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "根拠が変わる案件",
    );
    const rec = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: `subtask:${subtaskId}`,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    const res = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [
        { candidate_key: `subtask:${subtaskId}`, evidence_fingerprint: "fp2" },
      ],
      now_ms: rec.confirmed_at + 60_000,
    });
    expect(res.results[0]!.due).toBe(true);
    expect(res.results[0]!.reason).toBe("evidence_changed");
    expect(res.results[0]!.next_check_at).toBe(rec.next_check_at);
  });

  test("抑制時間は suppress_hours で指定できる", async () => {
    const { ctx } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "抑制時間を指定する案件",
    );
    const rec = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: `subtask:${subtaskId}`,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
      suppress_hours: 6,
    });
    expect(rec.next_check_at - rec.confirmed_at).toBe(6 * HOUR);
  });

  test("再記録は同じ候補キーの1件を上書きする", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "上書きされる案件",
    );
    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: `subtask:${subtaskId}`,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    const rec2 = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: `subtask:${subtaskId}`,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
      note: "根拠が増えたので再確認した",
    });
    const rows = await staleRows(rawDb);
    expect(rows.length).toBe(1);
    expect(rows[0]!.evidenceFingerprint).toBe("fp2");
    expect(rows[0]!.note).toBe("根拠が増えたので再確認した");
    expect(rows[0]!.confirmedAt?.getTime()).toBe(rec2.confirmed_at);
  });

  test("依頼由来の候補も記録・抑制できる", async () => {
    const { ctx } = await makeHarness();
    const { itemId } = await createItemWithUserSubtask(ctx, "依頼由来の案件");
    const created = await Actions.createWaitingRequest.handler(ctx, {
      item_id: itemId,
      instruction: "届いたら確認する",
      publish: true,
    });
    const key = `request:${created.request_id}`;
    const rec = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      request_id: created.request_id,
      evidence_fingerprint: "req-fp",
    });
    expect(rec.candidate_key).toBe(key);
    const res = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "req-fp" }],
      now_ms: rec.confirmed_at + 1,
    });
    expect(res.results[0]!.due).toBe(false);
    expect(res.results[0]!.reason).toBe("suppressed");
  });

  test("resolve した記録は抑制に使わず、再記録で confirmed に戻る", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "閉じる案件",
    );
    const key = `subtask:${subtaskId}`;
    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    const resolved = await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: key,
    });
    expect(resolved).toEqual({
      ok: true,
      found: true,
      already_resolved: false,
      version_mismatch: false,
    });
    // 冪等：もう一度閉じても成功で already_resolved。
    const again = await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: key,
    });
    expect(again).toEqual({
      ok: true,
      found: true,
      already_resolved: true,
      version_mismatch: false,
    });
    // 存在しないキーは found=false で成功。
    const missing = await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: "subtask:999999",
    });
    expect(missing).toEqual({
      ok: true,
      found: false,
      already_resolved: false,
      version_mismatch: false,
    });

    const res = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp1" }],
      now_ms: Date.now(),
    });
    expect(res.results[0]!.due).toBe(true);
    expect(res.results[0]!.reason).toBe("resolved");

    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    const rows = await staleRows(rawDb);
    expect(rows.length).toBe(1);
    expect(rows[0]!.state).toBe("confirmed");
    expect(rows[0]!.resolvedAt).toBeNull();
  });

  test("対象の検証に失敗すると何も書かない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createItemWithUserSubtask(ctx, "検証用A");
    const b = await createItemWithUserSubtask(ctx, "検証用B");

    // 別案件のサブタスク。
    await expect(
      Actions.recordStaleCheckConfirmation.handler(ctx, {
        candidate_key: `subtask:${b.subtaskId}`,
        item_id: a.itemId,
        subtask_id: b.subtaskId,
        evidence_fingerprint: "fp",
      }),
    ).rejects.toThrow("対象サブタスクがこの案件のものではありません");

    // candidate_key が由来と一致しない。
    await expect(
      Actions.recordStaleCheckConfirmation.handler(ctx, {
        candidate_key: `subtask:${a.subtaskId + 1000}`,
        item_id: a.itemId,
        subtask_id: a.subtaskId,
        evidence_fingerprint: "fp",
      }),
    ).rejects.toThrow("candidate_key は");

    // subtask_id と request_id の両方指定。
    await expect(
      Actions.recordStaleCheckConfirmation.handler(ctx, {
        candidate_key: `subtask:${a.subtaskId}`,
        item_id: a.itemId,
        subtask_id: a.subtaskId,
        request_id: "wr-whatever",
        evidence_fingerprint: "fp",
      }),
    ).rejects.toThrow("どちらか一方だけ");

    // 存在しない依頼。
    await expect(
      Actions.recordStaleCheckConfirmation.handler(ctx, {
        candidate_key: "request:wr-missing",
        item_id: a.itemId,
        request_id: "wr-missing",
        evidence_fingerprint: "fp",
      }),
    ).rejects.toThrow("対象の確認依頼がこの案件のものではありません");

    expect((await staleRows(rawDb)).length).toBe(0);
  });

  test("listStaleCheckRecords は記録を返し item_id で絞れる", async () => {
    const { ctx } = await makeHarness();
    const a = await createItemWithUserSubtask(ctx, "一覧用A");
    const b = await createItemWithUserSubtask(ctx, "一覧用B");
    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: `subtask:${a.subtaskId}`,
      item_id: a.itemId,
      subtask_id: a.subtaskId,
      evidence_fingerprint: "fpA",
    });
    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: `subtask:${b.subtaskId}`,
      item_id: b.itemId,
      subtask_id: b.subtaskId,
      evidence_fingerprint: "fpB",
    });
    const all = await Actions.listStaleCheckRecords.handler(ctx, {});
    expect(all.records.length).toBe(2);
    const onlyA = await Actions.listStaleCheckRecords.handler(ctx, {
      item_id: a.itemId,
    });
    expect(onlyA.records.length).toBe(1);
    expect(onlyA.records[0]!.candidate_key).toBe(`subtask:${a.subtaskId}`);
    expect(onlyA.records[0]!.evidence_fingerprint).toBe("fpA");
    expect(onlyA.records[0]!.state).toBe("confirmed");
    expect(onlyA.records[0]!.next_check_at).not.toBeNull();
  });
});

// レビュー修正（item 139 subtask 1080、2026-11-22、Codexの
// 完成品レビュー指摘 中2件）で固定する不変条件：
// - 通知権（claim）は候補キー＋指紋に対して原子的に1実行だけが
//   取れる。同じ指紋の2回目は already_claimed で失敗する。確認
//   済みで抑制中の候補は suppressed で取れず、指紋が変われば
//   取れる。失効した claim（TTL 超過）は再取得でき、evaluate は
//   新鮮な claim を claimed（due=false）、失効を claim_expired
//   （due）と判定する。
// - resolve は版（updated_at）を渡すと、その版のままの記録だけを
//   閉じる。版が進んだ記録は version_mismatch で閉じない。
// - recordStaleCheckConfirmation は単一 upsert で、既存行がある
//   状態の再記録でも一意制約で落ちない。claim 中の行への記録は
//   confirmed へ進み、claimed_at が消える。
describe("陳腐化の再通知抑制のレビュー修正（subtask 1080）", () => {
  const CLAIM_TTL = 10 * 60_000;

  test("claim は1回だけ成功し、同じ指紋の2回目は already_claimed", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "claim する案件",
    );
    const key = `subtask:${subtaskId}`;
    const first = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(first.claimed).toBe(true);
    expect(first.reason).toBe("claimed");
    expect(first.claimed_at).not.toBeNull();

    // 2回目（別の実行が同じ候補・同じ指紋で取る）は失敗する。
    const second = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(second.claimed).toBe(false);
    expect(second.reason).toBe("already_claimed");
    expect(second.claimed_at).toBe(first.claimed_at);

    // 指紋が違っても、新鮮な claim がある間は取れない（保持中の
    // 実行が通知し、新しい根拠は次の周回で拾う）。
    const other = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
    });
    expect(other.claimed).toBe(false);
    expect(other.reason).toBe("already_claimed");

    const rows = await staleRows(rawDb);
    expect(rows.length).toBe(1);
    expect(rows[0]!.state).toBe("claimed");
    expect(rows[0]!.evidenceFingerprint).toBe("fp1");

    // evaluate：新鮮な claim は claimed（due=false）で、next_check_at
    // には claim の失効時刻が返る。
    const held = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp1" }],
      now_ms: first.claimed_at! + 1,
    });
    expect(held.results[0]).toEqual({
      candidate_key: key,
      due: false,
      reason: "claimed",
      next_check_at: first.claimed_at! + CLAIM_TTL,
    });
    // 失効後は claim_expired で due に戻る。
    const expired = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp1" }],
      now_ms: first.claimed_at! + CLAIM_TTL,
    });
    expect(expired.results[0]!.due).toBe(true);
    expect(expired.results[0]!.reason).toBe("claim_expired");
    // claim が新鮮な間は、根拠が変わっていても判定は claim 側と
    // 統一され due=false（subtask 1083、低1件目）。新しい根拠は
    // claim の失効後に evidence_changed として due になる。
    const changed = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp2" }],
      now_ms: first.claimed_at! + 1,
    });
    expect(changed.results[0]).toEqual({
      candidate_key: key,
      due: false,
      reason: "claimed",
      next_check_at: first.claimed_at! + CLAIM_TTL,
    });
    const changedAfterExpiry = await Actions.evaluateStaleCandidates.handler(
      ctx,
      {
        candidates: [{ candidate_key: key, evidence_fingerprint: "fp2" }],
        now_ms: first.claimed_at! + CLAIM_TTL,
      },
    );
    expect(changedAfterExpiry.results[0]!.due).toBe(true);
    expect(changedAfterExpiry.results[0]!.reason).toBe("evidence_changed");
  });

  test("確認済みで抑制中の候補は claim できず、指紋が変われば claim できる", async () => {
    const { ctx } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "抑制中は claim できない案件",
    );
    const key = `subtask:${subtaskId}`;
    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    const suppressed = await Actions.claimStaleCheckNotification.handler(
      ctx,
      {
        candidate_key: key,
        item_id: itemId,
        subtask_id: subtaskId,
        evidence_fingerprint: "fp1",
      },
    );
    expect(suppressed.claimed).toBe(false);
    expect(suppressed.reason).toBe("suppressed");
    expect(suppressed.next_check_at).not.toBeNull();

    const changed = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
    });
    expect(changed.claimed).toBe(true);
    expect(changed.reason).toBe("claimed");
  });

  test("失効した claim と resolve 済みの記録は claim し直せる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "claim し直す案件",
    );
    const key = `subtask:${subtaskId}`;
    const first = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(first.claimed).toBe(true);
    // claim を TTL より過去にずらして失効させる。
    await rawDb
      .update(schema.waitingStaleChecks)
      .set({ claimedAt: new Date(Date.now() - CLAIM_TTL - 1) })
      .where(eq(schema.waitingStaleChecks.candidateKey, key));
    const retaken = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(retaken.claimed).toBe(true);

    // resolve した記録も claim で取り直せる。
    await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: key,
    });
    const afterResolve = await Actions.claimStaleCheckNotification.handler(
      ctx,
      {
        candidate_key: key,
        item_id: itemId,
        subtask_id: subtaskId,
        evidence_fingerprint: "fp1",
      },
    );
    expect(afterResolve.claimed).toBe(true);
    const rows = await staleRows(rawDb);
    expect(rows.length).toBe(1);
    expect(rows[0]!.state).toBe("claimed");
    expect(rows[0]!.resolvedAt).toBeNull();
  });

  test("claim の後に確認を記録すると confirmed へ進み claim が消える", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "claim から確認へ進む案件",
    );
    const key = `subtask:${subtaskId}`;
    const claim = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(claim.claim_token).not.toBeNull();
    // トークンなしでは claim 中の行を confirmed へ進められない
    // （subtask 1083：claim と確認記録のひもづけ）。
    const noToken = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(noToken.token_mismatch).toBe(true);
    expect((await staleRows(rawDb))[0]!.state).toBe("claimed");
    // 既存行（claimed）がある状態での record は一意制約で落ちない。
    const rec = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
      claim_token: claim.claim_token,
    });
    expect(rec.token_mismatch).toBe(false);
    expect(rec.candidate_key).toBe(key);
    const rows = await staleRows(rawDb);
    expect(rows.length).toBe(1);
    expect(rows[0]!.state).toBe("confirmed");
    expect(rows[0]!.claimedAt).toBeNull();
    expect(rows[0]!.claimToken).toBeNull();
    expect(rows[0]!.confirmedAt?.getTime()).toBe(rec.confirmed_at);
    // 確認後は通常の抑制に戻る。
    const res = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp1" }],
      now_ms: rec.confirmed_at + 1,
    });
    expect(res.results[0]!.due).toBe(false);
    expect(res.results[0]!.reason).toBe("suppressed");
  });

  test("resolve は版が一致する記録だけを閉じ、版が進んだ記録は閉じない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "版照合する案件",
    );
    const key = `subtask:${subtaskId}`;
    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    const listed = await Actions.listStaleCheckRecords.handler(ctx, {
      item_id: itemId,
    });
    const version = listed.records[0]!.updated_at;

    // 観測した版と違う版では閉じない。
    const wrong = await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: key,
      expected_updated_at: version - 1000,
    });
    expect(wrong).toEqual({
      ok: true,
      found: true,
      already_resolved: false,
      version_mismatch: true,
    });
    expect((await staleRows(rawDb))[0]!.state).toBe("confirmed");

    // その間に新しい確認が記録されて版が進んだら、古い版では
    // 閉じられない（レビューの再現ケース）。
    const newerVersion = version + 60_000;
    await rawDb
      .update(schema.waitingStaleChecks)
      .set({ updatedAt: new Date(newerVersion) })
      .where(eq(schema.waitingStaleChecks.candidateKey, key));
    const stale = await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: key,
      expected_updated_at: version,
    });
    expect(stale.version_mismatch).toBe(true);
    expect((await staleRows(rawDb))[0]!.state).toBe("confirmed");

    // 現在の版を渡せば閉じられる。
    const closed = await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: key,
      expected_updated_at: newerVersion,
    });
    expect(closed).toEqual({
      ok: true,
      found: true,
      already_resolved: false,
      version_mismatch: false,
    });
    expect((await staleRows(rawDb))[0]!.state).toBe("resolved");
  });

  test("claim の対象検証に失敗すると何も書かない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const a = await createItemWithUserSubtask(ctx, "claim 検証用A");
    const b = await createItemWithUserSubtask(ctx, "claim 検証用B");
    await expect(
      Actions.claimStaleCheckNotification.handler(ctx, {
        candidate_key: `subtask:${b.subtaskId}`,
        item_id: a.itemId,
        subtask_id: b.subtaskId,
        evidence_fingerprint: "fp",
      }),
    ).rejects.toThrow("対象サブタスクがこの案件のものではありません");
    await expect(
      Actions.claimStaleCheckNotification.handler(ctx, {
        candidate_key: `subtask:${a.subtaskId + 1000}`,
        item_id: a.itemId,
        subtask_id: a.subtaskId,
        evidence_fingerprint: "fp",
      }),
    ).rejects.toThrow("candidate_key は");
    expect((await staleRows(rawDb)).length).toBe(0);
  });
});

// 再レビュー修正（item 139 subtask 1083、2026-11-22、Codexの
// 再レビュー指摘 中2件・低1件）で固定する不変条件：
// - claim は取得ごとに一意のトークンを発行し、record は保存中の
//   トークンと一致する claim_token を渡された場合だけ confirmed
//   へ進める。失効した claim のトークンでは、新しい claim も、
//   新しい保持者が確認済みにした記録も上書きできない。トークン
//   なしでは claimed 中の行を進められず、claimed でない行への
//   従来の直接記録は従来どおり動く。
// - 版照合は revision（更新ごとに+1）で行う。updated_at が同じ
//   ミリ秒のまま revision だけ進んだ記録は、古い revision では
//   閉じられず、両方渡した場合は revision が優先される。
// - evaluate は claim が新鮮な間は根拠が変わっていても
//   due=false（claimed、next_check_at は claim の失効時刻）とし、
//   claim 側の already_claimed と判定を統一する。失効後に初めて
//   evidence_changed／claim_expired として due になる。
describe("陳腐化の再通知抑制の再レビュー修正（subtask 1083）", () => {
  const CLAIM_TTL = 10 * 60_000;

  test("古い claim のトークンでは新しい claim や確認記録を上書きできない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "トークン照合する案件",
    );
    const key = `subtask:${subtaskId}`;
    // 実行Aが claim を取る。
    const claimA = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(claimA.claimed).toBe(true);
    const tokenA = claimA.claim_token;
    expect(typeof tokenA).toBe("string");
    expect(tokenA!.length).toBeGreaterThan(0);

    // 違うトークンでは confirmed へ進めない。
    const wrong = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
      claim_token: "not-the-current-token",
    });
    expect(wrong.token_mismatch).toBe(true);
    let rows = await staleRows(rawDb);
    expect(rows[0]!.state).toBe("claimed");
    expect(rows[0]!.claimToken).toBe(tokenA);

    // トークンなしでも claim 中の行は進められない。
    const noToken = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(noToken.token_mismatch).toBe(true);
    expect((await staleRows(rawDb))[0]!.state).toBe("claimed");

    // Aが止まって claim が失効し、実行Bが新しい根拠で取り直す。
    await rawDb
      .update(schema.waitingStaleChecks)
      .set({ claimedAt: new Date(Date.now() - CLAIM_TTL - 1) })
      .where(eq(schema.waitingStaleChecks.candidateKey, key));
    const claimB = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
    });
    expect(claimB.claimed).toBe(true);
    const tokenB = claimB.claim_token;
    expect(tokenB).not.toBeNull();
    expect(tokenB).not.toBe(tokenA);

    // Aの遅れて届いた記録（古いトークン・古い根拠）は、Bの claim
    // を消せない（レビューの再現ケース前半）。
    const lateA = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
      claim_token: tokenA,
    });
    expect(lateA.token_mismatch).toBe(true);
    rows = await staleRows(rawDb);
    expect(rows[0]!.state).toBe("claimed");
    expect(rows[0]!.evidenceFingerprint).toBe("fp2");
    expect(rows[0]!.claimToken).toBe(tokenB);

    // Bが正しいトークンで記録すると confirmed へ進む。
    const recB = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
      claim_token: tokenB,
    });
    expect(recB.token_mismatch).toBe(false);
    rows = await staleRows(rawDb);
    expect(rows[0]!.state).toBe("confirmed");
    expect(rows[0]!.claimToken).toBeNull();

    // Bの確認後に届いたAの記録も、根拠を古い値へ戻せない
    // （レビューの再現ケース後半）。
    const lateA2 = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
      claim_token: tokenA,
    });
    expect(lateA2.token_mismatch).toBe(true);
    rows = await staleRows(rawDb);
    expect(rows[0]!.state).toBe("confirmed");
    expect(rows[0]!.evidenceFingerprint).toBe("fp2");
  });

  test("revision は更新ごとに増え、同ミリ秒の更新でも古い revision では閉じられない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "revision で版照合する案件",
    );
    const key = `subtask:${subtaskId}`;
    const listOne = async () =>
      (await Actions.listStaleCheckRecords.handler(ctx, { item_id: itemId }))
        .records[0]!;

    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect((await listOne()).revision).toBe(1);

    const claim = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
    });
    expect((await listOne()).revision).toBe(2);

    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
      claim_token: claim.claim_token,
    });
    expect((await listOne()).revision).toBe(3);

    // 時刻を固定し、同じミリ秒のまま更新を重ねる（Codexの検証
    // 方法）：観測時点の updated_at と revision を読み、その後に
    // もう1回書き込み、updated_at を観測時点と同じ値へ戻す。
    const FIXED_MS = 1_900_000_000_000;
    await rawDb
      .update(schema.waitingStaleChecks)
      .set({ updatedAt: new Date(FIXED_MS) })
      .where(eq(schema.waitingStaleChecks.candidateKey, key));
    const observed = await listOne();
    expect(observed.updated_at).toBe(FIXED_MS);
    expect(observed.revision).toBe(3);

    await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
    });
    await rawDb
      .update(schema.waitingStaleChecks)
      .set({ updatedAt: new Date(FIXED_MS) })
      .where(eq(schema.waitingStaleChecks.candidateKey, key));
    const advanced = await listOne();
    // updated_at は観測時点と同ミリ秒のまま、revision だけ進んだ。
    expect(advanced.updated_at).toBe(FIXED_MS);
    expect(advanced.revision).toBe(4);

    // 古い revision では閉じられない。expected_updated_at は観測
    // 値と一致する（updated_at だけでは区別できない）が、両方
    // 渡した場合は revision が優先される。
    const stale = await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: key,
      expected_updated_at: FIXED_MS,
      expected_revision: 3,
    });
    expect(stale.version_mismatch).toBe(true);
    expect((await staleRows(rawDb))[0]!.state).toBe("confirmed");

    // 現在の revision を渡せば閉じられ、閉じる操作自体も
    // revision を進める。
    const closed = await Actions.resolveStaleCheckRecord.handler(ctx, {
      candidate_key: key,
      expected_revision: 4,
    });
    expect(closed).toEqual({
      ok: true,
      found: true,
      already_resolved: false,
      version_mismatch: false,
    });
    expect((await staleRows(rawDb))[0]!.state).toBe("resolved");
    expect((await listOne()).revision).toBe(5);
  });

  test("claim 有効中は根拠が変わっても evaluate は due=false で、失効後に due になる", async () => {
    const { ctx } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "evaluate と claim を統一する案件",
    );
    const key = `subtask:${subtaskId}`;
    const claim = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    const claimedAt = claim.claimed_at!;

    // claim が新鮮な間は、新しい根拠でも due=false（claimed）。
    // next_check_at は claim の失効時刻に揃う。
    const held = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp2" }],
      now_ms: claimedAt + 1,
    });
    expect(held.results[0]).toEqual({
      candidate_key: key,
      due: false,
      reason: "claimed",
      next_check_at: claimedAt + CLAIM_TTL,
    });
    // claim 側も同じ間は already_claimed で、判定が食い違わない。
    const reclaim = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp2",
    });
    expect(reclaim.claimed).toBe(false);
    expect(reclaim.reason).toBe("already_claimed");

    // 失効後は、新しい根拠は evidence_changed、同じ根拠は
    // claim_expired として due になる。
    const changed = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp2" }],
      now_ms: claimedAt + CLAIM_TTL,
    });
    expect(changed.results[0]!.due).toBe(true);
    expect(changed.results[0]!.reason).toBe("evidence_changed");
    const expired = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp1" }],
      now_ms: claimedAt + CLAIM_TTL,
    });
    expect(expired.results[0]!.due).toBe(true);
    expect(expired.results[0]!.reason).toBe("claim_expired");
  });
});

// 再々レビュー修正（item 139 subtask 1086、2026-11-22、Codex
// の再々レビュー指摘 中1件）で固定する不変条件：
// - トークン付きの確認記録は条件付き UPDATE だけで、INSERT で
//   行を作らない。通知権を取得していない候補に任意のトークンを
//   渡しても confirmed は作られない。
// - トークンが正しくても、claim 時に提示した根拠と違う根拠は
//   確定できない（claim 中の保存指紋＝claim 時の指紋と照合）。
//   正しいトークン＋claim 時と同じ根拠では confirmed へ進める。
// - claim の TTL は record 側では照合しない：失効後に取り直さ
//   れていればトークンが変わって弾かれ、誰も取り直していなけ
//   れば元の実行の送信成功をそのまま確定できる。
describe("陳腐化の再通知抑制の再々レビュー修正（subtask 1086）", () => {
  const CLAIM_TTL = 10 * 60_000;

  test("未取得の候補にトークン付きで記録しても confirmed は作られない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "未取得なのにトークン付きで記録する案件",
    );
    const key = `subtask:${subtaskId}`;
    // 記録がまだ無い候補に、通知権を取得せず任意のトークンを
    // 渡して記録しようとしても、行は作られない（Codexの再現
    // ケース1：従来は INSERT がそのまま通って confirmed が
    // 作られた）。
    const rec = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
      claim_token: "token-without-any-claim",
    });
    expect(rec.token_mismatch).toBe(true);
    expect(rec.confirmed_at).toBe(0);
    expect(rec.next_check_at).toBe(0);
    expect((await staleRows(rawDb)).length).toBe(0);

    // 抑制もされていない：evaluate は no_record のまま due。
    const res = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp1" }],
      now_ms: Date.now(),
    });
    expect(res.results[0]).toEqual({
      candidate_key: key,
      due: true,
      reason: "no_record",
      next_check_at: null,
    });
  });

  test("正しいトークンでも claim 時と違う根拠は確定できず、同じ根拠では確定できる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "根拠まで照合する案件",
    );
    const key = `subtask:${subtaskId}`;
    // 根拠A（fp1）で claim を取る。
    const claim = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(claim.claimed).toBe(true);
    const token = claim.claim_token;
    expect(token).not.toBeNull();

    // 正しいトークン＋違う根拠（fp2）では確定できない（Codexの
    // 再現ケース2：従来はトークンだけ一致して根拠Bが確認済み
    // になり、その後 fp2 は次回確認時刻まで抑制された）。
    const wrongEvidence = await Actions.recordStaleCheckConfirmation.handler(
      ctx,
      {
        candidate_key: key,
        item_id: itemId,
        subtask_id: subtaskId,
        evidence_fingerprint: "fp2",
        claim_token: token,
      },
    );
    expect(wrongEvidence.token_mismatch).toBe(true);
    let rows = await staleRows(rawDb);
    expect(rows.length).toBe(1);
    expect(rows[0]!.state).toBe("claimed");
    expect(rows[0]!.evidenceFingerprint).toBe("fp1");
    expect(rows[0]!.claimToken).toBe(token);
    expect(rows[0]!.confirmedAt).toBeNull();

    // fp2 は抑制されていない：claim が失効すれば fp2 は
    // evidence_changed として due になる。
    const afterExpiry = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp2" }],
      now_ms: claim.claimed_at! + CLAIM_TTL,
    });
    expect(afterExpiry.results[0]!.due).toBe(true);
    expect(afterExpiry.results[0]!.reason).toBe("evidence_changed");

    // 正しいトークン＋claim 時と同じ根拠（fp1）では confirmed へ
    // 進める（従来の正系）。
    const rec = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
      claim_token: token,
    });
    expect(rec.token_mismatch).toBe(false);
    rows = await staleRows(rawDb);
    expect(rows.length).toBe(1);
    expect(rows[0]!.state).toBe("confirmed");
    expect(rows[0]!.evidenceFingerprint).toBe("fp1");
    expect(rows[0]!.claimToken).toBeNull();
    expect(rows[0]!.confirmedAt?.getTime()).toBe(rec.confirmed_at);
  });

  test("claim が失効しても、取り直されていない間は元のトークンで確定できる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const { itemId, subtaskId } = await createItemWithUserSubtask(
      ctx,
      "失効後も確定できる案件",
    );
    const key = `subtask:${subtaskId}`;
    const claim = await Actions.claimStaleCheckNotification.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
    });
    expect(claim.claimed).toBe(true);
    // claim を TTL より過去にずらして失効させる。別実行が取り
    // 直していない（トークンは元のまま）状態で、送信に時間が
    // かかった元の実行が記録する。
    await rawDb
      .update(schema.waitingStaleChecks)
      .set({ claimedAt: new Date(Date.now() - CLAIM_TTL - 1) })
      .where(eq(schema.waitingStaleChecks.candidateKey, key));
    const rec = await Actions.recordStaleCheckConfirmation.handler(ctx, {
      candidate_key: key,
      item_id: itemId,
      subtask_id: subtaskId,
      evidence_fingerprint: "fp1",
      claim_token: claim.claim_token,
    });
    // TTL は record の照合条件に含めない判断（DATA-PLAN の
    // subtask 1086 の節）：確定でき、抑制が効く。
    expect(rec.token_mismatch).toBe(false);
    const rows = await staleRows(rawDb);
    expect(rows[0]!.state).toBe("confirmed");
    const res = await Actions.evaluateStaleCandidates.handler(ctx, {
      candidates: [{ candidate_key: key, evidence_fingerprint: "fp1" }],
      now_ms: rec.confirmed_at + 1,
    });
    expect(res.results[0]!.due).toBe(false);
    expect(res.results[0]!.reason).toBe("suppressed");
  });
});
