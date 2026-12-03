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
//      【subtask 1828 で変更】0件の空状態（「ひろむの番はゼロ」）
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
import { InboxHome } from "./inbox/Home";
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
const homeSource = readFileSync(
  join(import.meta.dir, "inbox/Home.tsx"),
  "utf8",
);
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

function renderHome(props: {
  waitingCount: number;
  workingCount: number;
  unreadReportCount: number;
}): string {
  const noop = () => {};
  return renderToStaticMarkup(
    <InboxHome
      waitingCount={props.waitingCount}
      workingCount={props.workingCount}
      unreadReportCount={props.unreadReportCount}
      longestWaiting={null}
      onOpenWaiting={noop}
      onOpenReports={noop}
      onOpenReportsTab={noop}
      waitingHasDisplay={false}
      waitingSlot={null}
      liveSlot={null}
      queueSlot={null}
      sectionsSlot={null}
      onOpenList={noop}
      onOpenValidation={noop}
      onOpenPlans={noop}
      onOpenFiles={noop}
      totalReportCount={0}
      poolHeadSlot={null}
      queueCount={0}
      todayPlansSlot={null}
      poolSlot={null}
      todayReportsSlot={null}
      overlayOpen={false}
    />,
  );
}

describe("確認依頼の残件表示（段7-C-2）", () => {
  test("見出しに「残りN件」が出る", () => {
    const html = renderHome({
      waitingCount: 3,
      workingCount: 1,
      unreadReportCount: 2,
    });
    expect(html).toContain("残り3件");
    expect(html).not.toContain("ひろむの番はゼロ");
  });

  test("0件のときはセクションごと出ない（subtask 1828 で変更）", () => {
    const html = renderHome({
      waitingCount: 0,
      workingCount: 1,
      unreadReportCount: 0,
    });
    // 本人決定（2026-11-29）：0件では見出し＋空状態ごと出さない。
    expect(html).not.toContain('aria-label="確認依頼"');
    expect(html).not.toContain("確認依頼はありません");
    expect(html).not.toContain("ひろむの番はゼロ");
    expect(html).not.toContain("残り0件");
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

  test("キューの展開行は App で保持し NowNext へ渡す", () => {
    expect(appSource).toContain(
      "const [queueExpandedId, setQueueExpandedId]",
    );
    expect(appSource).toContain("expandedId={queueExpandedId}");
    expect(appSource).toContain(
      "onExpandedIdChange={setQueueExpandedId}",
    );
    // NowNext 内部に展開行の state は残っていない。
    expect(appSource).not.toContain(
      "const [expandedId, setExpandedId] = useState<number | null>(null);",
    );
  });

  test("報告の既読表示条件は App で保持し ReportsSection へ渡す", () => {
    expect(appSource).toContain(
      "const [reportShowRead, setReportShowRead] = useState(false);",
    );
    expect(appSource).toContain("showRead={reportShowRead}");
    expect(appSource).toContain(
      "onShowReadChange={setReportShowRead}",
    );
  });

  test("一覧の展開は ItemCard の制御 props で App が保持する", () => {
    expect(appSource).toContain(
      "const [listExpandedId, setListExpandedId]",
    );
    expect(appSource).toContain(
      "expandedOverride={listExpandedId === item.id}",
    );
    expect(appSource).toContain(
      "const expanded = expandedOverride ?? expandedLocal;",
    );
  });
});

describe("要約帯のショートカット化（配線・ソース検査）", () => {
  // 【subtask 1992 で移植時に更新】タブ集約T1で数字タップの行き先は
  // レールと同じ章ジャンプに統一された（確認依頼・報告（未読）は
  // 第1章、作業中は第2章へスクロール）。セルの移動は Home の内部で
  // 完結し、App 側のコールバックは第1章の「ほか n件を見る」
  // （確認タブ）と全文一覧シート（報告）が担う。
  // 【subtask 2034 で更新】報告（未読）セルだけ行き先が変わった：
  // 本人希望で、タップで全文一覧シートを直接開く（0件でも開く）。
  // 確認依頼・作業中の章スクロールは従来どおり。
  test("3セルの aria-label が描画される（移動先はラベルで決まる）", () => {
    const html = renderHome({
      waitingCount: 3,
      workingCount: 1,
      unreadReportCount: 2,
    });
    expect(html).toContain('aria-label="確認依頼 3件の章へ移動"');
    expect(html).toContain('aria-label="報告の一覧を開く（未読 2件）"');
    expect(html).toContain('aria-label="作業中の案件 1件の章へ移動"');
  });

  test("確認依頼の全件は確認タブへ、報告の全文一覧はシートで開く", () => {
    expect(appSource).toContain('onOpenWaiting={() => setTab("確認")}');
    // 【subtask 2246 で更新】報告の全文一覧シートを開く配線は
    // openReportsSheet に集約し、開くときに未読すべてを
    // initialExpandedIds へ渡す（item 293 のやり直し。subtask 2223
    // では最新の未読1件だけだった）。
    expect(appSource).toContain("onOpenReports={openReportsSheet}");
    expect(appSource).toContain(
      "unreadReportIds(reportItems, reportLastSeenMs)",
    );
    // 【subtask 2225 で追加】App が reportSheetFocusId を
    // ReportListSheet の initialExpandedId へ渡す配線も固定する
    // （ホームの報告行タップ経路。subtask 2246 で要約帯経路の
    // initialExpandedIds が追加されたが、行タップ経路の配線は
    // 変わらない）。全 App の実行時描画はこのハーネスでは行わない
    // ため、実行時の展開は reportSheetRuntime2225.test.tsx で
    // ReportListSheet 側から検証する。
    expect(appSource).toContain(
      "initialExpandedId={reportSheetFocusId}",
    );
    expect(appSource).toContain(
      "initialExpandedIds={reportSheetInitialExpandedIds}",
    );
  });

  test("帯セルは章へスクロールする（確認依頼は第1章、作業中は第2章）", () => {
    expect(homeSource).toContain(
      "onClick={() => scrollToSection(nowRef)}",
    );
    expect(homeSource).toContain(
      "onClick={() => scrollToSection(progressRef)}",
    );
    expect(homeSource).toContain(
      "ariaLabel={`作業中の案件 ${workingCount}件の章へ移動`}",
    );
  });

  test("報告セルは全文一覧シートを直接開き、0件でも無効化されない（subtask 2034）", () => {
    // 報告セルのブロック（case "reports" から次の case まで）に、
    // シートを開く配線があり、未読数による無効化が無いこと。
    const start = homeSource.indexOf('case "reports":');
    const end = homeSource.indexOf('case "working":', start);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const block = homeSource.slice(start, end);
    expect(block).toContain("onClick={onOpenReports}");
    expect(block).not.toContain("disabled");
    expect(block).not.toContain("scrollToSection");
  });
});
