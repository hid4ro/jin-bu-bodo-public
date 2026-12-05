// 描画側の適用漏れを検知する回帰テスト（段3fix3）。
// - 高3（W1・item 69 subtask 1884 で置き場所を変えた）：段階表示
//   （.vis-lifecycle）はタイトルの直下に1か所だけ出す。ヒーロー時
//   も応答済みの保持カード時も同じ位置で、カード下部の旧位置には
//   出さない。応答の前後で置き場所が変わると DOM ノードが作り直
//   される、という旧来の懸念（接続線の 500ms 遷移の再生）は、ドッ
//   トだけの新形式では接続線自体が無くなったため消えている。
//   ItemCard を実際に描画し、段階表示がタイトルの直後にあること
//   と、状態行が新形式（「応答待ち ・ 18分前に受付」）で1回だけ
//   出ることを確認する。
// - 高3：応答済みカードの保持対象の決定（waitingResolvedKeepCandidates）。
// - 中9：完了バーへの .vis-tl-done 付与と、ダークの --bar-done-opacity
//   0.88。renderTimelineTrack を実際に描画し、バーの class を確認する。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { spaceQueryClient } from "@hatch/space-sdk/client";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  ItemCard,
  PeopleStrip,
  renderTimelineTrack,
  timelineItemTrackOpts,
  timelineSubtaskTrackOpts,
  waitingResolvedKeepCandidates,
  waitingResolvedKeepCandidatesFromLists,
  type LiveSub,
  type SummaryItem,
  type WorkingAssignment,
} from "./App";

const NOW = new Date("2026-11-28T01:00:00+09:00");

function makeItem(overrides: Partial<SummaryItem> = {}): SummaryItem {
  return {
    id: 1,
    category: "テスト",
    title: "確認してほしい案件",
    status: null,
    waiting_request_id: "r1",
    waiting_request: {
      request_id: "r1",
      instruction: "この内容で進めてよいか確認してください",
      instruction_auto: false,
      answer_mode: "standalone",
      target_subtask_id: null,
      target_label: null,
      target_version: null,
      prerequisites: null,
      done_criteria: null,
    },
    waiting_listed: true,
    waiting_lifecycle: {
      stage: "awaiting_response",
      created_at: "2026-11-28T00:00:00",
      resolved_at: null,
      resolved_kind: null,
    },
    work_availability: null,
    queue_excluded: false,
    queue_cleanup_candidate: false,
    queue_cleanup_hold: false,
    permanent_mission: false,
    homework_default: false,
    priority: "中",
    rank: 1,
    rank_locked: false,
    rank_restore_pending: false,
    status_note: null,
    deliverable_label: null,
    deliverable_url: null,
    next_step: null,
    report: null,
    report_updated_at: null,
    people: "はなちゃん",
    deadline: null,
    start_at: null,
    end_at: null,
    est_start_at: null,
    est_end_at: null,
    updated_at: "2026-11-28T00:00:00",
    content_updated_at: "2026-11-28T00:00:00",
    subtasks: [],
    files: [],
    subtask_count: 0,
    subtask_done_count: 0,
    has_report: false,
    live_subtasks: [],
    sub_range_start: null,
    ...overrides,
  } as unknown as SummaryItem;
}

function renderItemCard(item: SummaryItem, extra: object = {}): string {
  // QueryClient の値インポートはクライアントソース検証で弾かれるため、
  // main.tsx と同じ流儀で SDK の spaceQueryClient を使う（段3fix3、
  // 稼働版ビルド時のビルダー修正と同一内容）。
  return renderToStaticMarkup(
    <QueryClientProvider client={spaceQueryClient}>
      <ul>
        <ItemCard
          item={item}
          now={NOW}
          onEdit={() => {}}
          activityMap={new Map()}
          {...extra}
        />
      </ul>
    </QueryClientProvider>,
  );
}

