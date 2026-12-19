// 修正後の再確認を対応待ちへ自動で反映する改修（item 139
// subtask 1046、2026-11-23、Codexの設計
// codex_consult_item139_sub1046_20261123.md）。
//
// 1047 の予定（waiting_recheck_plans）に「対象環境・確認先・
// 期待する版」をひもづけ（setWaitingRecheckExpectation）、反映
// 完了の記録からの即時起動（processWaitingRecheckPlan）と
// 定期照合（reconcileWaitingRecheckPlans）が、同じ共通照合
// 処理で「予定した版が今開けるか」を確かめてから 1047 の登録
// 処理を呼ぶ。このファイルはCodex指定の受け入れ確認を固定する：
// - 通常の反映直後に掲載されること
// - 完了記録を省いても定期照合で掲載されること
// - 即時と定期が重なっても依頼が1件であること
// - 上書きされた旧版では掲載されないこと
// あわせて、未反映・対象版未記録・一時エラーの保留理由と、
// 後続版への引き継ぎ（判断を記録して期待版を差し替える）を
// 固定する。
//
// 完成品レビューの指摘修正（subtask 1154、2026-11-23）で
// 追加した固定：
// - 高1：反映サブタスクの完了（updateSubtask の完了遷移）そ
//   のものから照合が起動し、明示起動なしで掲載されること。
//   ひもづいていないサブタスクの完了では起動しないこと
// - 高2：self ではサーバー版に加えて配信中のクライアント版
//   も照合すること（画面が旧版のままでは掲載されない）。外
//   部環境の観測は、版・確認先・観測時刻をひもづけた形での
//   み受け付け、古い観測・確認先の違う観測では掲載されない
//   こと（鮮度の上限は10分）
// - 中1：ひもづけのリビジョンが照合の後に進んでいたら、古
//   いリビジョンの照合では登録できないこと
//
// 再レビューの指摘修正（subtask 1158、2026-11-23）で追加
// した固定：
// - 高2：観測が必要な予定（外部環境・self の期待クライアン
//   ト版）では確認先が必須で、未記録なら保存は成功しても照
//   合は「確認先未記録」で保留すること（登録直前の再観測の
//   固定は、下記の subtask 1164 でサーバー側取得の固定へ置
//   き換えた）
// - 中1：ひもづけ更新自体にも読み取りリビジョンの一致条件
//   を付け、並行更新で後発が競合として失敗し、異なる内容
//   に同じリビジョンが付かないこと。登録が先行した場合の
//   更新も成功扱いにしないこと
//
// 再々レビューの指摘修正（subtask 1164、2026-11-23）で追加
// した固定：
// - 高：掲載の決定打は、呼び出し側の観測ではなく、登録直
//   前にサーバー自身が取得した現在の配信版であること。取
//   得方法（リゾルバ）がサーバーに登録されていない軸では、
//   観測が一致していても「現行版をサーバー側で取得できな
//   い」で保留し、掲載しないこと。以前の一致観測を再利用
//   して渡しても、サーバーが取得した現在の配信が別版なら
//   掲載されないこと（初回観測と登録直前の取得が食い違う
//   ケースを含む）。サーバーが取得した版が期待版と一致し
//   て初めて掲載されること
//
// 再々々レビューの指摘修正（subtask 1167、2026-11-23）で
// 追加した固定：
// - 高：リゾルバの登録口だけでなく、稼働時に実際の配信版を
//   読む組み込みリゾルバがサーバーの起動経路（モジュール読
//   み込み時の install）に接続されていること。スタブを一切
//   登録せず、起動経路の登録だけを通して、(a) 外部環境で対
//   象版が配信中なら掲載されること (b) 旧版の観測を渡して
//   も配信が後続版なら保留（superseded）されること (c) self
//   のクライアント版の軸でも、配信資産の版識別子ファイルが
//   示す現在の配信で掲載／保留が機能すること
//
// 再レビュー（修正4分）の指摘修正（subtask 1169、
// 2026-11-23）で追加した固定：
// - 高1：既定リゾルバの取得先はサーバー構成で許可した配信
//   元（origin の許可リスト）に限ること。許可されていない
//   宛先へはリクエスト自体が出ず保留になること。リダイレ
//   クトは転送先ごとに許可をかけ直し、許可外への転送では
//   掲載されないこと（許可内への転送はたどれること）
// - 高2：版識別子ファイルへのフォールバックは、確認先の文
//   書が正常に取得できた場合に限ること。確認先が 404・403
//   のときは、隣に期待版の版ファイルが残っていても掲載さ
//   れないこと
// - 中1：self のクライアント版リゾルバは確認先に対応する
//   こと。確認先が URL ならその配信先から版を取り（ローカ
//   ル資産が新版でも確認先が旧版なら掲載されない）、ラベ
//   ルならこのスペース自身を指すと対応づけられる場合に限
//   りローカル資産を根拠にすること
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { eq } from "drizzle-orm";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import * as schema from "./schema";
import {
  Actions,
  CLIENT_BUILD_ID,
  installRecheckLiveVersionResolvers,
  registerRecheckLiveVersionResolver,
  registerRecheckSelfClientVersionResolver,
  setRecheckLiveVersionAllowedOrigins,
  setRecheckSelfClientDestinationLabels,
} from "./actions";
import type { Ctx } from "@hatch/space-sdk";
import { privilegedHandlers } from "./privileged";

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
    invocationId: "waiting-recheck-auto-test",
    // 組み込みリゾルバの実経路（space.json の識別と client/dist
    // の版識別子ファイル）は特権ハンドラ経由で読むため、テスト
    // でもスペースのルートを指し、読み取り契約だけは実ハンドラ
    // へ配送する。書き込み等の他の特権は従来どおり不可。
    spaceDir: join(import.meta.dir, "../.."),
    blobs: undefined,
    invalidateQueries: () => {},
    agent: { spawnTask: async () => {} },
    executePrivileged: async (
      contract: unknown,
      args: { space_dir: string },
    ) => {
      // 契約は名前で照合する（アクション側の契約オブジェクトは
      // 生成モジュール由来で、ハンドラ側とは別インスタンス）。
      const name = (contract as { name?: unknown } | null)?.name;
      const entry = privilegedHandlers.entries.find(
        (e) => e.contract.name === name,
      );
      if (
        entry != null &&
        (name === "readRecheckSpaceIdentity" ||
          name === "readRecheckClientBuildId")
      ) {
        return entry.handler(args as never);
      }
      throw new Error("privileged unavailable in tests");
    },
  } as unknown as Ctx;
  return { ctx, rawDb };
}

async function requestRow(db: Db, requestId: string) {
  const [row] = await db
    .select({
      state: schema.waitingRequests.state,
      publishedAt: schema.waitingRequests.publishedAt,
      targetVersion: schema.waitingRequests.targetVersion,
      targetLabel: schema.waitingRequests.targetLabel,
      instruction: schema.waitingRequests.instruction,
      targetSubtaskId: schema.waitingRequests.targetSubtaskId,
      sourceOperationId: schema.waitingRequests.sourceOperationId,
    })
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.requestId, requestId));
  return row!;
}

async function requestsOfItem(db: Db, itemId: number) {
  return db
    .select({
      requestId: schema.waitingRequests.requestId,
      state: schema.waitingRequests.state,
      targetVersion: schema.waitingRequests.targetVersion,
    })
    .from(schema.waitingRequests)
    .where(eq(schema.waitingRequests.itemId, itemId));
}

