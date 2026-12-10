// 完了実績台帳と報告履歴（item 292 subtask 2148、2026-12-02、
// 第4ゲーム最終仕様「結果報告の書き漏れ対策」の第1フェーズ）。
//
// 設計の正：board_mendan_game4_final_spec_20261202.md（四者面談
// ラウンド4の最終合意A〜H）。このモジュールが担うのは第1フェー
// ズ＝台帳の基盤：
// - 完了の事実を completion_records へ追記する（事実の層）
// - 報告を completion_reports へ登録し、完了実績へID集合で紐付
//   ける（要約の層、共通報告APIの核）
// - items.report を台帳から作る派生キャッシュとして更新する
//   （単一経路。失敗は独立した障害として記録し、登録は止めない）
// - 台帳に無い完了の自動補記（見張りの回復処理の核）
// - 取り消し（行の追記のみ。元の事実は消さない）
// - 照合の読み取り（案件ごとの4状態集計と未要約件数）
//
// 第1フェーズでやらないこと（作業記録に残す残フェーズ）：
// - 完了ゲートの必須検証（報告方針が無い完了を拒否する）は第2
//   フェーズ。第1ゲームの本人対応宣言（sub 2146）と同じ完了操作
//   に同居させるため、共通完了API側の形が決まってから入れる。
// - 結果報告シートの台帳派生ビュー化とクライアント表示は第3
//   フェーズ。監査の死活指標（合意F）は第4フェーズ。
// - 12/1分の遡及移行は未決事項Hのため実装しない（判断材料は
//   作業記録）。origin='遡及' の値域だけ用意してある。
//
// 原子性について：第1フェーズの完了記録は、updateSubtask の完了
// 遷移が確定した直後のフックで書く（再確認プランの起動と同じ
// 場所）。完了の保存自体はこの記録の失敗で失敗にせず、欠けた分
// は reconcileCompletionLedger（自動補記）が回収する（前提6の
// 回復処理が正の経路）。共通完了API（第1・第3ゲーム）が整った
// ら、記録は完了操作と同一バッチの原子的記録へ寄せる。

import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema";

export type LedgerDb = LibSQLDatabase<typeof schema>;
export type LedgerDbLike = LedgerDb;