// 描画結果の HTML から、段階表示（.vis-lifecycle）のブロックの
// 終端以降に <li> の閉じタグまで何が残っているかを返す。段階表示が
// <li> の最後の子なら、残りは空白だけになる。
function tailAfterLifecycle(html: string): string | null {
  const start = html.indexOf('class="vis-lifecycle');
  if (start < 0) return null;
  const divStart = html.lastIndexOf("<div", start);
  let depth = 0;
  let i = divStart;
  while (i < html.length) {
    if (html.startsWith("<div", i)) {
      depth += 1;
      i += 4;
    } else if (html.startsWith("</div>", i)) {
      depth -= 1;
      i += 6;
      if (depth === 0) break;
    } else {
      i += 1;
    }
  }
  const liClose = html.indexOf("</li>", i);
  if (liClose < 0) return null;
  return html.slice(i, liClose);
}

describe("段階表示の置き場所（W1・subtask 1884：タイトル直下に1か所）", () => {
  test("ヒーロー時：段階表示はタイトルの直下に1か所だけ", () => {
    const item = makeItem();
    const html = renderItemCard(item, {
      compact: true,
      waitingResponse: { latestItem: item, onEditingChange: () => {} },
    });
    // 段階表示（.vis-lifecycle）は1か所だけ。
    expect(html.match(/vis-lifecycle/g)?.length).toBe(1);
    // タイトル文より後にあり、カード下部の旧位置には無い。
    const titleIdx = html.indexOf("この内容で進めてよいか確認してください");
    const lcIdx = html.indexOf('class="vis-lifecycle');
    expect(titleIdx).toBeGreaterThanOrEqual(0);
    expect(lcIdx).toBeGreaterThan(titleIdx);
    const tail = tailAfterLifecycle(html);
    expect(tail).not.toBeNull();
    expect(tail!.trim()).not.toBe("");
    // 【対応待ち練り直し・subtask 2007】畳んだ状態の状態表示は
    // 短いラベル「あなたの番」＋経過時間の1行だけ。W1 の状態行
    // （「応答待ち ・ …」）とドット／ステッパーは廃止した。
    // （時刻部分は relativeAgo が VM のタイムゾーンに依存するため、
    //  ここでは書式と回数だけを見る。）
    expect(html).toContain("あなたの番");
    expect(html.match(/あなたの番/g)?.length).toBe(1);
    expect(html).not.toContain("応答待ち ・ ");
    expect(html).not.toContain("確認依頼：応答待ち");
    // 畳んだ状態では段階ラベルの並び（A1 の1段）は出ない。
    expect(html).not.toContain(">受付</span>");
    expect(html).not.toContain(">応答待ち</span>");
    expect(html).not.toContain(">処理中</span>");
    expect(html).not.toContain(">完了</span>");
  });

  test("応答済みの保持カード時：段階表示はヒーロー時と同じ位置（タイトル直下）", () => {
    const item = makeItem({
      waiting_lifecycle: {
        stage: "processing",
        created_at: "2026-11-28T00:00:00",
        resolved_at: "2026-11-28T00:30:00",
        resolved_kind: "done",
      },
    } as unknown as Partial<SummaryItem>);
    // 保持カードは応答ボタンを付けない（waitingResponse なし）。
    // waitingResolved prop は W1 で廃止した。
    const html = renderItemCard(item, { compact: true });
    expect(html.match(/vis-lifecycle/g)?.length).toBe(1);
    const titleIdx = html.indexOf("この内容で進めてよいか確認してください");
    const lcIdx = html.indexOf('class="vis-lifecycle');
    expect(titleIdx).toBeGreaterThanOrEqual(0);
    expect(lcIdx).toBeGreaterThan(titleIdx);
    const tail = tailAfterLifecycle(html);
    expect(tail).not.toBeNull();
    expect(tail!.trim()).not.toBe("");
    // 【subtask 2007】保持カードも短いラベル「処理中」の1行。
    expect(html).toContain("処理中");
    expect(html.match(/処理中/g)?.length).toBe(1);
    expect(html).not.toContain("処理中 ・ ");
    expect(html).not.toContain("確認依頼：処理中");
  });

  test("通常カード時：段階表示は <li> の最後の子ではない（対照）", () => {
    // 作業中のチップが段階表示の後に来る状態にする。compact を付けると
    // 通常カードでも段階表示（.vis-lifecycle）が出る。
    const item = makeItem({
      live_subtasks: [
        {
          id: 11,
          title: "作業中サブタスク",
          start_at: "2026-11-28T00:00:00",
        },
      ],
    } as unknown as Partial<SummaryItem>);
    const html = renderItemCard(item, { compact: true });
    expect(html).toContain("vis-lifecycle");
    expect(html).toContain("作業中：作業中サブタスク");
    const tail = tailAfterLifecycle(html);
    expect(tail).not.toBeNull();
    // 通常カードでは段階表示の後に QueueCleanupDisplay などが続く。
    expect(tail!.trim()).not.toBe("");
  });
});