// waitingRecheck.test.ts と同じシナリオ：確認依頼 v1（掲載済み）
// へ本人が「やり直し」を返した状態を用意する。
async function makeRedoScenario(ctx: Ctx, operationId = "op-redo-1") {
  const { id } = await Actions.createItem.handler(ctx, {
    category: "テスト",
    title: "再確認の自動掲載のテスト",
    status: null,
  });
  // 実作業を先に作る（item 139 subtask 1244：確認サブタスクだけ
  // の状態で作ると、その時点で案件が対応待ちへ移ってしまい、後
  // の単独依頼が作れなくなる。単独依頼は「実作業が残っている」
  // ことが前提のため、この順番が正しい作り方）。
  await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "残っている実作業",
  });
  const confirm = await Actions.createSubtask.handler(ctx, {
    item_id: id,
    title: "実画面で確認する",
    people: "オーナー",
    waiting_role: "confirmation",
  });
  const created = await Actions.createWaitingRequest.handler(ctx, {
    item_id: id,
    instruction: "v1 を確認してください",
    target_label: "進捗ボード",
    target_version: "v1",
    target_subtask_id: confirm.id,
    publish: true,
  });
  const redo = await Actions.requestWaitingRedo.handler(ctx, {
    item_id: id,
    comment: "吹き出しがはみ出しています",
    request_id: created.request_id,
    target_version: "v1",
    operation_id: operationId,
  });
  expect(redo.ok).toBe(true);
  return { itemId: id, confirmId: confirm.id, requestId: created.request_id, operationId };
}

type Scenario = Awaited<ReturnType<typeof makeRedoScenario>>;

async function makePlan(ctx: Ctx, s: Scenario) {
  const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
    item_id: s.itemId,
    source_request_id: s.requestId,
    source_operation_id: s.operationId,
    target_subtask_id: s.confirmId,
  });
  expect(plan.ok).toBe(true);
  return plan.plan_id;
}

// 観測（版・確認先・観測時刻の3点セット、subtask 1154）：
// 鮮度（10分以内）と確認先の一致が照合の前提になるため、テ
// ストでも常にこの形で渡す。observed_at は呼び出し時点の現
// 在時刻がデフォルトで、古い観測のテストだけ過去へずらす。
function obs(
  version: string,
  destination = "配布物",
  observedAt: Date = new Date(),
): { version: string; destination: string; observed_at: string } {
  return {
    version,
    destination,
    observed_at: observedAt.toISOString(),
  };
}

async function listedPlan(ctx: Ctx, itemId: number) {
  const listed = await Actions.listWaitingRecheckPlans.handler(ctx, {
    item_id: itemId,
  });
  expect(listed.plans).toHaveLength(1);
  return listed.plans[0]!;
}

// サーバー側の現行版取得（subtask 1164）の差し替え：その環
// 境・軸で「今実際に配信されている版」をテストから差し替
// える。呼び出し側の観測とは独立に、登録直前のゲートはこ
// の値で判定する。リゾルバはモジュール状態なので、テスト
// 間で漏らさないよう各テストの後に必ず解除する。
function stubLiveVersion(environment: string, version: string | null) {
  registerRecheckLiveVersionResolver(environment, async () => version);
}
function stubLiveClientVersion(version: string | null) {
  registerRecheckSelfClientVersionResolver(async () => version);
}
afterEach(() => {
  registerRecheckLiveVersionResolver("ext-deliverable", null);
  registerRecheckSelfClientVersionResolver(null);
});

