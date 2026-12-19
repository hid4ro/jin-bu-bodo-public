// 段7-C-2（見た目ラウンド第2段、仕様 §10.11／§10.15 の 7C-5、
// subtask 1814）の回帰テスト：新機能3件。
//
// 1. 済の5秒取り消し：
//    - 「済」の預かりは state "grace"＋期限（graceUntil）で保存
//      され、読み戻してもその形を保つ。
//    - 期限が来た grace は promoteDueGraceWaitingOps で pending
//      へ昇格し、期限前・取り消し済み（削除済み）は昇格しない。
//    - 保存経路（App）は「済」だけ grace にし、キックは pending
//      の時だけ送る。エンジンは昇格 effect を持ち、未処理バナー
//      は grace を同期待ちとして出さない。
//    - 確認依頼セクションの見出しに「残りN件」を出す。
//      【subtask 1828 で変更】0件の空状態（「オーナーの番はゼロ」）
//      は、本人の決定でセクションごと出さない形に変わった。
//      その受け入れ条件は hideEmptyWaiting1828.test.tsx が固定
//      し、このファイルの0件テストは新しい条件へ書き換え済み。
// 2. 詳細から戻った時の位置保持：タブごとのスクロール位置の
//    記録・復元、キューの展開行（queueExpandedId）と報告の既読
//    表示条件（reportShowRead）と一覧の展開（listExpandedId）
//    を App で保持する配線があること。
// 3. 要約帯のショートカット化：3セルがそれぞれの移動先（確認
//    の全件画面／報告タブ／ライブ欄）へつながっていること。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { NowTab } from "./inbox/NowTab";
import {
  WAITING_DONE_GRACE_MS,
  promoteDueGraceWaitingOps,
  readAllPendingWaitingOps,
  readPendingWaitingOp,
  removePendingWaitingOp,
  savePendingWaitingOp,
  type PendingWaitingOp,
} from "./waitingPendingStore";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");
const nowSource = readFileSync(join(import.meta.dir, "inbox/NowTab.tsx"), "utf8");
const bannerSource = readFileSync(
  join(import.meta.dir, "inbox/PendingBanner.tsx"),
  "utf8",
);

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

Object.defineProperty(globalThis, "localStorage", {
  value: new MemoryStorage(),
  configurable: true,
  writable: true,
});

function makeGraceOp(
  operationId: string,
  graceUntil: number,
): PendingWaitingOp {
  return {
    operationId,
    itemId: 69,
    itemTitle: "テスト案件",
    kind: "done",
    requestId: "req-1",
    targetVersion: null,
    presentedInstruction: null,
    comment: null,
    createdAt: 1_000,
    state: "grace",
    graceUntil,
  };
}

describe("済の5秒取り消し（ストア）", () => {
  test("猶予は5秒（WAITING_DONE_GRACE_MS）", () => {
    expect(WAITING_DONE_GRACE_MS).toBe(5_000);
  });

  test("grace の預かりは state と期限を保って読み戻せる", () => {
    savePendingWaitingOp(makeGraceOp("op-c2-roundtrip", 61_000));
    const op = readPendingWaitingOp("op-c2-roundtrip");
    expect(op?.state).toBe("grace");
    expect(op?.graceUntil).toBe(61_000);
  });

  test("期限が来た grace は pending へ昇格し、期限は外れる", () => {
    savePendingWaitingOp(makeGraceOp("op-c2-due", 2_000));
    const promoted = promoteDueGraceWaitingOps(3_000);
    expect(promoted).toBe(1);
    const op = readPendingWaitingOp("op-c2-due");
    expect(op?.state).toBe("pending");
    expect(op?.graceUntil).toBeUndefined();
  });

  test("期限前の grace は昇格しない", () => {
    savePendingWaitingOp(makeGraceOp("op-c2-early", 60_000));
    const promoted = promoteDueGraceWaitingOps(3_000);
    expect(promoted).toBe(0);
    expect(readPendingWaitingOp("op-c2-early")?.state).toBe("grace");
  });

  test("取り消した（削除した）grace は昇格しない", () => {
    savePendingWaitingOp(makeGraceOp("op-c2-cancelled", 2_000));
    removePendingWaitingOp("op-c2-cancelled");
    const promoted = promoteDueGraceWaitingOps(3_000);
    expect(promoted).toBe(0);
    expect(readPendingWaitingOp("op-c2-cancelled")).toBeNull();
    expect(
      readAllPendingWaitingOps().some(
        (o) => o.operationId === "op-c2-cancelled",
      ),
    ).toBe(false);
  });

  test("昇格済み（pending）の預かりは二度昇格しない", () => {
    savePendingWaitingOp(makeGraceOp("op-c2-twice", 2_000));
    expect(promoteDueGraceWaitingOps(3_000)).toBe(1);
    expect(promoteDueGraceWaitingOps(4_000)).toBe(0);
    expect(readPendingWaitingOp("op-c2-twice")?.state).toBe("pending");
  });
});