describe("waitingResolvedKeepCandidates（段3fix3、高3）", () => {
  const prev = [makeItem({ id: 1 }), makeItem({ id: 2 })];
  const displayById = new Map<number, SummaryItem>();
  const editingIds = new Set<number>();

  test("最新状態が応答待ちより先へ進んでいれば保持対象になる", () => {
    const freshById = new Map<number, SummaryItem>([
      [
        1,
        makeItem({
          id: 1,
          waiting_lifecycle: {
            stage: "processing",
            created_at: "2026-11-28T00:00:00",
            resolved_at: "2026-11-28T00:30:00",
            resolved_kind: "done",
          },
        } as unknown as Partial<SummaryItem>),
      ],
    ]);
    const kept = waitingResolvedKeepCandidates(
      prev,
      displayById,
      freshById,
      editingIds,
    );
    expect([...kept.keys()]).toEqual([1]);
    expect(kept.get(1)!.waiting_lifecycle!.stage).toBe("processing");
  });

  test("最新状態がまだ応答待ちなら保持対象にならない", () => {
    const freshById = new Map<number, SummaryItem>([
      [1, makeItem({ id: 1 })],
    ]);
    const kept = waitingResolvedKeepCandidates(
      prev,
      displayById,
      freshById,
      editingIds,
    );
    expect([...kept.keys()]).toEqual([]);
  });

  test("掲載中の行・編集中の行・最新状態のない行は保持対象にならない", () => {
    const freshById = new Map<number, SummaryItem>([
      [
        1,
        makeItem({
          id: 1,
          waiting_lifecycle: {
            stage: "completed",
            created_at: "2026-11-28T00:00:00",
            resolved_at: "2026-11-28T00:30:00",
            resolved_kind: "done",
          },
        } as unknown as Partial<SummaryItem>),
      ],
      [
        2,
        makeItem({
          id: 2,
          waiting_lifecycle: {
            stage: "completed",
            created_at: "2026-11-28T00:00:00",
            resolved_at: "2026-11-28T00:30:00",
            resolved_kind: "done",
          },
        } as unknown as Partial<SummaryItem>),
      ],
    ]);
    // 1 は掲載中、2 は編集中のため、どちらも保持対象にならない。
    const kept = waitingResolvedKeepCandidates(
      prev,
      new Map([[1, prev[0]!]]),
      freshById,
      new Set([2]),
    );
    expect([...kept.keys()]).toEqual([]);
  });
});

describe("完了バーの .vis-tl-done（段3fix3、中9）", () => {
  const winStart = Date.UTC(2026, 10, 27, 15, 0, 0); // 2026-11-28 00:00 JST
  const win = {
    winStart,
    winEnd: winStart + 24 * 3_600_000,
    showNow: false,
    nowPct: 0,
    gridStyle: {},
  };
  const segments = [
    {
      start: winStart + 3_600_000,
      end: winStart + 2 * 3_600_000,
      estimated: false,
      dateOnly: false,
      open: false,
    },
  ];

  test("完了バーには vis-tl-done が付く", () => {
    const html = renderToStaticMarkup(
      renderTimelineTrack(segments, null, "#5f6270", win, { done: true }),
    );
    expect(html).toContain("vis-tl-done");
  });

  test("未完了バーには vis-tl-done が付かない", () => {
    const html = renderToStaticMarkup(
      renderTimelineTrack(segments, null, "#8d91a3", win, { done: false }),
    );
    expect(html).not.toContain("vis-tl-done");
  });
});