describe("再確認の自動掲載（subtask 1046）", () => {
  test("即時経路：反映直後に、照合を経て掲載される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);

    const bound = await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      target_label: "進捗ボード",
      instruction: "修正版を確認してください",
      note: "リリース候補の決定に伴うひもづけ",
    });
    expect(bound.plan.expected_target_version).toBe(CLIENT_BUILD_ID);
    // self の基準版は自プロセスの版が自動で入る。
    expect(bound.plan.baseline_version).toBe(CLIENT_BUILD_ID);
    expect(bound.plan.hold_reason).toBeNull();

    const processed = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
    });
    expect(processed.outcome).toBe("registered");
    expect(processed.request_id).not.toBeNull();
    expect(processed.checked_version).toBe(CLIENT_BUILD_ID);

    const row = await requestRow(rawDb, processed.request_id!);
    expect(row.state).toBe("open");
    expect(row.publishedAt).not.toBeNull();
    expect(row.targetVersion).toBe(CLIENT_BUILD_ID);
    expect(row.targetLabel).toBe("進捗ボード");
    expect(row.instruction).toBe("修正版を確認してください");
    expect(row.sourceOperationId).toBe(s.operationId);
    expect(row.targetSubtaskId).toBe(s.confirmId);

    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    expect(p.registered_request_id).toBe(processed.request_id);
    expect(p.hold_reason).toBeNull();
    expect(p.last_checked_version).toBe(CLIENT_BUILD_ID);
    expect(p.last_checked_at).not.toBeNull();
  });

  test("定期経路：完了記録を省いても定期照合で掲載される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      target_label: "進捗ボード",
      instruction: "修正版を確認してください",
    });

    // processWaitingRecheckPlan は呼ばない（完了記録の漏れ）。
    const reconciled = await Actions.reconcileWaitingRecheckPlans.handler(
      ctx,
      {},
    );
    expect(reconciled.checked_count).toBe(1);
    expect(reconciled.registered_count).toBe(1);
    expect(reconciled.results[0]!.outcome).toBe("registered");

    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    const requests = await requestsOfItem(rawDb, s.itemId);
    const issued = requests.filter((r) => r.targetVersion === CLIENT_BUILD_ID);
    expect(issued).toHaveLength(1);
    expect(issued[0]!.state).toBe("open");
  });

  test("即時と定期が重なっても依頼は1件だけ", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      instruction: "修正版を確認してください",
    });

    // 即時を2回並行に走らせ、その後で定期照合も走らせる。
    const [a, b] = await Promise.all([
      Actions.processWaitingRecheckPlan.handler(ctx, {
        item_id: s.itemId,
        plan_id: planId,
      }),
      Actions.processWaitingRecheckPlan.handler(ctx, {
        item_id: s.itemId,
        plan_id: planId,
      }),
    ]);
    expect(a.request_id).not.toBeNull();
    expect(b.request_id).toBe(a.request_id);
    const outcomes = [a.outcome, b.outcome].sort();
    expect(outcomes).toEqual(["already_registered", "registered"]);

    const again = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
    });
    expect(again.outcome).toBe("already_registered");
    expect(again.request_id).toBe(a.request_id);

    const reconciled = await Actions.reconcileWaitingRecheckPlans.handler(
      ctx,
      {},
    );
    expect(reconciled.checked_count).toBe(0);

    const requests = await requestsOfItem(rawDb, s.itemId);
    const issued = requests.filter((r) => r.targetVersion === CLIENT_BUILD_ID);
    expect(issued).toHaveLength(1);
    expect(issued[0]!.requestId).toBe(a.request_id!);
  });

  test("上書きされた旧版では掲載されない（対象版が差し替わった）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      observed_current_version: "v1",
    });

    // 期待した v2 ではなく v3 が先に配信された（v2 はもう開けない）。
    const processed = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v3", "配布物"),
    });
    expect(processed.outcome).toBe("held");
    expect(processed.hold_reason).toBe("superseded");
    expect(processed.request_id).toBeNull();

    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1); // 元の v1 だけ。新規は発行されない。

    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
    expect(p.hold_reason).toBe("superseded");
    expect(p.last_checked_version).toBe("v3");
    expect(p.last_checked_at).not.toBeNull();
  });

  test("未反映の間は掲載されず、保留理由が未反映になる", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      observed_current_version: "v1",
    });

    const processed = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v1"),
    });
    expect(processed.outcome).toBe("held");
    expect(processed.hold_reason).toBe("not_yet_live");

    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);
    const p = await listedPlan(ctx, s.itemId);
    expect(p.hold_reason).toBe("not_yet_live");
    expect(p.last_checked_version).toBe("v1");
  });

  test("対象版未記録の予定は自動掲載を保留する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);

    const processed = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
    });
    expect(processed.outcome).toBe("held");
    expect(processed.hold_reason).toBe("version_unrecorded");

    // 環境だけひもづけても、期待版が無ければ保留のまま。
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
    });
    const again = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
    });
    expect(again.outcome).toBe("held");
    expect(again.hold_reason).toBe("version_unrecorded");

    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);
    const p = await listedPlan(ctx, s.itemId);
    expect(p.hold_reason).toBe("version_unrecorded");
  });

  test("現行版を取得できない外部環境は一時エラーで保留する", async () => {
    const { ctx } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      observed_current_version: "v1",
    });

    // 観測を渡さない＝現行版を取得できない。
    const processed = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
    });
    expect(processed.outcome).toBe("held");
    expect(processed.hold_reason).toBe("check_error");
    const p = await listedPlan(ctx, s.itemId);
    expect(p.hold_reason).toBe("check_error");
    expect(p.last_checked_at).not.toBeNull();
  });

  test("後続版への引き継ぎ：判断を記録して期待版を差し替えると掲載される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      instruction: "修正版を確認してください",
      observed_current_version: "v1",
    });
    const held = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v3", "配布物"),
    });
    expect(held.hold_reason).toBe("superseded");

    // v3 に同じ修正が含まれることを確認できたので、判断を記録
    // して期待版を v3 へ差し替える。
    const rebound = await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      expected_target_version: "v3",
      observed_current_version: "v3",
      note: "後続版 v3 に同じ修正が含まれることをリリース記録で確認して引き継ぎ",
    });
    expect(rebound.plan.expected_target_version).toBe("v3");
    expect(rebound.plan.baseline_version).toBe("v3");
    expect(rebound.plan.expectation_note).not.toBeNull();
    expect(rebound.plan.expectation_note!).toContain("引き継ぎ");

    // 登録直前のサーバー側取得（subtask 1164）でも v3 が現
    // 在の配信版として取得できて初めて掲載される。
    stubLiveVersion("ext-deliverable", "v3");
    const processed = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v3", "配布物"),
    });
    expect(processed.outcome).toBe("registered");
    const row = await requestRow(rawDb, processed.request_id!);
    expect(row.targetVersion).toBe("v3");
    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    expect(p.registered_target_version).toBe("v3");
  });

  test("ひもづけの検証：別案件・登録済みの予定は変更しない", async () => {
    const { ctx } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);

    await expect(
      Actions.setWaitingRecheckExpectation.handler(ctx, {
        item_id: s.itemId + 999,
        plan_id: planId,
        target_environment: "self",
        expected_target_version: CLIENT_BUILD_ID,
      }),
    ).rejects.toThrow();
    await expect(
      Actions.setWaitingRecheckExpectation.handler(ctx, {
        item_id: s.itemId,
        plan_id: 999999,
        target_environment: "self",
        expected_target_version: CLIENT_BUILD_ID,
      }),
    ).rejects.toThrow();

    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
    });
    await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
    });
    // 登録済みの予定の期待版は書き換えられない。
    await expect(
      Actions.setWaitingRecheckExpectation.handler(ctx, {
        item_id: s.itemId,
        plan_id: planId,
        expected_target_version: "another-build",
      }),
    ).rejects.toThrow();
    const p = await listedPlan(ctx, s.itemId);
    expect(p.expected_target_version).toBe(CLIENT_BUILD_ID);
  });

  test("定期照合は環境ごとに版を1回解決し、複数予定をまとめて処理する", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s1 = await makeRedoScenario(ctx, "op-redo-a");
    const s2 = await makeRedoScenario(ctx, "op-redo-b");
    const plan1 = await makePlan(ctx, s1);
    const plan2 = await makePlan(ctx, s2);
    for (const [s, planId] of [
      [s1, plan1],
      [s2, plan2],
    ] as const) {
      await Actions.setWaitingRecheckExpectation.handler(ctx, {
        item_id: s.itemId,
        plan_id: planId,
        target_environment: "ext-deliverable",
        expected_target_version: "v2",
        target_label: "配布物",
        observed_current_version: "v1",
      });
    }

    // 登録直前のサーバー側取得（subtask 1164）でも v2 が現
    // 在の配信版として取得できる状態にしておく。
    stubLiveVersion("ext-deliverable", "v2");
    const reconciled = await Actions.reconcileWaitingRecheckPlans.handler(
      ctx,
      {
        observed_versions: { "ext-deliverable": obs("v2") },
      },
    );
    expect(reconciled.checked_count).toBe(2);
    expect(reconciled.registered_count).toBe(2);
    for (const s of [s1, s2]) {
      const requests = await requestsOfItem(rawDb, s.itemId);
      const issued = requests.filter((r) => r.targetVersion === "v2");
      expect(issued).toHaveLength(1);
      expect(issued[0]!.state).toBe("open");
    }
  });

  test("完了経路：反映サブタスクを完了すると、明示起動なしで掲載される", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    // 反映作業のサブタスクを用意し、予定へひもづける（高1）。
    const deploy = await Actions.createSubtask.handler(ctx, {
      item_id: s.itemId,
      title: "修正版を反映する",
    });
    const plan = await Actions.createWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      source_request_id: s.requestId,
      source_operation_id: s.operationId,
      target_subtask_id: s.confirmId,
      deploy_subtask_id: deploy.id,
    });
    expect(plan.ok).toBe(true);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: plan.plan_id,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      target_label: "進捗ボード",
      instruction: "修正版を確認してください",
    });

    // processWaitingRecheckPlan も reconcileWaitingRecheckPlans
    // も呼ばない。反映サブタスクの完了操作だけで掲載まで進む
    // ことが、起動経路が接続されている証拠になる。
    await Actions.updateSubtask.handler(ctx, {
      id: deploy.id,
      done: true,
      end_at: "2026-11-23T03:00:00",
    });

    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    expect(p.registered_request_id).not.toBeNull();
    expect(p.last_checked_version).toBe(CLIENT_BUILD_ID);
    const row = await requestRow(rawDb, p.registered_request_id!);
    expect(row.state).toBe("open");
    expect(row.publishedAt).not.toBeNull();
    expect(row.targetVersion).toBe(CLIENT_BUILD_ID);
    expect(row.instruction).toBe("修正版を確認してください");
  });

  test("完了経路：ひもづいていないサブタスクの完了では起動しない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      instruction: "修正版を確認してください",
    });

    // 反映作業としてひもづいていない別のサブタスクを完了して
    // も、照合は起動しない（予定は planned のまま）。
    const other = await Actions.createSubtask.handler(ctx, {
      item_id: s.itemId,
      title: "関係ない作業",
    });
    await Actions.updateSubtask.handler(ctx, {
      id: other.id,
      done: true,
      end_at: "2026-11-23T03:00:00",
    });
    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
    expect(p.last_checked_at).toBeNull();
    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);
  });

  test("クライアント版の照合：サーバー版が一致しても画面が旧版なら掲載されない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    const bound = await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      target_label: "進捗ボード",
      instruction: "修正版を確認してください",
      expected_client_version: "client-v2",
      observed_client_version: "client-v1",
    });
    expect(bound.plan.expected_client_version).toBe("client-v2");
    // ひもづけ時点の配信中クライアント版が基準として残る。
    expect(bound.plan.baseline_client_version).toBe("client-v1");

    // クライアント版の観測が無ければ、確認先で開けることを
    // 確かめられないため保留（一時エラー）。
    const noObs = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
    });
    expect(noObs.outcome).toBe("held");
    expect(noObs.hold_reason).toBe("check_error");

    // 画面がまだ旧クライアント版のまま：サーバー版は一致して
    // いても掲載されない（未反映）。
    const oldClient = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed_client: obs("client-v1", "進捗ボード"),
    });
    expect(oldClient.outcome).toBe("held");
    expect(oldClient.hold_reason).toBe("not_yet_live");
    let p = await listedPlan(ctx, s.itemId);
    expect(p.last_checked_client_version).toBe("client-v1");
    expect(p.state).toBe("planned");

    // 期待とも基準とも違うクライアント版が配信されている：
    // 対象版が差し替わったとして保留する。
    const otherClient = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        observed_client: obs("client-v3", "進捗ボード"),
      },
    );
    expect(otherClient.outcome).toBe("held");
    expect(otherClient.hold_reason).toBe("superseded");

    // 期待クライアント版が配信されて初めて掲載される（登
    // 録直前にサーバーが取得した配信中のクライアント版も
    // 同じ版の場合に限る、subtask 1164）。
    stubLiveClientVersion("client-v2");
    const live = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed_client: obs("client-v2", "進捗ボード"),
    });
    expect(live.outcome).toBe("registered");
    const row = await requestRow(rawDb, live.request_id!);
    expect(row.targetVersion).toBe(CLIENT_BUILD_ID);
    p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    expect(p.last_checked_client_version).toBe("client-v2");
  });

  test("古い観測・確認先の違う観測では掲載されない（鮮度と確認先の照合）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      instruction: "修正版を確認してください",
      observed_current_version: "v1",
    });

    // 版は一致していても、観測が11分前（鮮度の上限10分超）な
    // ら、今開けることの根拠にしない。
    const stale = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v2", "配布物", new Date(Date.now() - 11 * 60_000)),
    });
    expect(stale.outcome).toBe("held");
    expect(stale.hold_reason).toBe("stale_observation");

    // 確認先が予定と違う観測も根拠にしない（v2 を観測した後
    // に v3 へ切り替わっていても、別場所の古い観測で掲載さ
    // れてしまう経路を塞ぐ）。
    const wrongPlace = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        observed: obs("v2", "別の確認先"),
      },
    );
    expect(wrongPlace.outcome).toBe("held");
    expect(wrongPlace.hold_reason).toBe("stale_observation");

    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);

    // 新鮮で確認先の合う観測なら掲載される（登録直前にサー
    // バーが取得した現在の配信版も同じ版の場合に限る、
    // subtask 1164）。
    stubLiveVersion("ext-deliverable", "v2");
    const fresh = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v2", "配布物"),
    });
    expect(fresh.outcome).toBe("registered");
  });

  test("ひもづけのリビジョン：照合の後に期待版を変えると、古いリビジョンでは登録できない", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      instruction: "修正版を確認してください",
      observed_current_version: "v1",
    });
    const revisionV2 = (await listedPlan(ctx, s.itemId))
      .expectation_revision;

    // メモだけの変更ではリビジョンは進まない。
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      note: "メモだけの追記",
    });
    expect((await listedPlan(ctx, s.itemId)).expectation_revision).toBe(
      revisionV2,
    );

    // 照合が v2 を読んだ後に、期待版が v3 へ差し替わった状況
    // を再現する（リビジョンが進む）。
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      expected_target_version: "v3",
      observed_current_version: "v1",
      note: "v3 へ差し替え",
    });
    const revisionV3 = (await listedPlan(ctx, s.itemId))
      .expectation_revision;
    expect(revisionV3).toBe(revisionV2 + 1);

    // 古いリビジョン（v2 の照合）での登録は、ひもづけ変更と
    // して明示的に失敗し、何も書かない。
    await expect(
      Actions.registerWaitingRecheck.handler(ctx, {
        item_id: s.itemId,
        plan_id: planId,
        target_version: "v2",
        expected_plan_revision: revisionV2,
      }),
    ).rejects.toThrow("期待版のひもづけが照合の後に変更されました");
    let p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
    const requestsBefore = await requestsOfItem(rawDb, s.itemId);
    expect(
      requestsBefore.filter((r) => r.targetVersion === "v2"),
    ).toHaveLength(0);

    // 現在のリビジョン（v3 の照合）なら登録できる。
    const registered = await Actions.registerWaitingRecheck.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_version: "v3",
      expected_plan_revision: revisionV3,
    });
    expect(registered.ok).toBe(true);
    expect(registered.already_registered).toBe(false);
    p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    expect(p.registered_target_version).toBe("v3");
  });

  test("登録直前のサーバー側取得：取得方法が無ければ観測が一致しても掲載されない（高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      instruction: "修正版を確認してください",
      observed_current_version: "v1",
    });

    // その環境の現行版を取得する方法がサーバーに登録されて
    // いなければ、呼び出し側の観測が新鮮で期待版と一致して
    // いても、掲載の決定打が無いため保留する（観測だけでは
    // 掲載しない）。
    const noResolver = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        observed: obs("v2", "配布物"),
      },
    );
    expect(noResolver.outcome).toBe("held");
    expect(noResolver.hold_reason).toBe("live_version_unresolvable");
    let p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
    expect(p.hold_reason).toBe("live_version_unresolvable");
    let requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);

    // サーバーが取得した現在の配信版が基準版（v1）のままで
    // あれば、照合の観測が v2 を示していても未反映として保
    // 留し、サーバーが取得した版を照合版として記録する。
    stubLiveVersion("ext-deliverable", "v1");
    const notYet = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v2", "配布物"),
    });
    expect(notYet.outcome).toBe("held");
    expect(notYet.hold_reason).toBe("not_yet_live");
    p = await listedPlan(ctx, s.itemId);
    expect(p.last_checked_version).toBe("v1");
    requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);

    // サーバーが取得した現在の配信版が期待版と一致して初め
    // て掲載される。
    stubLiveVersion("ext-deliverable", "v2");
    const live = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v2", "配布物"),
    });
    expect(live.outcome).toBe("registered");
    p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
  });

  test("以前の一致観測を再利用しても、現在の配信が別版なら掲載されない（高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      instruction: "修正版を確認してください",
      observed_current_version: "v1",
    });

    // Codexの再現手順：10:00に確認先で v2 を観測し、10:01に
    // v3 へ切り替わった後、10:02に10:00の v2 観測をそのま
    // ま使い回して渡す。観測は鮮度（10分）の内側で確認先も
    // 一致するため、呼び出し側の観測だけを見る仕組みでは条
    // 件をすべて通ってしまう。登録直前にサーバーが取得する
    // 現在の配信版は v3 なので、旧版 v2 の依頼は掲載されな
    // い（対象版が差し替わったとして保留し、サーバーが取得
    // した v3 を照合版として記録する）。
    stubLiveVersion("ext-deliverable", "v3");
    const reusedAt = new Date(Date.now() - 2 * 60_000);
    const reused = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v2", "配布物", reusedAt),
    });
    expect(reused.outcome).toBe("held");
    expect(reused.hold_reason).toBe("superseded");
    expect(reused.checked_version).toBe("v3");
    let p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
    expect(p.hold_reason).toBe("superseded");
    expect(p.last_checked_version).toBe("v3");
    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);

    // 定期経路でも同じ：ジョブが同じ古い観測を持ってきても、
    // サーバーが取得した現在の配信が別版なら掲載されない。
    const reconciled = await Actions.reconcileWaitingRecheckPlans.handler(
      ctx,
      {
        observed_versions: {
          "ext-deliverable": obs("v2", "配布物", reusedAt),
        },
      },
    );
    expect(reconciled.checked_count).toBe(1);
    expect(reconciled.registered_count).toBe(0);
    expect(reconciled.results[0]!.hold_reason).toBe("superseded");
    p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
  });

  test("登録直前のサーバー側取得（クライアント版）：画面の版が照合の後に進んでいたら掲載されない（高）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      target_label: "進捗ボード",
      instruction: "修正版を確認してください",
      expected_client_version: "client-v2",
      observed_client_version: "client-v1",
    });
    const t0 = new Date(Date.now() - 2 * 60_000);

    // 配信中のクライアント版を取得する方法がサーバーに登録
    // されていなければ、観測が一致していても登録しない。
    const noResolver = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        observed_client: obs("client-v2", "進捗ボード", t0),
      },
    );
    expect(noResolver.outcome).toBe("held");
    expect(noResolver.hold_reason).toBe("live_version_unresolvable");

    // 照合では client-v2 が見えたが、その直後に client-v3 へ
    // 差し替わっていて、登録直前にサーバーが取得した現在の
    // 配信はそれを示す：旧い画面版の依頼は掲載されず、サー
    // バーが取得した client-v3 を照合版として記録する。
    stubLiveClientVersion("client-v3");
    const moved = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed_client: obs("client-v2", "進捗ボード", t0),
    });
    expect(moved.outcome).toBe("held");
    expect(moved.hold_reason).toBe("superseded");
    let p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
    expect(p.last_checked_client_version).toBe("client-v3");
    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);

    // サーバーが取得した現在の配信も client-v2 で初めて掲載
    // される。
    stubLiveClientVersion("client-v2");
    const live = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed_client: obs("client-v2", "進捗ボード", t0),
    });
    expect(live.outcome).toBe("registered");
    p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
  });

  test("確認先未記録：観測が必要な予定は保存できても照合では保留になる（高2）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);

    // 外部環境のひもづけを確認先なしで保存する：段階的なひ
    // もづけを妨げないため保存自体は成功するが、保留理由に
    // 「確認先未記録」が付き、照合では掲載に進まない。
    const bound = await Actions.setWaitingRecheckExpectation.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        target_environment: "ext-deliverable",
        expected_target_version: "v2",
        observed_current_version: "v1",
      },
    );
    expect(bound.plan.hold_reason).toBe("destination_unrecorded");
    const held = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v2", "配布物"),
    });
    expect(held.outcome).toBe("held");
    expect(held.hold_reason).toBe("destination_unrecorded");
    let requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);

    // 確認先をひもづけると保留が外れ、同じ照合で掲載される
    // （登録直前にサーバーが取得した現在の配信版も v2 の場
    // 合）。
    const rebound = await Actions.setWaitingRecheckExpectation.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        target_label: "配布物",
      },
    );
    expect(rebound.plan.hold_reason).toBeNull();
    stubLiveVersion("ext-deliverable", "v2");
    const live = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed: obs("v2", "配布物"),
    });
    expect(live.outcome).toBe("registered");

    // self で期待クライアント版がひもづく予定も、確認先が無
    // ければ同じく保留になる（サーバー版だけの self 予定は
    // 対象外で、従来のテスト群が固定している）。
    const s2 = await makeRedoScenario(ctx, "op-redo-nolabel");
    const plan2 = await makePlan(ctx, s2);
    const bound2 = await Actions.setWaitingRecheckExpectation.handler(
      ctx,
      {
        item_id: s2.itemId,
        plan_id: plan2,
        target_environment: "self",
        expected_target_version: CLIENT_BUILD_ID,
        expected_client_version: "client-v2",
        observed_client_version: "client-v1",
      },
    );
    expect(bound2.plan.hold_reason).toBe("destination_unrecorded");
    const held2 = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s2.itemId,
      plan_id: plan2,
      observed_client: obs("client-v2", "進捗ボード"),
    });
    expect(held2.outcome).toBe("held");
    expect(held2.hold_reason).toBe("destination_unrecorded");
    requests = await requestsOfItem(rawDb, s2.itemId);
    expect(requests).toHaveLength(1);
  });

  test("ひもづけ更新のリビジョン競合：並行更新の後発は失敗し、同じリビジョンに別の内容が付かない（中1）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      observed_current_version: "v1",
    });
    const revision = (await listedPlan(ctx, s.itemId))
      .expectation_revision;

    // 呼び出しAの UPDATE が実行される直前に、別の呼び出しB
    // が先にひもづけを書き換える状況を、db.update の実行を
    // 横取りして再現する。A は読み取ったリビジョンで条件が
    // 合わず0行になり、競合として失敗しなければならない
    // （黙って成功したり、B と同じリビジョンで v3 が付いた
    // りしない）。
    const ctxA = ctxWithInterceptedPlanUpdate(ctx, rawDb, async () => {
      await Actions.setWaitingRecheckExpectation.handler(ctx, {
        item_id: s.itemId,
        plan_id: planId,
        expected_target_version: "v4",
        observed_current_version: "v1",
      });
    });
    await expect(
      Actions.setWaitingRecheckExpectation.handler(ctxA, {
        item_id: s.itemId,
        plan_id: planId,
        expected_target_version: "v3",
        observed_current_version: "v1",
      }),
    ).rejects.toThrow("ひもづけが他の操作で変更されました");
    const p = await listedPlan(ctx, s.itemId);
    // 先に着地した B の内容（v4）が、B のリビジョンのまま残る。
    expect(p.expected_target_version).toBe("v4");
    expect(p.expectation_revision).toBe(revision + 1);
  });

  test("ひもづけ更新と登録の競合：登録が先行した更新は成功扱いにしない（中1）", async () => {
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-deliverable",
      expected_target_version: "v2",
      target_label: "配布物",
      observed_current_version: "v1",
    });
    const revision = (await listedPlan(ctx, s.itemId))
      .expectation_revision;

    // 呼び出しAの UPDATE の直前に登録が先行して予定が
    // planned でなくなる状況を再現する。A の更新は0行にな
    // り、「登録済み」として明示的に失敗する（成功として返
    // してひもづけを書き換えたことにはしない）。
    const ctxA = ctxWithInterceptedPlanUpdate(ctx, rawDb, async () => {
      await Actions.registerWaitingRecheck.handler(ctx, {
        item_id: s.itemId,
        plan_id: planId,
        target_version: "v2",
        expected_plan_revision: revision,
      });
    });
    await expect(
      Actions.setWaitingRecheckExpectation.handler(ctxA, {
        item_id: s.itemId,
        plan_id: planId,
        note: "登録と競合するメモ",
      }),
    ).rejects.toThrow("登録済み");
    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    expect(p.registered_target_version).toBe("v2");
    // ひもづけは A の内容に書き換わっていない。
    expect(p.expected_target_version).toBe("v2");
    expect(p.expectation_note).toBeNull();
  });
});