describe("済の5秒取り消し（配線・ソース検査）", () => {
  test("保存経路は「済」だけ grace にし、期限を付ける", () => {
    expect(appSource).toContain(
      'state: kind === "done" ? "grace" : "pending"',
    );
    expect(appSource).toContain(
      "kind === \"done\" ? Date.now() + WAITING_DONE_GRACE_MS : undefined",
    );
  });

  test("キックは pending の預かりにだけ送る（猶予中は送らない）", () => {
    expect(appSource).toContain(
      'if (op.state === "pending") kickWaitingSync(op.operationId);',
    );
  });

  test("同期エンジンに grace の昇格 effect がある", () => {
    expect(appSource).toContain("promoteDueGraceWaitingOps();");
    expect(appSource).toContain(
      'ops.some((op) => op.state === "grace")',
    );
  });

  test("カードに猶予専用の取り消しバーがある", () => {
    expect(appSource).toContain("送信まであと{graceSecondsLeft}秒（取り消せます）");
    expect(appSource).toContain("の済みを取り消す");
    // 猶予中もボタンは無効化する（押し直しは取り消しの後）。
    expect(appSource).toContain("graceOp != null ||");
  });

  test("未処理バナーは grace を同期待ちとして出さない", () => {
    expect(bannerSource).toContain('op.state !== "grace"');
  });
});

function renderNow(waitingCount: number, unread: number, overrides: Partial<Parameters<typeof NowTab>[0]> = {}): string {
  const noop = () => {};
  return renderToStaticMarkup(
    <NowTab
      portrait={() => undefined}
      requests={Array.from({ length: waitingCount }, (_, index) => ({
        key: String(index), itemId: index + 1, title: `確認${index + 1}`,
        person: "担当", ago: "5分前", createdAt: 0, body: "確認をお願いします", version: null,
        structured: false, files: [],
      }))}
      oldest="5分前" work={[]} columns={[]} queue={[]} held={[]} pool={[]}
      unread={unread} hands={0} hours={new Set()}
      disabled={false} queueBusy={false} poolError={false}
      openItem={noop} openSheet={noop} close={noop} openWaitingList={noop}
      openToday={noop} openReports={noop} onDisplayed={noop} onReply={noop}
      onRank={async () => ""} onRemove={noop} onExclude={noop}
      onProposal={async () => ""} onPoke={async () => true}
      onRetryPool={noop} undo={[]} onUndo={noop}
      {...overrides}
    />,
  );
}

describe("確認依頼の残件表示", () => {
  test("残件数と先頭の1件を表示する", () => {
    const html = renderNow(3, 2);
    expect(html).toContain('class="you-head"><b>3</b>');
    expect(html).toContain("確認1");
    expect(html).not.toContain("確認2");
    expect(html).toContain("続けて片付ける");
  });

  test("0件で白いカードを表示する", () => {
    const html = renderNow(0, 0);
    expect(html).toContain('class="calm"><b>0</b>');
    expect(html).toContain("あなたの番はありません");
    expect(html).not.toContain("続けて片付ける");
  });
});