describe("--bar-done-opacity のテーマ値（段3fix3、中9）", () => {
  test("ダークは 0.88、ライトは 0.55", () => {
    const css = readFileSync(join(import.meta.dir, "theme.css"), "utf8");
    const darkAt = css.indexOf("@media (prefers-color-scheme: dark)");
    expect(darkAt).toBeGreaterThan(0);
    const lightPart = css.slice(0, darkAt);
    const darkPart = css.slice(darkAt);
    expect(lightPart).toContain("--bar-done-opacity: 0.55;");
    expect(darkPart).toContain("--bar-done-opacity: 0.88;");
  });
});

// 応答済みカードの保持対象の決定（段3fix4、高3：検出力の穴）。
// 従来は索引（displayById・freshById）を外から渡す純関数だけを
// テストしていたため、WaitingList が最新状態の索引を全件ではなく
// 表示分だけから作り直す故障を検出できなかった。索引の構築まで含めた
// 純関数で、表示分と全件の両方を渡して検証する。
describe("waitingResolvedKeepCandidatesFromLists（段3fix4、高3：検出力の穴）", () => {
  const prev = [makeItem({ id: 1 }), makeItem({ id: 2 })];

  test("表示分だけの索引では取れない最新状態も、全件から取れれば保持対象になる", () => {
    const displayItems = [makeItem({ id: 1 })];
    const allItems = [
      makeItem({ id: 1 }),
      makeItem({
        id: 2,
        waiting_lifecycle: {
          stage: "processing",
          created_at: "2026-11-28T00:00:00",
          resolved_at: "2026-11-28T00:30:00",
          resolved_kind: "done",
        },
      } as unknown as Partial<SummaryItem>),
    ];
    const kept = waitingResolvedKeepCandidatesFromLists(
      prev,
      displayItems,
      allItems,
      new Set(),
    );
    expect([...kept.keys()]).toEqual([2]);
    expect(kept.get(2)!.waiting_lifecycle!.stage).toBe("processing");
  });

  test("全件が無ければ表示分だけが参照元になる（従来のフォールバック）", () => {
    const displayItems = [makeItem({ id: 1 })];
    const kept = waitingResolvedKeepCandidatesFromLists(
      prev,
      displayItems,
      undefined,
      new Set(),
    );
    expect([...kept.keys()]).toEqual([]);
  });
});

// タイムラインの完了判定と CSS 接続（段3fix4、中9：検出力の穴）。
// 従来は描画関数のクラス付与とテーマ変数の値だけを検証していたため、
// 呼び出し側で done を渡し忘れた場合や、CSS で .vis-tl-done と変数の
// 接続が外れた場合を検出できなかった。判定そのものを切り出した
// ヘルパーと、CSS の接続を検証する。
describe("タイムラインの完了判定と CSS 接続（段3fix4、中9：検出力の穴）", () => {
  test("完了の案件は done:true、完了以外は done:false", () => {
    expect(timelineItemTrackOpts("完了", undefined).done).toBe(true);
    expect(timelineItemTrackOpts("対応待ち", undefined).done).toBe(false);
    expect(timelineItemTrackOpts(null, undefined).done).toBe(false);
  });

  test("サブタスクは done をそのまま渡し、thin を付ける", () => {
    expect(timelineSubtaskTrackOpts(true, undefined)).toEqual({
      thin: true,
      done: true,
      pillFg: undefined,
    });
    expect(timelineSubtaskTrackOpts(false, undefined).done).toBe(false);
  });

  test(".vis-tl-done の薄さは --bar-done-opacity 変数で決まる（CSS接続）", () => {
    const css = readFileSync(join(import.meta.dir, "theme.css"), "utf8");
    const at = css.indexOf(".vis-tl-done");
    expect(at).toBeGreaterThan(0);
    const block = css.slice(at, css.indexOf("}", at));
    expect(block).toContain("opacity: var(--bar-done-opacity)");
  });
});