// db.update（waitingRecheckPlans 宛て）の実行を一度だけ横取
// りし、その直前に inject を割り込ませてから本来の更新を実
// 行する ctx を作る（subtask 1158、中1の並行更新の再現用）。
// waitingRecheckRace.test.ts の batch 横取りと同じ考え方だ
// が、ひもづけ更新は batch ではなく単独の update なので、ビ
// ルダーの then を横取りする。
function ctxWithInterceptedPlanUpdate(
  base: Ctx,
  rawDb: Db,
  inject: () => Promise<void>,
): Ctx {
  let armed = true;
  const wrapBuilder = (builder: unknown): unknown =>
    new Proxy(builder as object, {
      get(target, prop) {
        if (prop === "then") {
          return (
            onFulfilled: (v: unknown) => unknown,
            onRejected: (e: unknown) => unknown,
          ) => {
            const run = async () => {
              if (armed) {
                armed = false;
                await inject();
              }
              return target;
            };
            return run().then(onFulfilled, onRejected);
          };
        }
        const value = (target as Record<string, unknown>)[
          prop as string
        ];
        if (typeof value === "function") {
          return (...args: unknown[]) =>
            wrapBuilder(
              (value as (...a: unknown[]) => unknown).apply(target, args),
            );
        }
        return value;
      },
    });
  const proxiedDb = new Proxy(rawDb, {
    get(target, prop) {
      if (prop === "update") {
        return (table: unknown) => {
          const builder = (
            target as unknown as {
              update: (t: unknown) => unknown;
            }
          ).update(table);
          return table === schema.waitingRecheckPlans
            ? wrapBuilder(builder)
            : builder;
        };
      }
      const value = (target as unknown as Record<string, unknown>)[
        prop as string
      ];
      return typeof value === "function" ? value.bind(target) : value;
    },
  }) as Db;
  return { ...(base as object), db: () => proxiedDb } as unknown as Ctx;
}