describe("詳細から戻った時の位置保持（配線・ソース検査）", () => {
  test("タブごとのスクロール位置を記録し、切り替えで復元する", () => {
    expect(appSource).toContain("tabScrollPositionsRef");
    expect(appSource).toContain("currentTabForScrollRef");
    // subtask 1839：記録・復元の対象は window ではなくシェル側
    // コンテナ（[data-generated-space-root]）の scrollTop。
    // ヘルパーの単体検証は scrollRestore1839.test.ts が担う。
    expect(appSource).toContain("readPageScrollTop()");
    expect(appSource).toContain("writePageScrollTop(y)");
  });

  test("キューの行から URL で案件を開く", () => {
    expect(nowSource).toContain("openItem(row.id)");
    expect(appSource).toContain("openItem={openItem}");
    expect(appSource).toContain("const caseId = route.itemId;");
  });

  test("既読を含む報告一覧は新しい順で、本文は展開時に読む", () => {
    expect(appSource).toContain("reportSortMs(b) - reportSortMs(a)");
    expect(appSource).toContain("const rows = candidates.filter");
    expect(appSource).toContain("unread={reportIsUnread(item, lastSeenMs)}");
    expect(appSource).toContain("<LazyReportText item={item} />");
    expect(appSource).not.toContain("reportShowRead");
  });

  test("一覧から開いた案件の選択は URL が保持する", () => {
    expect(appSource).toContain("const caseId = route.itemId;");
    expect(appSource).toContain("onClick={() => openItem(item.id)}");
    expect(appSource).toContain("<BoardCase key={caseId} item={selectedCase}");
  });
});

describe("いまタブのショートカット", () => {
  test("ミニ行に作業中と新しい報告の数が出る", () => {
    const html = renderNow(3, 2);
    expect(html).toContain('class="mini"');
    expect(html).toContain("作業中<b>0</b>");
    expect(html).toContain("新しい報告<b>2</b>");
  });

  test("確認依頼のステッパーと報告一覧に進める", () => {
    expect(nowSource).toContain('openSheet("waiting")');
    expect(appSource).toContain('openReports={() => setView("past/reports")}');
    expect(appSource).toContain("initialExpandedIds={reportSheetInitialExpandedIds}");
  });

  test("作業中から絞り込みなしで作業中シートを開く", () => {
    expect(nowSource).toContain('onClick={() => openWork()}');
    expect(nowSource).toContain('openSheet("working")');
  });

  test("未読0件でも報告に進める", () => {
    expect(renderNow(0, 0)).toContain('<button type="button">新しい報告<b>0</b></button>');
  });
});

test("作業中シートは止まっている人を古い動きから並べる", () => {
  const base = { itemId: 1, title: "案件", summary: "作業", ago: "3時間前", progress: 0.5 };
  const html = renderNow(0, 0, {
    sheet: "working",
    work: [
      { ...base, name: "進行中", at: 50, stalled: false },
      { ...base, name: "停止が新しい", at: 100, stalled: true },
      { ...base, name: "停止が古い", at: 80, stalled: true },
    ],
  });
  expect(html.indexOf("停止が古い")).toBeLessThan(html.indexOf("停止が新しい"));
  expect(html.indexOf("停止が新しい")).toBeLessThan(html.indexOf("進行中"));
  expect(html.match(/声をかける/g)).toHaveLength(2);
});

test("並べ替え提案は「次にやる」の一覧の上に出て、今日の帯は24点", () => {
  const base = { person: "担当", status: "順番待ち", waiting: false, removable: true };
  const html = renderNow(0, 0, {
    queue: [
      { ...base, id: 1, rank: 1, title: "固定案件", locked: true },
      { ...base, id: 2, rank: 2, title: "次の案件", locked: false },
    ],
    proposal: { id: 1, title: "新しい案件", rank: 2, reason: "参照操作3件" },
  });
  expect(html).toContain("あなたが先に");
  // モックと同じ並び：見出し → 提案のカード → 一覧。
  const heading = html.indexOf('<div class="sec">次にやる');
  const proposal = html.indexOf('<div class="prop">');
  expect(proposal).toBeGreaterThan(heading);
  expect(proposal).toBeLessThan(html.indexOf('<ol class="queue">'));
  expect(html).toContain("<p>AI からの並べ替えの提案<small>「新しい案件」を2番へ。参照操作3件</small></p>");
  expect(html.indexOf("固定案件")).toBeLessThan(html.indexOf("次の案件"));
  expect(html.match(/--n:/g)).toHaveLength(24);
});