// Asia/Tokyo の現在時刻を naive local datetime 形式
// 「YYYY-MM-DDTHH:mm:ss」で返す（actions.ts の tokyoNowNaive と
// 同じ規則。ここへは actions.ts を import せずに済むよう複製）。
export function tokyoNowNaive(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}`;
}

// サブタスク完了の冪等キー。end_at が完了イベントの同一性を担う
// （再完了では end_at が変わるため新しいキーになる＝前提B）。
// end_at が無い完了（done フラグだけの完了）は固定のフォール
// バックキーにする（sub 2202 のレビュー修正）：記録時刻で代用
// すると、照合（reconcile）のたびにキーが変わって key_mismatch
// になり、二度と covered にならないため。
export function completionKeyForSubtask(
  subtaskId: number,
  endAt: string | null,
): string {
  return endAt
    ? `subtask:${subtaskId}:${endAt}`
    : `subtask:${subtaskId}:no_end_at`;
}

export function parseCompletionIds(json: string): number[] {
  try {
    const v = JSON.parse(json) as unknown;
    if (!Array.isArray(v)) return [];
    return v.filter((n): n is number => typeof n === "number");
  } catch {
    return [];
  }
}

// 取り消された完了行の id 集合（取り消し行の
// target_completion_record_id を集めたもの）。
export function cancelledTargetIds(
  rows: Array<typeof schema.completionRecords.$inferSelect>,
): Set<number> {
  const set = new Set<number>();
  for (const r of rows) {
    if (r.recordKind === "cancellation" && r.targetCompletionRecordId != null) {
      set.add(r.targetCompletionRecordId);
    }
  }
  return set;
}

// 完了したサブタスク1件を台帳へ記録する。既に同じ完了イベント
// （同じ completion_key）の行があれば何もしない（冪等：合格試験
// ケース4）。origin='補記' の行は暫定レコードとして report_status
// ='unassigned'（担当未確定）で始まり、それ以外は 'unlinked'
// （未紐付け）で始まる（前提8）。
export async function recordCompletionForSubtask(
  db: LedgerDbLike,
  subtaskId: number,
  opts: {
    origin: schema.CompletionOrigin;
    actor?: string | null;
    now: Date;
  },
): Promise<{ recorded: boolean; recordId: number | null }> {
  const [sub] = await db
    .select()
    .from(schema.subtasks)
    .where(eq(schema.subtasks.id, subtaskId))
    .limit(1);
  if (!sub || sub.done !== 1) return { recorded: false, recordId: null };
  const nowNaive = tokyoNowNaive(opts.now);
  const key = completionKeyForSubtask(sub.id, sub.endAt);
  const inserted = await db
    .insert(schema.completionRecords)
    .values({
      completionKey: key,
      recordKind: "completion",
      subjectKind: "subtask",
      subtaskId: sub.id,
      itemId: sub.itemId,
      titleSnapshot: sub.title,
      people: sub.people,
      route: sub.route,
      completedAt: sub.endAt ?? nowNaive,
      origin: opts.origin,
      firstPass: sub.firstPass,
      failureOutcome: sub.failureOutcome,
      reportStatus: opts.origin === "補記" ? "unassigned" : "unlinked",
      actor: opts.actor ?? null,
    })
    .onConflictDoNothing({ target: schema.completionRecords.completionKey })
    .returning({ id: schema.completionRecords.id });
  if (inserted.length > 0) {
    return { recorded: true, recordId: inserted[0]!.id };
  }
  const [existing] = await db
    .select({ id: schema.completionRecords.id })
    .from(schema.completionRecords)
    .where(eq(schema.completionRecords.completionKey, key))
    .limit(1);
  return { recorded: false, recordId: existing?.id ?? null };
}

// 見張りの回復処理の核（前提6「台帳にない→自動補記」）：完了済み
// サブタスクのうち、台帳に完了行が1件も無いものを origin='補記'
// で補う。既に行があるサブタスクは、キーが現在の end_at と一致
// すれば covered、一致しなければ key_mismatch として数えるだけ
// で新しい行は作らない（end_at の日付修正と、フックを逃した再
// 完了は、この情報だけでは区別できないため。時刻一致で報告済み
// にしないのと同じ慎重さ＝前提15）。取り消し済みの完了は「記録
// はある」ものとして扱い、補記で復活させない。
export async function reconcileCompletionLedger(
  db: LedgerDbLike,
  opts: { now: Date; actor?: string | null },
): Promise<{
  backfilled: number;
  backfilledSubtaskIds: number[];
  covered: number;
  keyMismatchSubtaskIds: number[];
  totalDoneSubtasks: number;
}> {
  const doneSubs = await db
    .select({
      id: schema.subtasks.id,
      endAt: schema.subtasks.endAt,
    })
    .from(schema.subtasks)
    .where(eq(schema.subtasks.done, 1));
  const records = await db
    .select({
      completionKey: schema.completionRecords.completionKey,
      subtaskId: schema.completionRecords.subtaskId,
    })
    .from(schema.completionRecords)
    .where(eq(schema.completionRecords.recordKind, "completion"));
  const keys = new Set(records.map((r) => r.completionKey));
  const subtasksWithRecords = new Set(
    records.map((r) => r.subtaskId).filter((v): v is number => v != null),
  );
  let covered = 0;
  const keyMismatchSubtaskIds: number[] = [];
  const backfilledSubtaskIds: number[] = [];
  for (const sub of doneSubs) {
    const key = completionKeyForSubtask(sub.id, sub.endAt);
    if (keys.has(key)) {
      covered++;
      continue;
    }
    if (subtasksWithRecords.has(sub.id)) {
      keyMismatchSubtaskIds.push(sub.id);
      continue;
    }
    const res = await recordCompletionForSubtask(db, sub.id, {
      origin: "補記",
      actor: opts.actor ?? null,
      now: opts.now,
    });
    if (res.recorded) backfilledSubtaskIds.push(sub.id);
  }
  return {
    backfilled: backfilledSubtaskIds.length,
    backfilledSubtaskIds: backfilledSubtaskIds.slice(0, 100),
    covered,
    keyMismatchSubtaskIds: keyMismatchSubtaskIds.slice(0, 100),
    totalDoneSubtasks: doneSubs.length,
  };
}

// items.report 派生キャッシュの唯一の更新経路（前提3・14、合意
// E）：その案件の最新の formal／template 報告をキャッシュへ写
// す。更新は報告IDが前進するときだけ（逆方向更新の禁止）。失敗
// は例外を外へ出さず、report_cache_failures へ記録して
// status='failed' を返す（登録や掲載を止めない）。
export async function refreshItemReportCache(
  db: LedgerDbLike,
  itemId: number,
  now: Date,
): Promise<{ status: "updated" | "current" | "skipped" | "failed" }> {
  const [latest] = await db
    .select()
    .from(schema.completionReports)
    .where(
      and(
        eq(schema.completionReports.itemId, itemId),
        inArray(schema.completionReports.kind, ["formal", "template"]),
      ),
    )
    .orderBy(desc(schema.completionReports.id))
    .limit(1);
  if (!latest) return { status: "skipped" };
  const fail = async (error: string) => {
    try {
      await db.insert(schema.reportCacheFailures).values({
        itemId,
        reportId: latest.id,
        error,
      });
    } catch {
      // 失敗の記録自体の失敗は、これ以上伝播させない。
    }
    return { status: "failed" as const };
  };
  const [item] = await db
    .select({ id: schema.items.id })
    .from(schema.items)
    .where(eq(schema.items.id, itemId))
    .limit(1);
  if (!item) return fail("キャッシュ対象の案件が存在しません");
  const [cacheState] = await db
    .select()
    .from(schema.reportCacheState)
    .where(eq(schema.reportCacheState.itemId, itemId))
    .limit(1);
  if ((cacheState?.sourceReportId ?? 0) >= latest.id) {
    return { status: "current" };
  }
  try {
    await db.batch([
      db
        .update(schema.items)
        .set({
          report: latest.body,
          reportUpdatedAt: latest.createdAt,
          updatedAt: now,
        })
        .where(eq(schema.items.id, itemId)),
      db
        .insert(schema.reportCacheState)
        .values({ itemId, sourceReportId: latest.id, updatedAt: now })
        .onConflictDoUpdate({
          target: schema.reportCacheState.itemId,
          set: { sourceReportId: latest.id, updatedAt: now },
        }),
    ] as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
  } catch (e) {
    return fail(e instanceof Error ? e.message : String(e));
  }
  return { status: "updated" };
}

const POLICY_BY_REPORT_KIND: Record<schema.ReportCloseKind, schema.ReportPolicy> = {
  formal: "individual",
  template: "template",
  none: "none",
};

// 共通報告APIの核（前提1・4）：報告を登録し、completion_ids の
// 明示集合で完了実績へ紐付ける。
// - report_key の再送は既存の報告をそのまま返す（重複防止）
// - 報告が指すIDの実在を必ず検証する（存在しないIDはエラー）
// - 取り消し済みの実績・既に閉じた実績は覆えない
// - kind='none' は理由が無ければ登録できない（ケース9の登録側）
// - 登録の確定後、派生キャッシュの更新を試みる。キャッシュの
//   失敗は登録を失敗にしない（合意E、ケース11）
export async function registerCompletionReport(
  db: LedgerDb,
  args: {
    reportKey: string;
    completionRecordIds: number[];
    kind: schema.ReportCloseKind;
    body?: string | null;
    reason?: string | null;
    author: string;
    milestoneKey?: string | null;
    now: Date;
  },
): Promise<{
  reportId: number;
  coveredCount: number;
  cacheStatus: "updated" | "current" | "skipped" | "failed" | "replayed";
  replayed: boolean;
}> {
  const ids = [...new Set(args.completionRecordIds)];
  if (ids.length === 0) {
    throw new Error("registerCompletionReport: completion_record_ids が空です");
  }
  if (args.kind === "none" && !(args.reason ?? "").trim()) {
    throw new Error(
      "registerCompletionReport: 報告不要（kind=none）には理由が必要です",
    );
  }
  if (args.kind !== "none" && !(args.body ?? "").trim()) {
    throw new Error(
      "registerCompletionReport: formal／template の報告には本文が必要です",
    );
  }
  const [existingReport] = await db
    .select()
    .from(schema.completionReports)
    .where(eq(schema.completionReports.reportKey, args.reportKey))
    .limit(1);
  if (existingReport) {
    return {
      reportId: existingReport.id,
      coveredCount: parseCompletionIds(existingReport.completionIds).length,
      cacheStatus: "replayed",
      replayed: true,
    };
  }
  const records = await db
    .select()
    .from(schema.completionRecords)
    .where(inArray(schema.completionRecords.id, ids));
  const byId = new Map(records.map((r) => [r.id, r]));
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) {
    throw new Error(
      `registerCompletionReport: 存在しない完了実績IDがあります: ${missing.join(", ")}`,
    );
  }
  // 取り消し済み判定に要るのは、対象IDを指す取り消し行だけ
  // （sub 2202 のレビュー修正：全行スキャンをやめ WHERE で絞る）。
  const cancellationRows = await db
    .select()
    .from(schema.completionRecords)
    .where(
      and(
        eq(schema.completionRecords.recordKind, "cancellation"),
        inArray(schema.completionRecords.targetCompletionRecordId, ids),
      ),
    );
  const cancelled = cancelledTargetIds(cancellationRows);
  const problems: string[] = [];
  let itemId: number | null = null;
  for (const id of ids) {
    const r = byId.get(id)!;
    if (r.recordKind !== "completion") {
      problems.push(`id=${id} は完了行ではありません`);
      continue;
    }
    if (cancelled.has(id)) problems.push(`id=${id} は取り消し済みです`);
    if (r.reportStatus === "reported" || r.reportStatus === "none_declared") {
      problems.push(`id=${id} は既に報告で閉じられています`);
    }
    if (itemId == null) itemId = r.itemId;
    else if (itemId !== r.itemId) {
      problems.push(`id=${id} は別の案件の完了実績です`);
    }
  }
  if (problems.length > 0) {
    throw new Error(`registerCompletionReport: ${problems.join(" / ")}`);
  }
  // 原子化は db.batch で行う（このコードベースの流儀：応答の記録
  // と状態変更は同じ DB バッチで確定させる）。db.transaction は
  // libsql の :memory: 環境で接続が替わり DB が見えなくなるため
  // 使わない（テストで実測）。
  const batchItems: BatchItem<"sqlite">[] = [
    db
      .insert(schema.completionReports)
      .values({
        reportKey: args.reportKey,
        itemId: itemId!,
        completionIds: JSON.stringify(ids),
        kind: args.kind,
        body: args.kind === "none" ? (args.body ?? null) : args.body!,
        reason: args.reason ?? null,
        author: args.author,
        milestoneKey: args.milestoneKey ?? null,
      })
      .returning({ id: schema.completionReports.id }),
    ...ids.map((id) => {
      const r = byId.get(id)!;
      return db
        .update(schema.completionRecords)
        .set({
          reportStatus: args.kind === "none" ? "none_declared" : "reported",
          closeKind: args.kind,
          reportPolicy: r.reportPolicy ?? POLICY_BY_REPORT_KIND[args.kind],
          milestoneKey: r.milestoneKey ?? args.milestoneKey ?? null,
          updatedAt: args.now,
        })
        .where(eq(schema.completionRecords.id, id));
    }),
  ];
  const batchResult = await db.batch(
    batchItems as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
  );
  const reportRows = batchResult[0] as unknown as Array<{ id: number }>;
  const reportId = reportRows[0]!.id;
  const cache =
    args.kind === "none"
      ? ({ status: "skipped" } as const)
      : await refreshItemReportCache(db, itemId!, args.now);
  return {
    reportId,
    coveredCount: ids.length,
    cacheStatus: cache.status,
    replayed: false,
  };
}

// 完了実績の取り消し（前提B）：元の完了行は消さず、取り消し行を
// 追記する。理由は必須。既に取り消し済みの実績は二重に取り消せ
// ない。取り消された実績は照合の分母から外れる（集計側で除外）。
export async function cancelCompletion(
  db: LedgerDb,
  args: {
    completionRecordId: number;
    reason: string;
    actor: string;
    now: Date;
  },
): Promise<{ cancellationRecordId: number }> {
  if (!args.reason.trim()) {
    throw new Error("cancelCompletion: 取り消しには理由が必要です");
  }
  const [target] = await db
    .select()
    .from(schema.completionRecords)
    .where(eq(schema.completionRecords.id, args.completionRecordId))
    .limit(1);
  if (!target) {
    throw new Error("cancelCompletion: 対象の完了実績が存在しません");
  }
  if (target.recordKind !== "completion") {
    throw new Error("cancelCompletion: 対象は完了行ではありません");
  }
  const [existing] = await db
    .select({ id: schema.completionRecords.id })
    .from(schema.completionRecords)
    .where(
      and(
        eq(schema.completionRecords.recordKind, "cancellation"),
        eq(schema.completionRecords.targetCompletionRecordId, target.id),
      ),
    )
    .limit(1);
  if (existing) {
    throw new Error("cancelCompletion: この完了実績は既に取り消し済みです");
  }
  const [row] = await db
    .insert(schema.completionRecords)
    .values({
      completionKey: `cancellation:${target.id}`,
      recordKind: "cancellation",
      subjectKind: target.subjectKind,
      subtaskId: target.subtaskId,
      itemId: target.itemId,
      titleSnapshot: target.titleSnapshot,
      completedAt: target.completedAt,
      origin: "通常",
      reportStatus: null,
      targetCompletionRecordId: target.id,
      cancelReason: args.reason,
      actor: args.actor,
    })
    .returning({ id: schema.completionRecords.id });
  return { cancellationRecordId: row!.id };
}

// 照合の読み取り（前提1・8、合意Dの元データ）：案件ごとに、
// 取り消しを除いた完了実績を4状態で数え、未要約件数（未紐付け
// ＋担当未確定）を出す。あわせて報告の一覧（取り消された実績を
// 含む報告には invalidated の印）を返す。取得失敗を0件と混同し
// ないため、この関数は失敗時に例外をそのまま投げる（呼び出し
// 側が「取得失敗」を明示する）。
export async function getCompletionLedger(
  db: LedgerDbLike,
  opts: { itemId?: number | null },
): Promise<{
  items: Array<{
    item_id: number;
    total: number;
    unlinked: number;
    unassigned: number;
    reported: number;
    none_declared: number;
    unreported: number;
    cancelled: number;
  }>;
  totals: {
    total: number;
    unlinked: number;
    unassigned: number;
    reported: number;
    none_declared: number;
    unreported: number;
    cancelled: number;
  };
  reports: Array<{
    report_id: number;
    item_id: number;
    kind: string;
    completion_ids: number[];
    author: string;
    invalidated: boolean;
    created_at: Date;
  }>;
}> {
  // item_id 指定時は SQL の WHERE で先に絞る（sub 2202 のレ
  // ビュー修正：全件読んでから JS で落とすと、報告側の LIMIT
  // と噛み合って特定案件の行を取りこぼす）。
  const rows = await db
    .select()
    .from(schema.completionRecords)
    .where(
      opts.itemId != null
        ? eq(schema.completionRecords.itemId, opts.itemId)
        : undefined,
    )
    .orderBy(asc(schema.completionRecords.id));
  const cancelled = cancelledTargetIds(rows);
  type Agg = {
    item_id: number;
    total: number;
    unlinked: number;
    unassigned: number;
    reported: number;
    none_declared: number;
    unreported: number;
    cancelled: number;
  };
  const byItem = new Map<number, Agg>();
  const empty = (item_id: number): Agg => ({
    item_id,
    total: 0,
    unlinked: 0,
    unassigned: 0,
    reported: 0,
    none_declared: 0,
    unreported: 0,
    cancelled: 0,
  });
  for (const r of rows) {
    const agg = byItem.get(r.itemId) ?? empty(r.itemId);
    byItem.set(r.itemId, agg);
    if (r.recordKind === "cancellation") continue;
    if (cancelled.has(r.id)) {
      agg.cancelled++;
      continue;
    }
    agg.total++;
    if (r.reportStatus === "unlinked") agg.unlinked++;
    else if (r.reportStatus === "unassigned") agg.unassigned++;
    else if (r.reportStatus === "reported") agg.reported++;
    else if (r.reportStatus === "none_declared") agg.none_declared++;
  }
  const items = [...byItem.values()]
    .map((a) => ({ ...a, unreported: a.unlinked + a.unassigned }))
    .sort((x, y) => x.item_id - y.item_id);
  const totals = items.reduce(
    (t, a) => ({
      total: t.total + a.total,
      unlinked: t.unlinked + a.unlinked,
      unassigned: t.unassigned + a.unassigned,
      reported: t.reported + a.reported,
      none_declared: t.none_declared + a.none_declared,
      unreported: t.unreported + a.unreported,
      cancelled: t.cancelled + a.cancelled,
    }),
    {
      total: 0,
      unlinked: 0,
      unassigned: 0,
      reported: 0,
      none_declared: 0,
      unreported: 0,
      cancelled: 0,
    },
  );
  // item_id 指定時は LIMIT 200 より先に WHERE を掛ける（sub
  // 2202 のレビュー修正：全体の最新200件で切ってから絞ると、
  // 対象案件の報告が200件超の他案件の報告に埋もれて消える）。
  const reportRows = await db
    .select()
    .from(schema.completionReports)
    .where(
      opts.itemId != null
        ? eq(schema.completionReports.itemId, opts.itemId)
        : undefined,
    )
    .orderBy(desc(schema.completionReports.id))
    .limit(200);
  const reports = reportRows
    .map((r) => {
      const cids = parseCompletionIds(r.completionIds);
      return {
        report_id: r.id,
        item_id: r.itemId,
        kind: r.kind,
        completion_ids: cids,
        author: r.author,
        invalidated: cids.some((id) => cancelled.has(id)),
        created_at: r.createdAt,
      };
    });
  return { items, totals, reports };
}