// 起動経路のリゾルバ接続（subtask 1167、再々々レビュー高）：
// スタブは一切登録せず、モジュール読み込み時の install（起
// 動経路の登録）だけを通して、実際の配信版で掲載／保留が決
// まることを固定する。外部環境の配信物は、このテストが立て
// るローカル HTTP サーバーが返す（版はテストごとに差し替え
// る）。self のクライアント版は、配信資産の版識別子ファイ
// ル（client/dist/build-id.txt）をフィクスチャとして置き、
// 組み込みリゾルバがそれを読むことを確かめる（後片付けで元
// に戻す）。
describe("起動経路のリゾルバ接続（subtask 1167）", () => {
  let servedVersion = "ext-live-v2";
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/plain/build-id.txt") {
        return new Response(`${servedVersion}\n`);
      }
      if (url.pathname === "/plain/") {
        return new Response(
          "<!doctype html><html><head><title>plain</title></head><body>no marker</body></html>",
          { headers: { "content-type": "text/html" } },
        );
      }
      return new Response(
        `<!doctype html><html><head><meta name="client-build-id" content="${servedVersion}"><title>ext</title></head><body>ext deliverable</body></html>`,
        { headers: { "content-type": "text/html" } },
      );
    },
  });
  const baseUrl = `http://127.0.0.1:${server.port}/`;
  const plainUrl = `http://127.0.0.1:${server.port}/plain/`;

  const stampDir = join(import.meta.dir, "../../client/dist");
  const stampPath = join(stampDir, "build-id.txt");
  let stampDirExisted = false;
  let stampExisted = false;
  let stampBackup: string | null = null;

  beforeAll(() => {
    stampDirExisted = existsSync(stampDir);
    stampExisted = existsSync(stampPath);
    if (stampExisted) stampBackup = readFileSync(stampPath, "utf8");
    // 取得先の許可リスト（subtask 1169）：このテストの配信
    // 元だけをサーバー構成として許可する。
    setRecheckLiveVersionAllowedOrigins([baseUrl]);
  });
  afterAll(() => {
    server.stop(true);
    setRecheckLiveVersionAllowedOrigins(null);
    if (stampExisted && stampBackup != null) {
      writeFileSync(stampPath, stampBackup);
    } else {
      rmSync(stampPath, { force: true });
      if (!stampDirExisted) rmSync(stampDir, { recursive: true, force: true });
    }
  });

  test("外部環境（実経路）：対象版が配信中なら、起動経路の汎用リゾルバで掲載される", async () => {
    installRecheckLiveVersionResolvers();
    servedVersion = "ext-live-v2";
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-real-web",
      expected_target_version: "ext-live-v2",
      target_label: baseUrl,
      instruction: "修正版を確認してください",
      observed_current_version: "ext-live-v1",
    });

    // スタブは登録していない。確認先 URL の配信物（meta タ
    // グ）が示す現在の配信版が期待版と一致するため掲載され
    // る。
    const processed = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        observed: obs("ext-live-v2", baseUrl),
      },
    );
    expect(processed.outcome).toBe("registered");
    expect(processed.checked_version).toBe("ext-live-v2");
    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(2);
  });

  test("外部環境（実経路・build-id.txt）：配信物に目印が無くても版識別子ファイルで掲載される", async () => {
    installRecheckLiveVersionResolvers();
    servedVersion = "ext-live-v2";
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-real-web",
      expected_target_version: "ext-live-v2",
      target_label: plainUrl,
      instruction: "修正版を確認してください",
      observed_current_version: "ext-live-v1",
    });

    // 確認先の文書には目印が無いが、同じ階層の build-id.txt
    // が示す現在の配信版が期待版と一致するため掲載される。
    const processed = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        observed: obs("ext-live-v2", plainUrl),
      },
    );
    expect(processed.outcome).toBe("registered");
    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(2);
  });

  test("外部環境（実経路）：旧版の観測を渡しても、配信が後続版なら保留される", async () => {
    installRecheckLiveVersionResolvers();
    servedVersion = "ext-live-v3";
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-real-web",
      expected_target_version: "ext-live-v2",
      target_label: baseUrl,
      instruction: "修正版を確認してください",
      observed_current_version: "ext-live-v1",
    });

    // 切り替え前に取得した ext-live-v2 の観測を使い回して渡
    // す。起動経路の汎用リゾルバが登録直前に取得する現在の
    // 配信は ext-live-v3 なので、旧版の依頼は掲載されず、サ
    // ーバーが取得した v3 が照合版として記録される。
    const reused = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: s.itemId,
        plan_id: planId,
        observed: obs("ext-live-v2", baseUrl),
      },
    );
    expect(reused.outcome).toBe("held");
    expect(reused.hold_reason).toBe("superseded");
    expect(reused.checked_version).toBe("ext-live-v3");
    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
    expect(p.last_checked_version).toBe("ext-live-v3");
    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);
  });

  test("self のクライアント版（実経路）：配信資産の版識別子で掲載／保留が機能する", async () => {
    installRecheckLiveVersionResolvers();
    mkdirSync(stampDir, { recursive: true });
    writeFileSync(stampPath, "client-live-v2\n");
    const { ctx, rawDb } = await makeHarness();
    const s = await makeRedoScenario(ctx);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      target_label: "進捗ボード",
      instruction: "修正版を確認してください",
      expected_client_version: "client-live-v2",
      observed_client_version: "client-live-v1",
    });

    // スタブは登録していない。組み込みリゾルバが配信資産の
    // 版識別子ファイルから読んだ現在の配信（client-live-v2）
    // が期待クライアント版と一致するため掲載される。
    const live = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      observed_client: obs("client-live-v2", "進捗ボード"),
    });
    expect(live.outcome).toBe("registered");
    let p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");

    // 配信が client-live-v3 へ進んだ後は、client-live-v2 の
    // 観測を使い回しても掲載されない（差し替えとして保留
    // し、サーバーが取得した v3 を照合版として記録する）。
    writeFileSync(stampPath, "client-live-v3\n");
    const s2 = await makeRedoScenario(ctx, "op-redo-1167-c2");
    const planId2 = await makePlan(ctx, s2);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s2.itemId,
      plan_id: planId2,
      target_environment: "self",
      expected_target_version: CLIENT_BUILD_ID,
      target_label: "進捗ボード",
      instruction: "修正版を確認してください",
      expected_client_version: "client-live-v2",
      observed_client_version: "client-live-v1",
    });
    const moved = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: s2.itemId,
      plan_id: planId2,
      observed_client: obs("client-live-v2", "進捗ボード"),
    });
    expect(moved.outcome).toBe("held");
    expect(moved.hold_reason).toBe("superseded");
    p = await listedPlan(ctx, s2.itemId);
    expect(p.state).toBe("planned");
    expect(p.last_checked_client_version).toBe("client-live-v3");
    const requests = await requestsOfItem(rawDb, s2.itemId);
    expect(requests).toHaveLength(1);
  });
});