// WaitingList の全件参照（段3fix5、高3：検出力の穴）。
// 従来は索引の構築まで含めた純関数（waitingResolvedKeepCandidatesFromLists）
// だけをテストしていたため、WaitingList 側の呼び出しで allItems を
// items に差し替える故障を検出できなかった（先生の指摘：差し替えると
// 表示は「応答待ち」のままで、既存テストは14件すべて通る）。
// WaitingList の保持は useLayoutEffect の中で行われるため、
// renderToStaticMarkup では効果が走らず描画だけでは検証できない
// （DOM ハーネスはこの環境に無い）。そのため、wideLayoutTabs.test.ts
// と同じ流儀で App.tsx のソースを読んで呼び出し箇所の配線を検証する。
describe("WaitingList の全件参照（段3fix5、高3：検出力の穴）", () => {
  const source = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

  test("保持対象の決定は全件（allItems）を参照元にする", () => {
    // WaitingList 内の呼び出しが第3引数に allItems を渡すこと。
    // items に差し替えると、非表示になった案件の最新状態が取れず
    // 応答済みカードが保持できなくなる。
    expect(source).toContain(
      "const resolvedCandidates = waitingResolvedKeepCandidatesFromLists(\n" +
        "      prev,\n" +
        "      items,\n" +
        "      allItems,\n" +
        "      editingIds,\n" +
        "    );",
    );
    expect(source).not.toContain(
      "waitingResolvedKeepCandidatesFromLists(\n" +
        "      prev,\n" +
        "      items,\n" +
        "      items,\n",
    );
  });

  test("最新状態の索引は全件から作る（フォールバックは表示分）", () => {
    // freshById の useMemo が (allItems ?? items) から作ること。
    // displayById は表示分の items だけから作るのが正しいため、
    // 否定形は freshById のブロックに絞る。
    expect(source).toContain(
      "const freshById = useMemo(\n" +
        "    () => new Map((allItems ?? items).map((item) => [item.id, item])),\n" +
        "    [allItems, items],\n" +
        "  );",
    );
    expect(source).not.toContain(
      "const freshById = useMemo(\n" +
        "    () => new Map(items.map((item) => [item.id, item])),\n",
    );
  });

  test("2か所の <WaitingList> はどちらも全件を allItems に渡す", () => {
    // 概要（先頭3件だけ表示、タブ集約T1・subtask 1975）と確認（全件表示）の両方の呼び出し箇所。
    // 片方でも表示分だけを渡すと、そちらの画面で保持が壊れる。
    const usages = source.match(/allItems=\{[^}]*\}/g) ?? [];
    expect(usages.length).toBe(2);
    expect(usages).toEqual(["allItems={items}", "allItems={items}"]);
  });
});