// 再レビュー（修正4分）の指摘修正（subtask 1169）の受け入
// れ確認：取得経路の許可制（高1）、フォールバックの限定
// （高2）、self の確認先との対応確認（中1）を、起動経路の
// 登録（install）だけを通して固定する。許可する配信元は
// ローカル HTTP サーバー（allowed）だけとし、許可しない配
// 信元（other）へのリクエストは件数で監視する。
describe("取得経路の許可制と対応確認（subtask 1169）", () => {
  let allowedVersion = "gate-v2";
  let boardClientVersion = "client-gate-v1";
  let otherRequests = 0;
  const other = Bun.serve({
    port: 0,
    fetch() {
      otherRequests++;
      return new Response(
        `<!doctype html><html><head><meta name="client-build-id" content="${allowedVersion}"></head><body>other</body></html>`,
        { headers: { "content-type": "text/html" } },
      );
    },
  });
  const otherBase = `http://127.0.0.1:${other.port}/`;
  const allowed = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const html = (version: string) =>
        new Response(
          `<!doctype html><html><head><meta name="client-build-id" content="${version}"></head><body>allowed</body></html>`,
          { headers: { "content-type": "text/html" } },
        );
      switch (url.pathname) {
        case "/ok/":
          return html(allowedVersion);
        case "/plain/":
          return new Response(
            "<!doctype html><html><head><title>plain</title></head><body>no marker</body></html>",
            { headers: { "content-type": "text/html" } },
          );
        case "/plain/build-id.txt":
          return new Response(`${allowedVersion}\n`);
        case "/gone/":
          return new Response("not found", { status: 404 });
        case "/gone/build-id.txt":
          // 確認先は開けないが、隣には期待版の版ファイルが
          // 残っている状態（高2 の再現）。
          return new Response(`${allowedVersion}\n`);
        case "/forbidden/":
          return new Response("forbidden", { status: 403 });
        case "/forbidden/build-id.txt":
          return new Response(`${allowedVersion}\n`);
        case "/redir-in/":
          return new Response(null, {
            status: 302,
            headers: { location: "/ok/" },
          });
        case "/redir-out/":
          return new Response(null, {
            status: 302,
            headers: { location: `${otherBase}ok/` },
          });
        case "/board/":
          return html(boardClientVersion);
        default:
          return new Response("not found", { status: 404 });
      }
    },
  });
  const allowedBase = `http://127.0.0.1:${allowed.port}/`;

  const stampDir = join(import.meta.dir, "../../client/dist");
  const stampPath = join(stampDir, "build-id.txt");
  let stampDirExisted = false;
  let stampExisted = false;
  let stampBackup: string | null = null;

  beforeAll(() => {
    stampDirExisted = existsSync(stampDir);
    stampExisted = existsSync(stampPath);
    if (stampExisted) stampBackup = readFileSync(stampPath, "utf8");
    // サーバー構成として許可するのは allowed の配信元だけ。
    setRecheckLiveVersionAllowedOrigins([allowedBase]);
  });
  afterAll(() => {
    allowed.stop(true);
    other.stop(true);
    setRecheckLiveVersionAllowedOrigins(null);
    setRecheckSelfClientDestinationLabels(null);
    if (stampExisted && stampBackup != null) {
      writeFileSync(stampPath, stampBackup);
    } else {
      rmSync(stampPath, { force: true });
      if (!stampDirExisted) rmSync(stampDir, { recursive: true, force: true });
    }
  });

  async function makeExternalPlan(
    ctx: Ctx,
    operationId: string,
    destination: string,
    expected = "gate-v2",
  ) {
    const s = await makeRedoScenario(ctx, operationId);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-gate",
      expected_target_version: expected,
      target_label: destination,
      instruction: "修正版を確認してください",
      observed_current_version: "gate-v1",
    });
    return { s, planId };
  }

  test("①許可された配信元で対象版が配信中なら掲載される", async () => {
    installRecheckLiveVersionResolvers();
    allowedVersion = "gate-v2";
    const { ctx, rawDb } = await makeHarness();
    const url = `${allowedBase}ok/`;
    const { s, planId } = await makeExternalPlan(ctx, "op-1169-a", url);
    const processed = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      { item_id: s.itemId, plan_id: planId, observed: obs("gate-v2", url) },
    );
    expect(processed.outcome).toBe("registered");
    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(2);
  });

  test("②許可されていない宛先へはリクエスト自体が出ず、保留になる", async () => {
    installRecheckLiveVersionResolvers();
    allowedVersion = "gate-v2";
    otherRequests = 0;
    const { ctx, rawDb } = await makeHarness();
    // other は期待版を配信しているが、許可リストに入ってい
    // ない（内部宛先への誘発の再現）。
    const url = `${otherBase}ok/`;
    const { s, planId } = await makeExternalPlan(ctx, "op-1169-b", url);
    const processed = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      { item_id: s.itemId, plan_id: planId, observed: obs("gate-v2", url) },
    );
    expect(processed.outcome).toBe("held");
    expect(processed.hold_reason).toBe("live_version_unresolvable");
    expect(otherRequests).toBe(0);
    const requests = await requestsOfItem(rawDb, s.itemId);
    expect(requests).toHaveLength(1);
  });

  test("③リダイレクトで許可外へ飛ぶ場合は掲載されず、許可内への転送はたどれる", async () => {
    installRecheckLiveVersionResolvers();
    allowedVersion = "gate-v2";
    otherRequests = 0;
    const { ctx, rawDb } = await makeHarness();
    const outUrl = `${allowedBase}redir-out/`;
    const out = await makeExternalPlan(ctx, "op-1169-c1", outUrl);
    const held = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: out.s.itemId,
      plan_id: out.planId,
      observed: obs("gate-v2", outUrl),
    });
    expect(held.outcome).toBe("held");
    expect(held.hold_reason).toBe("live_version_unresolvable");
    expect(otherRequests).toBe(0);
    expect(await requestsOfItem(rawDb, out.s.itemId)).toHaveLength(1);

    // 許可内の転送は、転送先に同じ許可判定をかけ直してたど
    // れる。
    const inUrl = `${allowedBase}redir-in/`;
    const into = await makeExternalPlan(ctx, "op-1169-c2", inUrl);
    const registered = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: into.s.itemId,
        plan_id: into.planId,
        observed: obs("gate-v2", inUrl),
      },
    );
    expect(registered.outcome).toBe("registered");
    expect(await requestsOfItem(rawDb, into.s.itemId)).toHaveLength(2);
  });

  test("④確認先が404・403の時は、隣に期待版の版ファイルがあっても掲載されない", async () => {
    installRecheckLiveVersionResolvers();
    allowedVersion = "gate-v2";
    const { ctx, rawDb } = await makeHarness();
    for (const [op, path] of [
      ["op-1169-d1", "gone/"],
      ["op-1169-d2", "forbidden/"],
    ] as const) {
      const url = `${allowedBase}${path}`;
      const { s, planId } = await makeExternalPlan(ctx, op, url);
      const processed = await Actions.processWaitingRecheckPlan.handler(
        ctx,
        { item_id: s.itemId, plan_id: planId, observed: obs("gate-v2", url) },
      );
      expect(processed.outcome).toBe("held");
      expect(processed.hold_reason).toBe("live_version_unresolvable");
      expect(await requestsOfItem(rawDb, s.itemId)).toHaveLength(1);
    }

    // 対照：確認先が正常に取得できて目印が無い場合は、同
    // じ階層の版ファイルへのフォールバックで掲載される。
    const plainUrl = `${allowedBase}plain/`;
    const plain = await makeExternalPlan(ctx, "op-1169-d3", plainUrl);
    const registered = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      {
        item_id: plain.s.itemId,
        plan_id: plain.planId,
        observed: obs("gate-v2", plainUrl),
      },
    );
    expect(registered.outcome).toBe("registered");
    expect(await requestsOfItem(rawDb, plain.s.itemId)).toHaveLength(2);
  });

  test("⑤self の画面確認で、確認先とローカル資産の対応が取れない場合は掲載されない", async () => {
    installRecheckLiveVersionResolvers();
    allowedVersion = "gate-v2";
    boardClientVersion = "client-gate-v1";
    mkdirSync(stampDir, { recursive: true });
    // ローカルの配信資産は期待クライアント版そのもの。
    writeFileSync(stampPath, "client-gate-v2\n");
    const { ctx, rawDb } = await makeHarness();

    async function makeSelfPlan(
      operationId: string,
      destination: string,
    ) {
      const s = await makeRedoScenario(ctx, operationId);
      const planId = await makePlan(ctx, s);
      await Actions.setWaitingRecheckExpectation.handler(ctx, {
        item_id: s.itemId,
        plan_id: planId,
        target_environment: "self",
        expected_target_version: CLIENT_BUILD_ID,
        target_label: destination,
        instruction: "修正版を確認してください",
        expected_client_version: "client-gate-v2",
        observed_client_version: "client-gate-v0",
      });
      return { s, planId };
    }

    // (a) このスペース自身を指すと対応づけられないラベル：
    // ローカル資産は期待版でも根拠にせず保留する。
    const a = await makeSelfPlan("op-1169-e1", "よその確認先");
    const heldA = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: a.s.itemId,
      plan_id: a.planId,
      observed_client: obs("client-gate-v2", "よその確認先"),
    });
    expect(heldA.outcome).toBe("held");
    expect(heldA.hold_reason).toBe("live_version_unresolvable");
    expect(await requestsOfItem(rawDb, a.s.itemId)).toHaveLength(1);

    // (b) URL の確認先が旧版を配信している：ローカル資産が
    // 新版でも、確認先から取得した旧版で判定し掲載しない。
    const boardUrl = `${allowedBase}board/`;
    const b = await makeSelfPlan("op-1169-e2", boardUrl);
    const heldB = await Actions.processWaitingRecheckPlan.handler(ctx, {
      item_id: b.s.itemId,
      plan_id: b.planId,
      observed_client: obs("client-gate-v2", boardUrl),
    });
    expect(heldB.outcome).toBe("held");
    expect(heldB.hold_reason).toBe("superseded");
    expect(await requestsOfItem(rawDb, b.s.itemId)).toHaveLength(1);

    // (c) 対照：サーバー構成でこのスペース自身のラベルとし
    // て登録した確認先では、ローカル資産を根拠に掲載され
    // る。
    setRecheckSelfClientDestinationLabels(["社内ボード"]);
    try {
      const c = await makeSelfPlan("op-1169-e3", "社内ボード");
      const registered = await Actions.processWaitingRecheckPlan.handler(
        ctx,
        {
          item_id: c.s.itemId,
          plan_id: c.planId,
          observed_client: obs("client-gate-v2", "社内ボード"),
        },
      );
      expect(registered.outcome).toBe("registered");
      expect(await requestsOfItem(rawDb, c.s.itemId)).toHaveLength(2);
    } finally {
      setRecheckSelfClientDestinationLabels(null);
    }
  });
});