// タイムラインの done 受け渡し（段3fix5、中9：検出力の穴）。
// 従来は判定ヘルパーと描画関数のクラス付与だけを検証していたため、
// 呼び出し側で done を渡し忘れた場合を検出できなかった（先生の指摘：
// 案件・サブタスクそれぞれの描画呼び出しで done の受け渡しを外すと、
// 該当バーの表示が変わっても既存テストは14件すべて通る）。
// 完了案件はデフォルトで畳まれ、サブタスク行も展開しないと描画され
// ないため、renderToStaticMarkup では展開後のバーを描画できない
// （DOM ハーネスはこの環境に無い）。そのため、wideLayoutTabs.test.ts
// と同じ流儀で App.tsx のソースを読んで呼び出し箇所の配線を検証する。
describe("タイムラインの done 受け渡し（段3fix5、中9：検出力の穴）", () => {
  const source = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

  test("案件のバーは timelineItemTrackOpts(effStatus, pillFg) を渡す", () => {
    // 呼び出し側で done を渡し忘れると完了バーが薄くならない。
    expect(source).toContain("}, timelineItemTrackOpts(effStatus, pillFg))}");
    expect(source).not.toContain("}, timelineItemTrackOpts(effStatus))}");
  });

  test("サブタスクのバーは timelineSubtaskTrackOpts(s.done, pillFg) を渡す", () => {
    // 呼び出し側で s.done を渡し忘れると完了サブタスクのバーが薄くならない。
    expect(source).toContain(
      "}, timelineSubtaskTrackOpts(s.done, pillFg))}",
    );
    expect(source).not.toContain("}, timelineSubtaskTrackOpts(true, pillFg))}");
    expect(source).not.toContain(
      "}, timelineSubtaskTrackOpts(false, pillFg))}",
    );
  });

  test("呼び出し箇所は案件・サブタスクで各1か所だけ", () => {
    const itemCalls =
      source.match(/timelineItemTrackOpts\(effStatus, pillFg\)/g) ?? [];
    const subCalls =
      source.match(/timelineSubtaskTrackOpts\(s\.done, pillFg\)/g) ?? [];
    expect(itemCalls.length).toBe(1);
    expect(subCalls.length).toBe(1);
  });
});

// 「手が空いたら」プールの行タップと鮮度（sub 1913、sub 1852 の
// Codex レビュー指摘1・2：検出力の穴）。
// - 指摘1：概要タブのプールの行が呼ぶ openPlanItem は、予定タブで
//   初めて取得する fullBaseItems を参照していたため、新規セッショ
//   ンで予定タブ未訪問だと行タップが無反応だった。概要側は常時取
//   得済みの listSummary（items）を ID で引く openSummaryItem を
//   使うこと。ReservePoolSheet は useQuery で非同期取得するため
//   renderToStaticMarkup では行を描画できず、wideLayoutTabs.test.ts
//   と同じ流儀で App.tsx のソースを読んで配線を検証する。
// - 指摘2：表示中の定期再取得（refetchInterval）と、更新成功時の
//   ["reserve-pool"] 無効化（ミューテーションキャッシュ購読）、
//   初回取得失敗時の再試行導線が配線されていること。
describe("手が空いたらプールの開き先と鮮度（sub 1913、指摘1・2）", () => {
  const source = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

  test("概要タブのプールは openSummaryItem を受け取る（予定タブ未訪問でも開く）", () => {
    expect(source).toContain(
      "<ReservePoolSheet now={now} onOpenItem={openSummaryItem} />",
    );
    expect(source).not.toContain(
      "<ReservePoolSheet now={now} onOpenItem={openPlanItem} />",
    );
  });

  test("openSummaryItem は listSummary の items を ID で引いて openEdit へ渡す", () => {
    expect(source).toContain(
      "const openSummaryItem = useCallback(\n" +
        "    (id: number) => {\n" +
        "      const item = items.find((i) => i.id === id);\n" +
        "      if (item) openEdit(item);\n" +
        "    },\n" +
        "    [items, openEdit],\n" +
        "  );",
    );
  });

  test("プールは表示中に定期再取得する", () => {
    expect(source).toContain(
      "refetchInterval: RESERVE_POOL_REFETCH_INTERVAL_MS,",
    );
  });

  test("更新が成功したらプールを無効化して再取得する", () => {
    expect(source).toContain("queryClient.getMutationCache().subscribe(");
    expect(source).toContain('event.mutation.state.status === "success"');
    expect(source).toContain(
      'queryKey: ["reserve-pool"],',
    );
  });

  test("初回取得に失敗したらシートを残して再試行を出す", () => {
    expect(source).toContain("poolQuery.data == null && poolQuery.isError");
    expect(source).toContain("onClick={() => void poolQuery.refetch()}");
    expect(source).toContain("読み込みに失敗しました");
  });
});

// ライブタイルの進捗バー下詰め（sub 1978）：進捗まわり（％＋バー）は
// タイル下端に固定する。カードを flex column にし、進捗ブロックを
// mt-auto で下端へ寄せる。活動文の行数でバーの高さがタイルごとに
// ずれていたのを、横並びのタイルで揃える。
describe("ライブタイルの進捗バー下詰め（sub 1978）", () => {
  function renderPeopleStrip(assignments: WorkingAssignment[]): string {
    return renderToStaticMarkup(
      <QueryClientProvider client={spaceQueryClient}>
        <PeopleStrip
          people={["はなちゃん"]}
          activityMap={new Map()}
          stored={new Map()}
          storedByAssignment={new Map()}
          workingAssignments={assignments}
          now={NOW}
        />
      </QueryClientProvider>,
    );
  }

  function liveSub(partial: Record<string, unknown>): LiveSub {
    return {
      id: 11,
      title: "作業中サブタスク",
      people: "はなちゃん",
      start_at: "2026-11-28T00:00:00",
      progress_pct: 90,
      ...partial,
    } as unknown as LiveSub;
  }

  function assignment(liveSubs: LiveSub[]): WorkingAssignment {
    return {
      name: "はなちゃん",
      itemId: 1,
      title: "テスト案件",
      activity: "テスト作業中",
      routes: [null],
      channels: [],
      secondaryNames: new Set(),
      liveSubs,
      presenceStale: false,
      presenceHeartbeatAt: null,
      locating: false,
      activityStale: false,
    };
  }

  // 進捗バー（progressbar）の閉じタグから <li> の閉じタグまでに何が
  // 残っているかを返す。進捗ブロックがカードの最後の子なら、残りは
  // ブロックの </div> だけになる。
  // 【subtask 1992 で移植時に更新】1859 側ではバーは <span> だったが、
  // 稼働版のバーは <div class="vis-live-track">（テーマCSS・
  // liveTileFinish1838 の前提）のため、div の深さで対応する閉じ
  // タグを探す形に合わせた。
  function tailAfterProgressBar(html: string): string | null {
    const barIdx = html.indexOf('role="progressbar"');
    if (barIdx < 0) return null;
    const divStart = html.lastIndexOf("<div", barIdx);
    if (divStart < 0) return null;
    let depth = 0;
    let i = divStart;
    while (i < html.length) {
      if (html.startsWith("<div", i)) {
        depth += 1;
        i += 4;
      } else if (html.startsWith("</div>", i)) {
        depth -= 1;
        i += 6;
        if (depth === 0) break;
      } else {
        i += 1;
      }
    }
    const liClose = html.indexOf("</li>", i);
    if (liClose < 0) return null;
    return html.slice(i, liClose);
  }

  test("進捗ブロックは mt-auto でカードの最後の子", () => {
    const html = renderPeopleStrip([assignment([liveSub({})])]);
    expect(html).toContain("テスト作業中");
    expect(html).toContain("mt-auto");
    expect(html).toContain('aria-valuenow="90"');
    const tail = tailAfterProgressBar(html);
    expect(tail).not.toBeNull();
    expect(tail!.trim()).toBe("</div>");
  });

  test("全個数が未確定でも作業中タイルに本人の実働の目安が出る", () => {
    // 旧仕様では全個数が未確定だとバーを消していた。新仕様では
    // そのサブタスクの実働と見積もりがあれば目安のバーを出す。
    const html = renderPeopleStrip([
      assignment([
        liveSub({
          progress_pct: null,
          progress_done_count: 3,
          progress_total_count: null,
          start_at: "2026-11-28T00:30:00+09:00",
          est_minutes: 60,
        }),
      ]),
    ]);
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="50"');
    expect(html).toContain("50%（目安）");
  });

  test("プレゼンスだけでサブタスクがないタイルにはバーも件数未確定も出さない", () => {
    const html = renderPeopleStrip([assignment([])]);
    expect(html).not.toContain('role="progressbar"');
    expect(html).not.toContain("件数未確定");
  });
});