// 再レビュー（修正5分）の指摘修正（subtask 1171、
// 2026-11-23、中）：版ファイル（build-id.txt）のフォール
// バック取得でも転送をたどり、最終 URL を照合せずに版を採
// 用していた。確認先は旧版で本文に版情報がなく、隣の版
// ファイルだけが同じ許可済み origin 内の別リリースへ転送
// されると、転送先の新版を根拠に掲載できてしまう。修正は
// 取得結果の最終 URL が確認先に対応する版ファイルの URL
// と一致する場合だけ版を採用する形で、起動経路の登録
// （install）だけを通して固定する。
describe("版ファイルの転送照合（subtask 1171）", () => {
  let stampVersion = "stamp-v2";
  const server = Bun.serve({
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      const plain = () =>
        new Response(
          "<!doctype html><html><head><title>plain</title></head><body>no marker</body></html>",
          { headers: { "content-type": "text/html" } },
        );
      switch (url.pathname) {
        case "/old/":
          // 確認先は旧版の配信物で、本文に版の目印はない。
          return plain();
        case "/old/build-id.txt":
          // 隣の版ファイルだけが、同じ許可済み origin 内の
          // 別リリースへ転送される（中 の再現）。
          return new Response(null, {
            status: 302,
            headers: { location: "/new/build-id.txt" },
          });
        case "/new/build-id.txt":
          return new Response(`${stampVersion}\n`);
        case "/plain/":
          return plain();
        case "/plain/build-id.txt":
          // 転送なしで直接返る正常系の版ファイル。
          return new Response(`${stampVersion}\n`);
        default:
          return new Response("not found", { status: 404 });
      }
    },
  });
  const base = `http://127.0.0.1:${server.port}/`;

  beforeAll(() => {
    setRecheckLiveVersionAllowedOrigins([base]);
  });
  afterAll(() => {
    server.stop(true);
    setRecheckLiveVersionAllowedOrigins(null);
  });

  async function makeExternalPlan(
    ctx: Ctx,
    operationId: string,
    destination: string,
    expected = "stamp-v2",
  ) {
    const s = await makeRedoScenario(ctx, operationId);
    const planId = await makePlan(ctx, s);
    await Actions.setWaitingRecheckExpectation.handler(ctx, {
      item_id: s.itemId,
      plan_id: planId,
      target_environment: "ext-stamp",
      expected_target_version: expected,
      target_label: destination,
      instruction: "修正版を確認してください",
      observed_current_version: "stamp-v1",
    });
    return { s, planId };
  }

  test("①版ファイルだけが別リリースへ転送される場合は掲載されず保留になる", async () => {
    installRecheckLiveVersionResolvers();
    stampVersion = "stamp-v2";
    const { ctx, rawDb } = await makeHarness();
    const url = `${base}old/`;
    const { s, planId } = await makeExternalPlan(ctx, "op-1171-a", url);
    const processed = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      { item_id: s.itemId, plan_id: planId, observed: obs("stamp-v2", url) },
    );
    expect(processed.outcome).toBe("held");
    expect(processed.hold_reason).toBe("live_version_unresolvable");
    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("planned");
    expect(await requestsOfItem(rawDb, s.itemId)).toHaveLength(1);
  });

  test("②従来の正常系フォールバック（転送なし）は引き続き掲載される", async () => {
    installRecheckLiveVersionResolvers();
    stampVersion = "stamp-v2";
    const { ctx, rawDb } = await makeHarness();
    const url = `${base}plain/`;
    const { s, planId } = await makeExternalPlan(ctx, "op-1171-b", url);
    const processed = await Actions.processWaitingRecheckPlan.handler(
      ctx,
      { item_id: s.itemId, plan_id: planId, observed: obs("stamp-v2", url) },
    );
    expect(processed.outcome).toBe("registered");
    const p = await listedPlan(ctx, s.itemId);
    expect(p.state).toBe("registered");
    expect(await requestsOfItem(rawDb, s.itemId)).toHaveLength(2);
  });
});
