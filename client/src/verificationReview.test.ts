// item 181 subtask 965（2026-11-23、Codex先生への相談6）：
// 検証タブ「確認・修正」欄の対象抽出。受け入れ条件は次のとおり。
// ① 案件の完了確認：サブタスク全完了・案件未完了のものだけが出る
//    （完了済み・未完了サブタスクあり・サブタスクなしは出ない）
// ② 常設ミッションは完了確認に出ない（完了条件が残数0のため）
// ③ 転職活動カテゴリはどちらの一覧にも出ない
// ④ 失敗原因の記録待ち：原因未記録（null）のものだけが出る。
//    「不明」と記録済みのものは出ない（相談6の「溜めないための
//    扱い」より。旧ルールでは未記録扱いだった点の変更）
// ⑤ 失敗原因の記録待ちは失敗日時の新しい順に並ぶ
// ⑥（subtask 1178、subtask 965 の完成品レビュー指摘1の修正）
//    「確認・修正」欄の表示は、表示中の2一覧の件数で決まる。
//    「その他の確認」の件数では欄は残らない（独立した欄）。
//    「継続する」で隠したものが残る間は、再表示の案内のため欄は残る
// ⑦（同じく指摘2の修正）同じ行の「完了にする」と「次の作業を追加」
//    は保存操作として相互に無効化され、保存後の一覧の再取得まで待つ
// ⑧（item 181 subtask 1180、再レビュー指摘の修正）保存ロックは親で
//    案件IDごとに持ち、再取得の失敗ではロックを解かず「一覧を再取得」
//    を出す。タブ切替相当のアンマウント・再マウントでもロックは残る
// ⑨（item 181 subtask 1182、再々レビュー指摘の修正）保存直後に
//    オフラインになると再取得が paused になり、invalidateQueries
//    の Promise は成功を待たずに解決する。解除条件は「対象の
//    listSummary が実際に成功し、dataUpdatedAt が保存前より進んだ
//    こと」だけにする。paused の間はロックを立てたまま待ち、再接続
//    後の取得成功まで両ボタンは無効のまま
// ⑪（item 181 subtask 1190、再々々々々レビュー（5回目）指摘の修正）
//    監視は対象キーと準備中フラグを持つ。判定は対象キーの状態だけ
//    で行い、準備（キャンセルと基準値の設定）が終わるまでは判定
//    しない。付け替えは末尾（reportSeenMs）以外が同じキー同士だけ
//    で、実データ⇔デモでは付け替えない（実データの保存ロックは
//    実データの取得だけで解除する）。付け替え先が取得中なら、行の
//    paused も解除する
// ⑭（item 181 subtask 1201、subtask 965 の8回目レビュー指摘
//    （中2件・軽微2の残り）の修正）監視は準備完了時点の取得連番
//    の境界（minSettleFetchSeq）を持ち、境界より後に始まった
//    取得の成否だけで監視を終える。準備開始前に始まった取得は、
//    準備完了後に成功してもロックを解けない。準備の最中に始
//    まった取得（準備自身の invalidate 由来を含む）も解けない。
//    境界より後に始まった取得の成功で初めて解ける。⑬の
//    「準備の前後で取得開始回数を比べ、準備自身の分を超えたら
//    準備をやり直す」方式は、「準備自身が始める取得は0回または
//    1回」という仕様保証のない前提に依存していたため置き換えた
// ⑮（item 181 subtask 1207、subtask 965 の9回目レビュー指摘
//    （中2件）の修正）中1：境界は準備の完了時点で取るため、
//    準備自身が始めた再取得の成否は必ず判定から外れ、そのまま
//    では監視が完結しない。境界の確定直後に、解除判定に使える
//    再取得を処理自身が明示的に1回開始する
//    （startCompletionRefreshSettleFetch。開始側・付け替え側の
//    両方）。ポーリングやテスト側の追加の再取得に頼らず、その
//    取得の成功でロックが解け、失敗で「一覧を再取得」の案内が
//    出る。中2：監視の対象キーは保存元の種別（demo/real）で
//    決める（completionRefreshWatchKey）。実データで保存を
//    開始し応答前にデモ表示へ切り替えても、監視は実データキー
//    で作られ、実データの取得成功で解ける。逆方向も同じ
// ⑯（item 181 subtask 1215、subtask 965 の10回目レビュー指摘
//    （中1件・軽微1件）の修正）中：reportSeenMs が変わると
//    存在しない保存元キーを監視してしまう。実データ保存の応答
//    待ち中にデモへ切り替え、デモ表示のまま報告タブを離れると
//    reportSeenMs が進み、その後に実データ応答が届くと
//    「現在の reportSeenMs＋real」のキーを監視するが、そのキー
//    はキャッシュに無く再取得が始まらない。対策：開始時に
//    対象クエリが無ければ保存元の queryFn で明示的に作成する
//    （createCompletionRefreshSettleFetchStarter）。軽微：
//    開始側と付け替え側をまたぐ再取得開始は、キー単位の共通
//    処理（同じスターター）で管理し、進行中の開始は共有する。
//    発行済みの取得は共有せず、新しい境界には新しい取得を
//    開始する
// ⑰（item 181 subtask 1223、subtask 965 の11回目レビュー指摘
//    （中1件・軽微1件）の修正）中：未作成キーの分岐の
//    fetchQuery の拒否が未処理の Promise 拒否になっていた。
//    成否判定はキャッシュ購読に任せたまま、拒否をその場で
//    捕捉する。失敗しても未処理の拒否を出さず、再取得案内
//    （refresh-failure）へ進む。軽微：共有エントリが取得の
//    発行後も task.finally() まで残り、発行済みの取得の連番が
//    新しい境界以下でも共有されてしまっていた。共有は発行前の
//    開始処理だけにし、発行済みなら実際の取得連番が呼び出し側
//    の境界を超える場合に限る（連番は発行時点＝キャッシュへの
//    'fetch' 通知時点で記録する）
// ⑱（item 181 subtask 1230、subtask 965 の12回目レビュー指摘
//    （軽微1件）の修正）未作成キーでは、fetchQuery が同期的
//    に fetch 通知を出した後にエントリが登録されていたため、
//    通知時点では issuedFetchSeq が null のままになり、発行
//    済みの取得を「未発行」として共有してしまっていた。エン
//    トリを取得処理の実行前に登録し、未作成キーでも最初の
//    fetch 通知で連番を記録できるようにする
import { describe, expect, test } from "bun:test";
// QueryClient 本体は @tanstack/query-core 側の実クラス（react-query は
// 再輸出しているだけ）。テストでは分離したクライアントが要るため、
// 稼働版のプラットフォーム検証（クライアントコードでの QueryClient
// 生成禁止）に触れないよう別名で取り込む。型は QueryClient のまま使う。
import {
  QueryClient as QueryClientImpl,
  QueryObserver,
  type QueryClient,
} from "@tanstack/query-core";
import {
  beginCompletionRefresh,
  beginCompletionRefreshWatch,
  completionRefreshWatchKey,
  completionReviewCopyText,
  completionReviewTargets,
  createCompletionRefreshSettleFetchStarter,
  completionRowButtonDisabled,
  createSummaryFetchCounter,
  EMPTY_COMPLETION_ROW_LOCK,
  failureCauseReviewCopyText,
  failureCauseReviewTargets,
  fetchSettlesWatch,
  isRetargetableSummaryKey,
  nextCompletionRefreshWatch,
  nextCompletionRowLock,
  refreshOutcomeForSummary,
  retargetCompletionRefreshWatch,
  shouldAutoOpenVerificationGroup,
  verificationGroupCount,
  verificationGroupDefaultOpen,
  startCompletionRefreshSettleFetch,
  summaryQueryKeysEqual,
  updateCompletionRowLocks,
  type CompletionRefreshWatch,
  type CompletionRowLock,
  type SummaryQueryRefreshState,
  type VerificationReviewItem,
} from "./verificationReview";

const sub = (
  overrides: Partial<{
    id: number;
    title: string;
    done: boolean;
    first_pass: boolean | null;
    failure_cause: string | null;
    end_at: string | null;
    updated_at: string;
  }>,
) => ({
  id: 1,
  title: "サブタスク",
  done: true,
  first_pass: null as boolean | null,
  failure_cause: null as string | null,
  end_at: "2026-11-20T10:00:00",
  updated_at: "2026-11-20T10:00:00",
  ...overrides,
});

const item = (
  overrides: Partial<VerificationReviewItem> & { id: number },
): VerificationReviewItem => ({
  title: "案件",
  category: "ボード・運用",
  status: null,
  isPermanentMission: false,
  subtasks: [],
  ...overrides,
});

describe("completionReviewTargets", () => {
  test("① サブタスク全完了・案件未完了のものが出て、完了数が出る", () => {
    const targets = completionReviewTargets([
      item({
        id: 1,
        subtasks: [sub({ id: 11 }), sub({ id: 12 })],
      }),
    ]);
    expect(targets).toHaveLength(1);
    expect(targets[0]?.item.id).toBe(1);
    expect(targets[0]?.doneCount).toBe(2);
    expect(targets[0]?.totalCount).toBe(2);
  });

  test("① 完了済みの案件・未完了サブタスクあり・サブタスクなしは出ない", () => {
    const targets = completionReviewTargets([
      item({ id: 1, status: "完了", subtasks: [sub({ id: 11 })] }),
      item({
        id: 2,
        subtasks: [sub({ id: 21 }), sub({ id: 22, done: false })],
      }),
      item({ id: 3, subtasks: [] }),
    ]);
    expect(targets).toHaveLength(0);
  });

  test("① 対応待ち・結果待ちの案件も出る（状態は表示で区別する）", () => {
    const targets = completionReviewTargets([
      item({ id: 1, status: "対応待ち", subtasks: [sub({ id: 11 })] }),
      item({ id: 2, status: "結果待ち", subtasks: [sub({ id: 21 })] }),
    ]);
    expect(targets.map((t) => t.item.id)).toEqual([1, 2]);
  });

  test("② 常設ミッションはサブタスク全完了でも出ない", () => {
    const targets = completionReviewTargets([
      item({ id: 1, isPermanentMission: true, subtasks: [sub({ id: 11 })] }),
    ]);
    expect(targets).toHaveLength(0);
  });

  test("③ 転職活動カテゴリは出ない", () => {
    const targets = completionReviewTargets([
      item({ id: 1, category: "転職活動", subtasks: [sub({ id: 11 })] }),
    ]);
    expect(targets).toHaveLength(0);
  });
});

describe("failureCauseReviewTargets", () => {
  test("④ 初回失敗・完了済み・原因 null のものだけが出る", () => {
    const targets = failureCauseReviewTargets([
      item({
        id: 1,
        subtasks: [
          sub({ id: 11, first_pass: false, failure_cause: null }),
          // 初回成功は対象外
          sub({ id: 12, first_pass: true, failure_cause: null }),
          // 原因の記録なし・初回成否の記録なしも対象外
          sub({ id: 13, first_pass: null, failure_cause: null }),
          // 原因の記録ありは対象外
          sub({ id: 14, first_pass: false, failure_cause: "外部ツールの挙動" }),
          // 未完了は対象外
          sub({ id: 15, done: false, first_pass: false, failure_cause: null }),
        ],
      }),
    ]);
    expect(targets.map((t) => t.sub.id)).toEqual([11]);
  });

  test("④ 「不明」と記録済みのものは記録待ちから外れる", () => {
    const targets = failureCauseReviewTargets([
      item({
        id: 1,
        subtasks: [sub({ id: 11, first_pass: false, failure_cause: "不明" })],
      }),
    ]);
    expect(targets).toHaveLength(0);
  });

  test("③ 転職活動カテゴリは出ない", () => {
    const targets = failureCauseReviewTargets([
      item({
        id: 1,
        category: "転職活動",
        subtasks: [sub({ id: 11, first_pass: false, failure_cause: null })],
      }),
    ]);
    expect(targets).toHaveLength(0);
  });

  test("⑤ 失敗日時の新しい順に並ぶ（終了日時が無ければ更新日時で比べる）", () => {
    const targets = failureCauseReviewTargets([
      item({
        id: 1,
        subtasks: [
          sub({ id: 11, first_pass: false, end_at: "2026-11-17T08:35:00" }),
          sub({ id: 12, first_pass: false, end_at: "2026-11-18T19:40:00" }),
          sub({
            id: 13,
            first_pass: false,
            end_at: null,
            updated_at: "2026-11-19T09:00:00",
          }),
        ],
      }),
    ]);
    expect(targets.map((t) => t.sub.id)).toEqual([13, 12, 11]);
  });
});

describe("reviewRowCopyText", () => {
  test("完了確認の行は、表示している案件名・完了数・現在状態をそのまま写す", () => {
    expect(
      completionReviewCopyText(
        { item: item({ id: 1, title: "案件A" }), doneCount: 3, totalCount: 3 },
        "対応待ち",
      ),
    ).toBe(
      [
        "【確認お願い】進捗ボードの案件の完了を確認してほしい",
        "■ 案件A",
        "サブタスク：3/3 完了",
        "現在：対応待ち",
      ].join("\n"),
    );
  });

  test("失敗原因の記録待ちの行は、表示しているサブタスク名・案件名・失敗日時をそのまま写す", () => {
    expect(
      failureCauseReviewCopyText(
        {
          item: item({ id: 1, title: "案件B" }),
          sub: sub({ id: 11, title: "サブタスクB" }),
        },
        "11/20 10:00",
      ),
    ).toBe(
      [
        "【確認お願い】進捗ボードの失敗原因を記録してほしい",
        "■ サブタスクB",
        "案件：案件B",
        "失敗日時：11/20 10:00",
      ].join("\n"),
    );
  });

  test("失敗日時が取れない時は「日時不明」が入る（呼び出し側で渡す表示）", () => {
    expect(
      failureCauseReviewCopyText(
        {
          item: item({ id: 1, title: "案件C" }),
          sub: sub({ id: 12, title: "サブタスクC" }),
        },
        "日時不明",
      ),
    ).toContain("失敗日時：日時不明");
  });
});

describe("verificationGroupDefaultOpen", () => {
  test("タブ集約T3：完了確認レビューだけがデフォルトで開く（対象がある時）", () => {
    expect(verificationGroupDefaultOpen("completion", 1)).toBe(true);
    expect(verificationGroupDefaultOpen("now", 1)).toBe(false);
    expect(verificationGroupDefaultOpen("failure", 1)).toBe(false);
    expect(verificationGroupDefaultOpen("history", 1)).toBe(false);
  });

  test("タブ集約T3：完了確認の対象が0件なら完了確認レビューも閉じる", () => {
    expect(verificationGroupDefaultOpen("completion", 0)).toBe(false);
  });

  test("タブ集約T3：隠したものが残る間も開く（隠す前の件数で決める）", () => {
    expect(verificationGroupDefaultOpen("completion", 2)).toBe(true);
  });
});

// AI Studioレビュー・中④の修正（subtask 1985）：集計グラフ入りの
// グループは0件のときに「0件」と出さない。完了確認レビューは一覧
// だけが中身なので0件も出す。
describe("verificationGroupCount", () => {
  test("集計グラフ入りのグループは0件のとき件数を出さない", () => {
    expect(verificationGroupCount(0, false)).toBeUndefined();
  });

  test("集計グラフ入りのグループも対象があれば件数を出す", () => {
    expect(verificationGroupCount(3, false)).toBe(3);
  });

  test("完了確認レビューは0件でも件数を出す", () => {
    expect(verificationGroupCount(0, true)).toBe(0);
    expect(verificationGroupCount(2, true)).toBe(2);
  });
});

// AI Studioレビュー・中④の修正（subtask 1985）：ポーリングで対象が
// 増えて defaultOpen が false→true に変わった回だけ自動で開く。
describe("shouldAutoOpenVerificationGroup", () => {
  test("false→true の遷移だけ開く", () => {
    expect(shouldAutoOpenVerificationGroup(false, true)).toBe(true);
  });

  test("true のままでは開き直さない（手で閉じたままにできる）", () => {
    expect(shouldAutoOpenVerificationGroup(true, true)).toBe(false);
  });

  test("対象が無くなっても開かない", () => {
    expect(shouldAutoOpenVerificationGroup(true, false)).toBe(false);
    expect(shouldAutoOpenVerificationGroup(false, false)).toBe(false);
  });
});

describe("completionRowButtonDisabled", () => {
  const base = {
    demoMode: false,
    completePending: false,
    addPending: false,
    refreshing: false,
    addTitleEmpty: false,
  };

  test("⑦ 平時は何も無効化されない（タイトルあり）", () => {
    const d = completionRowButtonDisabled(base);
    expect(d).toEqual({
      complete: false,
      addToggle: false,
      addSubmit: false,
      continue: false,
    });
  });

  test("⑦ 「完了にする」の保存中は「追加する」も「継続する」も押せない", () => {
    const d = completionRowButtonDisabled({ ...base, completePending: true });
    expect(d.complete).toBe(true);
    expect(d.addToggle).toBe(true);
    expect(d.addSubmit).toBe(true);
    expect(d.continue).toBe(true);
  });

  test("⑦ 「次の作業を追加」の保存中は「完了にする」も押せない（並行保存が起きない）", () => {
    const d = completionRowButtonDisabled({ ...base, addPending: true });
    expect(d.complete).toBe(true);
    expect(d.addToggle).toBe(true);
    expect(d.addSubmit).toBe(true);
    expect(d.continue).toBe(true);
  });

  test("⑦ 保存が成功しても、一覧の再取得が終わるまでは両方とも押せないまま", () => {
    const d = completionRowButtonDisabled({ ...base, refreshing: true });
    expect(d.complete).toBe(true);
    expect(d.addToggle).toBe(true);
    expect(d.addSubmit).toBe(true);
    expect(d.continue).toBe(true);
  });

  test("⑦ タイトルが空の時だけ「追加する」が無効で、「完了にする」は押せる", () => {
    const d = completionRowButtonDisabled({ ...base, addTitleEmpty: true });
    expect(d.addSubmit).toBe(true);
    expect(d.complete).toBe(false);
    expect(d.addToggle).toBe(false);
    expect(d.continue).toBe(false);
  });

  test("⑦ デモモードでは保存ボタンが無効だが、「継続する」は従来どおり押せる", () => {
    const d = completionRowButtonDisabled({ ...base, demoMode: true });
    expect(d.complete).toBe(true);
    expect(d.addToggle).toBe(true);
    expect(d.addSubmit).toBe(true);
    expect(d.continue).toBe(false);
  });
});

describe("nextCompletionRowLock", () => {
  test("⑧ 保存開始で saving が立ち、保存成功で refreshing へ移る", () => {
    const saving = nextCompletionRowLock(
      EMPTY_COMPLETION_ROW_LOCK,
      "save-start",
    );
    expect(saving).toEqual({
      saving: true,
      refreshing: false,
      refreshFailed: false, paused: false,
    });
    const refreshing = nextCompletionRowLock(saving, "save-success");
    expect(refreshing).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: false, paused: false,
    });
  });

  test("⑧ 保存が失敗したらロックは空になる（一覧は変わらないため）", () => {
    const lock = nextCompletionRowLock(
      { saving: true, refreshing: false, refreshFailed: false, paused: false },
      "save-error",
    );
    expect(lock).toEqual(EMPTY_COMPLETION_ROW_LOCK);
  });

  test("⑧ 再取得に失敗してもロックは残り、失敗フラグが立つ", () => {
    const lock = nextCompletionRowLock(
      { saving: false, refreshing: true, refreshFailed: false, paused: false },
      "refresh-failure",
    );
    expect(lock).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: true, paused: false,
    });
    // 失敗した再取得の再試行では、失敗フラグは成否で付け直す。
    const retrying = nextCompletionRowLock(lock, "refresh-start");
    expect(retrying).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: false, paused: false,
    });
  });

  test("⑧ 再取得の成功で初めてロックが解ける", () => {
    const lock = nextCompletionRowLock(
      { saving: false, refreshing: true, refreshFailed: true, paused: false },
      "refresh-success",
    );
    expect(lock).toEqual(EMPTY_COMPLETION_ROW_LOCK);
  });

  test("⑧ 遅れて届いた再取得の失敗は、ロックが既に解けていれば立て直さない", () => {
    // 保存直後の再取得と再マウント時の再確認が並走し、先に成功した
    // 方がロックを解いた後に、遅れた方の失敗が届いた場合。一覧は
    // 最新のため、古い行で保存を止めるロックを復活させない。
    const lock = nextCompletionRowLock(
      EMPTY_COMPLETION_ROW_LOCK,
      "refresh-failure",
    );
    expect(lock).toEqual(EMPTY_COMPLETION_ROW_LOCK);
  });
});

describe("updateCompletionRowLocks", () => {
  test("⑧ 案件ごとに独立し、他の案件のロックに影響しない", () => {
    let locks: Record<number, CompletionRowLock> = {};
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    locks = updateCompletionRowLocks(locks, 8, "save-start");
    locks = updateCompletionRowLocks(locks, 7, "save-success");
    expect(locks[7]).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: false, paused: false,
    });
    expect(locks[8]).toEqual({
      saving: true,
      refreshing: false,
      refreshFailed: false, paused: false,
    });
  });

  test("⑧ ロックが空になった案件の行は表から取り除かれる", () => {
    let locks: Record<number, CompletionRowLock> = {};
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    locks = updateCompletionRowLocks(locks, 7, "save-error");
    expect(7 in locks).toBe(false);
    expect(locks).toEqual({});
  });

  test("⑧ タブ切替相当：行が作り直されても親のロック表は残り、同じ行の保存ボタンは押せない", () => {
    let locks: Record<number, CompletionRowLock> = {};
    // 「次の作業を追加」を押して保存が始まる（行の useMutation が
    // pending になるのと同時に、親のロック表へ save-start が入る）。
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    // 検証タブを離れて戻る：行はアンマウントされ、作り直された行の
    // useMutation は初期状態（isPending は false）に戻るが、親の
    // ロック表は同じものを読む。呼び出し側は親の saving を pending
    // へ混ぜるため、保存ボタンは押せないままになる。
    const remountedLock = locks[7] ?? EMPTY_COMPLETION_ROW_LOCK;
    expect(remountedLock.saving).toBe(true);
    const d = completionRowButtonDisabled({
      demoMode: false,
      completePending: remountedLock.saving,
      addPending: remountedLock.saving,
      refreshing: remountedLock.refreshing,
      addTitleEmpty: false,
    });
    expect(d.complete).toBe(true);
    expect(d.addToggle).toBe(true);
    expect(d.addSubmit).toBe(true);
    expect(d.continue).toBe(true);
  });

  test("⑧ タブ切替相当：保存の応答後に行が戻っても、再取得が終わるまでロックは残る", () => {
    let locks: Record<number, CompletionRowLock> = {};
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    // 行が無い間に保存が成功する（Mutation の onSuccess は行の有無に
    // かかわらず発火し、親のロックが refreshing へ移る）。
    locks = updateCompletionRowLocks(locks, 7, "save-success");
    const remountedLock = locks[7] ?? EMPTY_COMPLETION_ROW_LOCK;
    expect(remountedLock).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: false, paused: false,
    });
    const d = completionRowButtonDisabled({
      demoMode: false,
      completePending: false,
      addPending: false,
      refreshing: remountedLock.refreshing,
      addTitleEmpty: false,
    });
    expect(d.complete).toBe(true);
    expect(d.addSubmit).toBe(true);
  });

  test("⑧ 再取得に失敗したらロックは残り、成功するまで解除されない", () => {
    let locks: Record<number, CompletionRowLock> = {};
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    locks = updateCompletionRowLocks(locks, 7, "save-success");
    // 一覧の再取得に失敗する：ロックは立てたまま、失敗フラグが立つ。
    locks = updateCompletionRowLocks(locks, 7, "refresh-failure");
    const staleLock = locks[7] ?? EMPTY_COMPLETION_ROW_LOCK;
    expect(staleLock.refreshFailed).toBe(true);
    const d = completionRowButtonDisabled({
      demoMode: false,
      completePending: false,
      addPending: false,
      refreshing: staleLock.refreshing,
      addTitleEmpty: false,
    });
    expect(d.complete).toBe(true);
    expect(d.addSubmit).toBe(true);
    // 「一覧を再取得」が成功して初めて解除される。
    locks = updateCompletionRowLocks(locks, 7, "refresh-success");
    expect(7 in locks).toBe(false);
  });
});

describe("refreshOutcomeForSummary", () => {
  const state = (
    overrides: Partial<SummaryQueryRefreshState>,
  ): SummaryQueryRefreshState => ({
    fetchStatus: "idle",
    status: "success",
    dataUpdatedAt: 1000,
    ...overrides,
  });

  test("⑨ 一時停止（paused）は成功でも失敗でもない：待つ", () => {
    expect(
      refreshOutcomeForSummary(1000, state({ fetchStatus: "paused" })),
    ).toBe("waiting");
    // dataUpdatedAt が進んでいても、paused の間は取得が完了して
    // いないため成功としない。
    expect(
      refreshOutcomeForSummary(
        1000,
        state({ fetchStatus: "paused", dataUpdatedAt: 2000 }),
      ),
    ).toBe("waiting");
  });

  test("⑨ 取得中（fetching）は成否が決まるまで待つ", () => {
    expect(
      refreshOutcomeForSummary(1000, state({ fetchStatus: "fetching" })),
    ).toBe("waiting");
    // リトライ中（エラー付きで fetching）も失敗としない。
    expect(
      refreshOutcomeForSummary(
        1000,
        state({ fetchStatus: "fetching", status: "error" }),
      ),
    ).toBe("waiting");
  });

  test("⑨ 取得が終わってエラーなら失敗", () => {
    expect(
      refreshOutcomeForSummary(1000, state({ status: "error" })),
    ).toBe("failure");
  });

  test("⑨ 成功は dataUpdatedAt が保存前より進んだものだけ", () => {
    expect(
      refreshOutcomeForSummary(1000, state({ dataUpdatedAt: 1001 })),
    ).toBe("success");
    // 進んでいない成功は、保存前に始まった取得が遅れて届いたもの。
    expect(
      refreshOutcomeForSummary(1000, state({ dataUpdatedAt: 1000 })),
    ).toBe("waiting");
    expect(
      refreshOutcomeForSummary(1000, state({ dataUpdatedAt: 999 })),
    ).toBe("waiting");
  });

  test("⑨ クエリがキャッシュに無い（取得が始まっていない）時は待つ", () => {
    expect(refreshOutcomeForSummary(1000, undefined)).toBe("waiting");
  });

  test("⑨ 保存直後のオフライン〜再接続のシナリオ：取得成功まで両ボタンは無効のまま", () => {
    let locks: Record<number, CompletionRowLock> = {};
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    locks = updateCompletionRowLocks(locks, 7, "save-success");
    // 保存成功直後にオフラインになり、再取得が paused になる。
    // invalidateQueries の Promise が解決しても、成功とはしない。
    expect(
      refreshOutcomeForSummary(1000, state({ fetchStatus: "paused" })),
    ).toBe("waiting");
    locks = updateCompletionRowLocks(locks, 7, "refresh-paused");
    const pausedLock = locks[7] ?? EMPTY_COMPLETION_ROW_LOCK;
    expect(pausedLock).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: false,
      paused: true,
    });
    const disabledWhilePaused = completionRowButtonDisabled({
      demoMode: false,
      completePending: false,
      addPending: false,
      refreshing: pausedLock.refreshing,
      addTitleEmpty: false,
    });
    expect(disabledWhilePaused.complete).toBe(true);
    expect(disabledWhilePaused.addSubmit).toBe(true);
    // 再接続したが取得はまだ終わっていない（fetching）。
    expect(
      refreshOutcomeForSummary(1000, state({ fetchStatus: "fetching" })),
    ).toBe("waiting");
    // 再接続後の取得が成功し、新しい一覧が反映された。
    expect(
      refreshOutcomeForSummary(1000, state({ dataUpdatedAt: 2000 })),
    ).toBe("success");
    locks = updateCompletionRowLocks(locks, 7, "refresh-success");
    expect(7 in locks).toBe(false);
    const enabled = completionRowButtonDisabled({
      demoMode: false,
      completePending: false,
      addPending: false,
      refreshing: false,
      addTitleEmpty: false,
    });
    expect(enabled.complete).toBe(false);
    expect(enabled.addSubmit).toBe(false);
  });
});

describe("nextCompletionRowLock（refresh-paused）", () => {
  test("⑨ 一時停止の間はロックを立てたまま待つ", () => {
    const lock = nextCompletionRowLock(
      { saving: false, refreshing: true, refreshFailed: false, paused: false },
      "refresh-paused",
    );
    expect(lock).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: false,
      paused: true,
    });
  });

  test("⑨ 遅れて届いた一時停止は、ロックが既に解けていれば立て直さない", () => {
    const lock = nextCompletionRowLock(
      EMPTY_COMPLETION_ROW_LOCK,
      "refresh-paused",
    );
    expect(lock).toEqual(EMPTY_COMPLETION_ROW_LOCK);
  });
});

describe("nextCompletionRowLock（paused 表示）", () => {
  test("⑩ 再取得の開始・失敗・成功で paused は下りる", () => {
    const pausedLock: CompletionRowLock = {
      saving: false,
      refreshing: true,
      refreshFailed: false,
      paused: true,
    };
    // 「一覧を再取得」では、失敗フラグと一緒に paused も付け直す。
    expect(nextCompletionRowLock(pausedLock, "refresh-start")).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: false,
      paused: false,
    });
    // 失敗は一時停止ではないため、失敗の案内を出す（paused は下りる）。
    expect(nextCompletionRowLock(pausedLock, "refresh-failure")).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: true,
      paused: false,
    });
    expect(nextCompletionRowLock(pausedLock, "refresh-success")).toEqual(
      EMPTY_COMPLETION_ROW_LOCK,
    );
  });

  test("⑩ 取得が再開したら paused だけが下り、ロックは立ったまま（subtask 1187、軽微な表示修正）", () => {
    const pausedLock: CompletionRowLock = {
      saving: false,
      refreshing: true,
      refreshFailed: false,
      paused: true,
    };
    expect(nextCompletionRowLock(pausedLock, "refresh-resumed")).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: false,
      paused: false,
    });
    // 失敗フラグが立っている時は、そのまま残す。
    expect(
      nextCompletionRowLock(
        { ...pausedLock, refreshFailed: true },
        "refresh-resumed",
      ),
    ).toEqual({
      saving: false,
      refreshing: true,
      refreshFailed: true,
      paused: false,
    });
    // ロックが既に解けていれば、立て直さない。
    expect(
      nextCompletionRowLock(EMPTY_COMPLETION_ROW_LOCK, "refresh-resumed"),
    ).toEqual(EMPTY_COMPLETION_ROW_LOCK);
  });

  test("⑩ paused のロックは表に残り、空になるまで取り除かれない", () => {
    let locks: Record<number, CompletionRowLock> = {};
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    locks = updateCompletionRowLocks(locks, 7, "save-success");
    locks = updateCompletionRowLocks(locks, 7, "refresh-paused");
    expect(7 in locks).toBe(true);
    expect(locks[7]?.paused).toBe(true);
    locks = updateCompletionRowLocks(locks, 7, "refresh-success");
    expect(7 in locks).toBe(false);
  });
});

describe("nextCompletionRefreshWatch", () => {
  const KEY = ["items", "real", 1000] as const;
  const state = (
    overrides: Partial<SummaryQueryRefreshState>,
  ): SummaryQueryRefreshState => ({
    fetchStatus: "idle",
    status: "success",
    dataUpdatedAt: 1000,
    ...overrides,
  });
  const watch = (
    overrides: Partial<CompletionRefreshWatch> = {},
  ): CompletionRefreshWatch => ({
    queryKey: KEY,
    ready: true,
    prevUpdatedAt: 1000,
    minSettleFetchSeq: 0,
    pausedNotified: false,
    ...overrides,
  });

  test("⑩ 保存後に始まった取得の成功で監視は終わり、ロックを解く", () => {
    const result = nextCompletionRefreshWatch(
      watch(),
      state({ dataUpdatedAt: 1001 }),
    );
    expect(result.watch).toBeNull();
    expect(result.lockEvent).toBe("refresh-success");
  });

  test("⑩ 取得が終わってエラーなら監視は終わり、失敗フラグを立てる", () => {
    const result = nextCompletionRefreshWatch(
      watch(),
      state({ status: "error" }),
    );
    expect(result.watch).toBeNull();
    expect(result.lockEvent).toBe("refresh-failure");
  });

  test("⑩ 一時停止は初めてだけ refresh-paused を送り、2回目以降は送らない", () => {
    const first = nextCompletionRefreshWatch(
      watch(),
      state({ fetchStatus: "paused" }),
    );
    expect(first.lockEvent).toBe("refresh-paused");
    expect(first.watch).toEqual(watch({ pausedNotified: true }));
    const second = nextCompletionRefreshWatch(
      first.watch ?? watch(),
      state({ fetchStatus: "paused" }),
    );
    expect(second.lockEvent).toBeNull();
    expect(second.watch).toEqual(watch({ pausedNotified: true }));
  });

  test("⑩ 取得が再開したら通知旗が下り、行の paused も解除する（subtask 1187、軽微な表示修正）", () => {
    const resumed = nextCompletionRefreshWatch(
      watch({ pausedNotified: true }),
      state({ fetchStatus: "fetching" }),
    );
    expect(resumed.lockEvent).toBe("refresh-resumed");
    expect(resumed.watch).toEqual(watch());
  });

  test("⑩ 取得が再開していない状態では旗だけ下ろし、イベントは送らない", () => {
    const resumed = nextCompletionRefreshWatch(
      watch({ pausedNotified: true }),
      state({ fetchStatus: "idle" }),
    );
    expect(resumed.lockEvent).toBeNull();
    expect(resumed.watch).toEqual(watch());
  });

  test("⑩ 取得中・進んでいない成功・クエリ無しは待つ（監視は続く）", () => {
    expect(
      nextCompletionRefreshWatch(watch(), state({ fetchStatus: "fetching" }))
        .lockEvent,
    ).toBeNull();
    expect(
      nextCompletionRefreshWatch(watch(), state({ dataUpdatedAt: 1000 }))
        .lockEvent,
    ).toBeNull();
    expect(nextCompletionRefreshWatch(watch(), undefined).lockEvent).toBeNull();
    expect(nextCompletionRefreshWatch(watch(), undefined).watch).toEqual(
      watch(),
    );
  });

  test("⑪ 準備中の監視は、成功・失敗どちらの状態でも判定しない（subtask 1190、5回目レビュー指摘の中）", () => {
    // 付け替えや開始の準備（対象キーのキャンセルと基準値の設定）が
    // 終わるまでは、たとえ対象キーの dataUpdatedAt が進んだ成功が
    // 見えていても、それが保存後に始まった取得かどうか決められない。
    const preparing = beginCompletionRefreshWatch(KEY);
    expect(preparing.ready).toBe(false);
    expect(preparing.queryKey).toEqual(KEY);
    const success = nextCompletionRefreshWatch(
      preparing,
      state({ dataUpdatedAt: 2000 }),
    );
    expect(success.lockEvent).toBeNull();
    expect(success.watch).toEqual(preparing);
    const failure = nextCompletionRefreshWatch(
      preparing,
      state({ status: "error", dataUpdatedAt: 2000 }),
    );
    expect(failure.lockEvent).toBeNull();
    expect(failure.watch).toEqual(preparing);
    const paused = nextCompletionRefreshWatch(
      preparing,
      state({ fetchStatus: "paused" }),
    );
    expect(paused.lockEvent).toBeNull();
    expect(paused.watch).toEqual(preparing);
  });
});

describe("retargetCompletionRefreshWatch", () => {
  const NEW_KEY = ["items", "real", 2000] as const;

  test("⑩ 付け替えが終わったら、新しいキーを対象に準備完了の監視になる", () => {
    const result = retargetCompletionRefreshWatch({
      queryKey: NEW_KEY,
      newKeyDataUpdatedAt: 1500,
      newKeyFetchSeqBoundary: 4,
      newKeyFetchStatus: "idle",
      wasPausedNotified: false,
    });
    expect(result.watch).toEqual({
      queryKey: NEW_KEY,
      ready: true,
      prevUpdatedAt: 1500,
      minSettleFetchSeq: 4,
      pausedNotified: false,
    });
    expect(result.lockEvent).toBeNull();
  });

  test("⑪ 一時停止の説明を送った後に付け替え先が取得中なら、行の paused も解除する（subtask 1190、軽微）", () => {
    const result = retargetCompletionRefreshWatch({
      queryKey: NEW_KEY,
      newKeyDataUpdatedAt: 1500,
      newKeyFetchSeqBoundary: 0,
      newKeyFetchStatus: "fetching",
      wasPausedNotified: true,
    });
    expect(result.lockEvent).toBe("refresh-resumed");
    // 監視自体は新しいキーで準備完了になり、通知旗は下りている。
    expect(result.watch.ready).toBe(true);
    expect(result.watch.pausedNotified).toBe(false);
  });

  test("⑪ 付け替え先が取得中でない・説明を送っていない場合は resumed を送らない", () => {
    expect(
      retargetCompletionRefreshWatch({
        queryKey: NEW_KEY,
        newKeyDataUpdatedAt: 1500,
        newKeyFetchSeqBoundary: 0,
        newKeyFetchStatus: "paused",
        wasPausedNotified: true,
      }).lockEvent,
    ).toBeNull();
    expect(
      retargetCompletionRefreshWatch({
        queryKey: NEW_KEY,
        newKeyDataUpdatedAt: 1500,
        newKeyFetchSeqBoundary: 0,
        newKeyFetchStatus: "idle",
        wasPausedNotified: true,
      }).lockEvent,
    ).toBeNull();
    expect(
      retargetCompletionRefreshWatch({
        queryKey: NEW_KEY,
        newKeyDataUpdatedAt: 1500,
        newKeyFetchSeqBoundary: 0,
        newKeyFetchStatus: "fetching",
        wasPausedNotified: false,
      }).lockEvent,
    ).toBeNull();
  });
});

describe("summaryQueryKeysEqual / isRetargetableSummaryKey", () => {
  test("⑪ キーの一致判定は要素の並びで比べる", () => {
    expect(
      summaryQueryKeysEqual(
        ["items", "real", 1000],
        ["items", "real", 1000],
      ),
    ).toBe(true);
    expect(
      summaryQueryKeysEqual(
        ["items", "real", 1000],
        ["items", "real", 2000],
      ),
    ).toBe(false);
    expect(
      summaryQueryKeysEqual(["items", "real", 1000], ["items", "real"]),
    ).toBe(false);
  });

  test("⑪ 付け替えできるのは末尾（reportSeenMs）以外が同じキー同士だけ", () => {
    // 報告タブを経由して reportSeenMs だけが変わる場合は付け替える。
    expect(
      isRetargetableSummaryKey(
        ["items", "real", 1000],
        ["items", "real", 2000],
      ),
    ).toBe(true);
    // 実データ⇔デモの切り替えは付け替えない（実データの保存
    // ロックは実データのサマリ取得だけで解除する）。
    expect(
      isRetargetableSummaryKey(
        ["items", "real", 1000],
        ["items", "demo", 1000],
      ),
    ).toBe(false);
    expect(
      isRetargetableSummaryKey(
        ["items", "demo", 1000],
        ["items", "real", 1000],
      ),
    ).toBe(false);
    // 長さが違うキー同士も付け替えない。
    expect(
      isRetargetableSummaryKey(["items", "real", 1000], ["items", "real"]),
    ).toBe(false);
  });

  test("⑫ reportSeenMs が末尾でないキー同士でも付け替えできる（subtask 1193、6回目レビュー指摘の軽微）", () => {
    // reportSeenMs（数値の要素）が途中の位置にあるキーでも、その
    // 位置だけが違うなら付け替える。以前は末尾の要素だけを付け
    // 替え可としていたため、この形のキーでは付け替えが実行され
    // ず、古い監視が残り続けた。
    expect(
      isRetargetableSummaryKey(
        ["items", 1000, "real"],
        ["items", 2000, "real"],
      ),
    ).toBe(true);
    // 数値の位置が互いに違うキー同士は付け替えない。
    expect(
      isRetargetableSummaryKey(
        ["items", 1000, "real"],
        ["items", "real", 2000],
      ),
    ).toBe(false);
    // 数値要素が2か所以上違う場合も付け替えない。
    expect(
      isRetargetableSummaryKey([1000, "real", 3000], [2000, "real", 4000]),
    ).toBe(false);
    // 数値以外の要素が違う場合は、数値が同じでも付け替えない。
    expect(
      isRetargetableSummaryKey(
        ["items", 1000, "real"],
        ["items", 1000, "demo"],
      ),
    ).toBe(false);
  });
});

describe("保存中に報告タブを経由する（再々々レビュー指摘）", () => {
  const state = (
    overrides: Partial<SummaryQueryRefreshState>,
  ): SummaryQueryRefreshState => ({
    fetchStatus: "idle",
    status: "success",
    dataUpdatedAt: 1000,
    ...overrides,
  });

  test("⑩ 旧キーを監視し続けてもロックは解けない（穴の再現）", () => {
    // 旧キーの一覧は非アクティブで再取得されないため、dataUpdatedAt
    // は保存開始時の値のまま。成功とみなす条件（保存前より進む）を
    // 満たさず、待ったままになる。
    expect(
      refreshOutcomeForSummary(1000, state({ dataUpdatedAt: 1000 })),
    ).toBe("waiting");
  });

  test("⑩ 報告タブを経由し、新しいキーの取得成功で解除する", () => {
    let locks: Record<number, CompletionRowLock> = {};
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    // 「次の作業を追加」の保存が始まり、検証タブを離れて報告タブへ。
    // 行はアンマウントされるが、親のロックは残る。
    const savingLock = locks[7] ?? EMPTY_COMPLETION_ROW_LOCK;
    expect(savingLock.saving).toBe(true);
    // 行が無い間に保存が成功する。保存成功時点で画面が使っている
    // キー（旧キー、dataUpdatedAt 1000）を対象に監視を始める。
    locks = updateCompletionRowLocks(locks, 7, "save-success");
    let watch: CompletionRefreshWatch | null = {
      queryKey: ["items", "real", 1000],
      ready: true,
      prevUpdatedAt: 1000,
      minSettleFetchSeq: 0,
      pausedNotified: false,
    };
    // 報告タブを離れて既読化し、サマリのクエリキーが切り替わる。
    // 新しいキーの取得は保存前に始まったもので、dataUpdatedAt は
    // 1500（保存前に完了した取得）。付け替えで基準を 1500 にする。
    watch = retargetCompletionRefreshWatch({
      queryKey: ["items", "real", 2000],
      newKeyDataUpdatedAt: 1500,
      newKeyFetchSeqBoundary: 0,
      newKeyFetchStatus: "idle",
      wasPausedNotified: false,
    }).watch;
    // 保存前に始まった取得の成功（1500）は成功としない。
    const stale = nextCompletionRefreshWatch(
      watch,
      state({ dataUpdatedAt: 1500 }),
    );
    expect(stale.lockEvent).toBeNull();
    expect(stale.watch).not.toBeNull();
    watch = stale.watch;
    // 付け替え後に始まった取得が成功し、新しい一覧が反映された。
    const done = nextCompletionRefreshWatch(
      watch ?? {
        queryKey: ["items", "real", 2000],
        ready: true,
        prevUpdatedAt: 1500,
        minSettleFetchSeq: 0,
        pausedNotified: false,
      },
      state({ dataUpdatedAt: 2000 }),
    );
    expect(done.lockEvent).toBe("refresh-success");
    expect(done.watch).toBeNull();
    locks = updateCompletionRowLocks(locks, 7, "refresh-success");
    expect(7 in locks).toBe(false);
    const enabled = completionRowButtonDisabled({
      demoMode: false,
      completePending: false,
      addPending: false,
      refreshing: false,
      addTitleEmpty: false,
    });
    expect(enabled.complete).toBe(false);
    expect(enabled.addSubmit).toBe(false);
  });

  test("⑩ 一時停止の間は行に保存済みの説明が出る（質問(4)の表示改善）", () => {
    let locks: Record<number, CompletionRowLock> = {};
    locks = updateCompletionRowLocks(locks, 7, "save-start");
    locks = updateCompletionRowLocks(locks, 7, "save-success");
    locks = updateCompletionRowLocks(locks, 7, "refresh-paused");
    const pausedLock = locks[7] ?? EMPTY_COMPLETION_ROW_LOCK;
    // ボタンは止まったまま（保存中…）、paused の説明だけが増える。
    expect(pausedLock.refreshing).toBe(true);
    expect(pausedLock.paused).toBe(true);
    const disabled = completionRowButtonDisabled({
      demoMode: false,
      completePending: false,
      addPending: false,
      refreshing: pausedLock.refreshing,
      addTitleEmpty: false,
    });
    expect(disabled.complete).toBe(true);
    expect(disabled.addSubmit).toBe(true);
  });
});

describe("beginCompletionRefresh（QueryClient、再々々々レビュー指摘）", () => {
  const KEY = ["items", "real", 1000] as const;

  /** queryFn の呼び出しごとに違う deferred を返す仕掛け。 */
  const deferred = () => {
    let resolve!: (value: string) => void;
    const promise = new Promise<string>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };
  const waitForCalls = async (calls: () => number, want: number) => {
    for (let i = 0; i < 50 && calls() < want; i++) {
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(calls()).toBe(want);
  };
  const summaryState = (
    client: QueryClient,
  ): SummaryQueryRefreshState | undefined => {
    const s = client.getQueryState(KEY);
    if (s == null) return undefined;
    return {
      fetchStatus: s.fetchStatus,
      status: s.status,
      dataUpdatedAt: s.dataUpdatedAt,
    };
  };

  test("⑩ 保存前に始まった初回取得の応答ではロックは解けない", async () => {
    const client = new QueryClientImpl();
    const preSave = deferred();
    const postSave = deferred();
    let calls = 0;
    const queryFn = () => {
      calls += 1;
      return calls === 1 ? preSave.promise : postSave.promise;
    };
    const observer = new QueryObserver(client, {
      queryKey: KEY,
      queryFn,
      retry: false,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      // 新しいキーの初回取得が保存前に始まる（キャッシュにデータ無し）。
      await waitForCalls(() => calls, 1);
      expect(client.getQueryState(KEY)?.data).toBeUndefined();
      // 保存が成功し、監視を開始する。進行中の初回取得は打ち切られ、
      // 保存後に始まった取得が始まる。
      const baseline = await beginCompletionRefresh(client, KEY);
      expect(baseline).toBe(0);
      await waitForCalls(() => calls, 2);
      // 保存前に始まった取得の応答が遅れて届いても、打ち切られている
      // ため一覧は変わらない（dataUpdatedAt は進まない）。
      preSave.resolve("保存前の一覧");
      await flush();
      expect(client.getQueryState(KEY)?.data).toBeUndefined();
      expect(client.getQueryState(KEY)?.dataUpdatedAt).toBe(0);
      // 保存後に始まった取得が成功して初めて、成功とみなす。
      postSave.resolve("保存後の一覧");
      await flush();
      const state = summaryState(client);
      expect(client.getQueryState(KEY)?.data).toBe("保存後の一覧");
      expect(state).toBeDefined();
      expect(refreshOutcomeForSummary(baseline, state)).toBe("success");
    } finally {
      unsubscribe();
      client.clear();
    }
  });

  test("⑩ 参考：invalidateQueries だけでは初回取得が再利用される（TanStack Query 5.100.10 の挙動）", async () => {
    // このテストはぼくのコードではなく、依存ライブラリの挙動を固定する
    // もの。Query.fetch は、キャッシュにデータが無い初回取得では
    // cancelRefetch でも進行中のリクエストを再利用する。将来の
    // バージョンで挙動が変わったらこのテストが落ち、beginCompletionRefresh
    // の明示的なキャンセルが要るかどうかの見直しの合図になる。
    const client = new QueryClientImpl();
    const preSave = deferred();
    let calls = 0;
    const queryFn = () => {
      calls += 1;
      return preSave.promise;
    };
    const observer = new QueryObserver(client, {
      queryKey: KEY,
      queryFn,
      retry: false,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await waitForCalls(() => calls, 1);
      // invalidateQueries だけでは、データが無い初回取得は打ち切られず
      // 進行中のリクエストが再利用されるため、queryFn は呼ばれない。
      void client.invalidateQueries({ queryKey: KEY, exact: true });
      await flush();
      expect(calls).toBe(1);
      // 保存前に始まった取得の応答が届くと、dataUpdatedAt が 0 から
      // 進み、保存後の取得の成功とみなされてしまう（この穴を
      // beginCompletionRefresh の明示的なキャンセルで塞ぐ）。
      preSave.resolve("保存前の一覧");
      await flush();
      expect(client.getQueryState(KEY)?.data).toBe("保存前の一覧");
      const state = summaryState(client);
      expect(state).toBeDefined();
      expect(refreshOutcomeForSummary(0, state)).toBe("success");
    } finally {
      unsubscribe();
      client.clear();
    }
  });
});

describe("デモ表示への切り替え（QueryClient、5回目レビュー指摘の中）", () => {
  const REAL_KEY = ["items", "real", 1000] as const;
  const DEMO_KEY = ["items", "demo", 1000] as const;

  const deferred = () => {
    let resolve!: (value: string) => void;
    const promise = new Promise<string>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };
  const waitForCalls = async (calls: () => number, want: number) => {
    for (let i = 0; i < 50 && calls() < want; i++) {
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(calls()).toBe(want);
  };
  /** App の settle と同じ判定：監視の対象キーの状態だけを読む。 */
  const judge = (
    client: QueryClient,
    watch: CompletionRefreshWatch,
  ) => {
    const s = client.getQueryState(watch.queryKey);
    const state: SummaryQueryRefreshState | undefined =
      s == null
        ? undefined
        : {
            fetchStatus: s.fetchStatus,
            status: s.status,
            dataUpdatedAt: s.dataUpdatedAt,
          };
    return nextCompletionRefreshWatch(watch, state);
  };

  test("⑪ 実データの再取得待ちにデモ表示へ切り替えても、デモ取得の成功でロックは解けない", async () => {
    const client = new QueryClientImpl();
    const realFetch = deferred();
    let realCalls = 0;
    const realObserver = new QueryObserver(client, {
      queryKey: REAL_KEY,
      queryFn: () => {
        realCalls += 1;
        return realFetch.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const unsubReal = realObserver.subscribe(() => {});
    const demoObserver = new QueryObserver(client, {
      queryKey: DEMO_KEY,
      queryFn: () => Promise.resolve("デモの一覧"),
      retry: false,
      staleTime: 0,
    });
    const unsubDemo = demoObserver.subscribe(() => {});
    try {
      // 実データの取得が進行中（保存後の再取得待ちの状態）。
      await waitForCalls(() => realCalls, 1);
      let watch: CompletionRefreshWatch | null = {
        queryKey: REAL_KEY,
        ready: true,
        prevUpdatedAt: 0,
        minSettleFetchSeq: 0,
        pausedNotified: false,
      };
      // デモ表示へ切り替わり、デモ用サマリの取得が成功する。
      await flush();
      expect(client.getQueryState(DEMO_KEY)?.data).toBe("デモの一覧");
      expect(
        client.getQueryState(DEMO_KEY)?.dataUpdatedAt,
      ).toBeGreaterThan(0);
      // 判定は対象キー（実データ）の状態だけで行うため、デモの
      // 取得成功ではロックは解けない（監視は続く）。以前の実装は
      // 現在のキー（デモ）の状態を旧キーの基準で判定していたため、
      // ここで refresh-success になってしまっていた。
      const duringDemo = judge(client, watch);
      expect(duringDemo.lockEvent).toBeNull();
      expect(duringDemo.watch).not.toBeNull();
      watch = duringDemo.watch;
      // 実データの取得が成功して初めてロックが解ける。
      realFetch.resolve("保存後の一覧");
      await flush();
      const afterReal = judge(
        client,
        watch ?? {
          queryKey: REAL_KEY,
          ready: true,
          prevUpdatedAt: 0,
          minSettleFetchSeq: 0,
          pausedNotified: false,
        },
      );
      expect(afterReal.lockEvent).toBe("refresh-success");
      expect(afterReal.watch).toBeNull();
    } finally {
      unsubReal();
      unsubDemo();
      client.clear();
    }
  });

  test("⑪ 準備中の監視は、対象キーの取得が成功しても解けない（準備完了後に始まった取得で解ける）", async () => {
    const client = new QueryClientImpl();
    const first = deferred();
    const second = deferred();
    let calls = 0;
    const observer = new QueryObserver(client, {
      queryKey: REAL_KEY,
      queryFn: () => {
        calls += 1;
        return calls === 1 ? first.promise : second.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await waitForCalls(() => calls, 1);
      // 開始直後：準備中（ready=false）の監視が立っている。
      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(REAL_KEY);
      // 準備が終わる前に、進行中だった取得が成功しても解けない。
      first.resolve("準備前の一覧");
      await flush();
      expect(client.getQueryState(REAL_KEY)?.data).toBe("準備前の一覧");
      const duringPrep = judge(client, watch);
      expect(duringPrep.lockEvent).toBeNull();
      expect(duringPrep.watch).not.toBeNull();
      watch = duringPrep.watch;
      // 準備（対象キーのキャンセル＋基準値の設定）を終えて ready
      // にすると、保存後に始まった取得が始まる。
      const baseline = await beginCompletionRefresh(client, REAL_KEY);
      expect(baseline).toBeGreaterThan(0);
      await waitForCalls(() => calls, 2);
      watch = {
        ...(watch ?? beginCompletionRefreshWatch(REAL_KEY)),
        ready: true,
        prevUpdatedAt: baseline,
      };
      // 取得が終わるまでは待つ。
      expect(judge(client, watch).lockEvent).toBeNull();
      second.resolve("保存後の一覧");
      await flush();
      const done = judge(client, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubscribe();
      client.clear();
    }
  });
});

describe("付け替え後のロック解除（QueryClient、6回目レビュー指摘の中）", () => {
  const OLD_KEY = ["items", "real", 1000] as const;
  const NEW_KEY = ["items", "real", 2000] as const;

  const deferred = () => {
    let resolve!: (value: string) => void;
    const promise = new Promise<string>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };
  const waitForCalls = async (calls: () => number, want: number) => {
    for (let i = 0; i < 50 && calls() < want; i++) {
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(calls()).toBe(want);
  };
  /** App の settle と同じ判定：監視の対象キーの状態だけを読む。 */
  const judge = (
    client: QueryClient,
    watch: CompletionRefreshWatch,
  ) => {
    const s = client.getQueryState(watch.queryKey);
    const state: SummaryQueryRefreshState | undefined =
      s == null
        ? undefined
        : {
            fetchStatus: s.fetchStatus,
            status: s.status,
            dataUpdatedAt: s.dataUpdatedAt,
          };
    return nextCompletionRefreshWatch(watch, state);
  };

  test("⑫ 付け替えが完了した監視は ready が立ち、対象キーの取得成功でロックが解ける", async () => {
    const client = new QueryClientImpl();
    const firstFetch = deferred();
    const secondFetch = deferred();
    let newCalls = 0;
    const newObserver = new QueryObserver(client, {
      queryKey: NEW_KEY,
      queryFn: () => {
        newCalls += 1;
        return newCalls === 1 ? firstFetch.promise : secondFetch.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const unsubNew = newObserver.subscribe(() => {});
    const oldObserver = new QueryObserver(client, {
      queryKey: OLD_KEY,
      queryFn: () => Promise.resolve("旧キーの一覧"),
      retry: false,
      staleTime: 0,
    });
    const unsubOld = oldObserver.subscribe(() => {});
    try {
      // 付け替え先のキーでは、保存前に始まった初回取得が進行中。
      await waitForCalls(() => newCalls, 1);
      // 旧キーの取得は成功済み（この成功でロックが解けては
      // ならない。判定は対象キーの状態だけを読む）。
      await flush();
      expect(client.getQueryState(OLD_KEY)?.data).toBe("旧キーの一覧");
      // App の付け替え effect と同じ流れ：まず準備中（ready=false）
      // として新しいキーへ付け替え、準備（対象キーのキャンセルと
      // 基準値の設定）を終えてから、retargetCompletionRefreshWatch
      // で付け替えを完了させる。
      let watch: CompletionRefreshWatch | null = {
        ...beginCompletionRefreshWatch(OLD_KEY),
        queryKey: NEW_KEY,
        ready: false,
      };
      const baseline = await beginCompletionRefresh(client, NEW_KEY);
      await waitForCalls(() => newCalls, 2);
      watch = retargetCompletionRefreshWatch({
        queryKey: NEW_KEY,
        newKeyDataUpdatedAt: baseline,
        newKeyFetchSeqBoundary: 0,
        newKeyFetchStatus:
          client.getQueryState(NEW_KEY)?.fetchStatus ?? "idle",
        wasPausedNotified: false,
      }).watch;
      // 付け替えが完了した監視には ready が立っている（6回目
      // レビュー指摘の中：付け替え経路で ready が立たないと、
      // 付け替え後に対象キーの取得が成功しても監視が判定されず、
      // ロックが解除されない）。
      expect(watch.ready).toBe(true);
      expect(watch.queryKey).toEqual(NEW_KEY);
      // 対象キーの取得が終わるまでは待つ（旧キーの取得成功では
      // 解けない）。
      const waiting = judge(client, watch);
      expect(waiting.lockEvent).toBeNull();
      expect(waiting.watch).not.toBeNull();
      watch = waiting.watch;
      // 付け替え後に始まった取得が成功して初めてロックが解ける。
      secondFetch.resolve("付け替え後の一覧");
      await flush();
      const done = judge(
        client,
        watch ?? {
          queryKey: NEW_KEY,
          ready: true,
          prevUpdatedAt: baseline,
          minSettleFetchSeq: 0,
          pausedNotified: false,
        },
      );
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubNew();
      unsubOld();
      client.clear();
    }
  });
});

describe("取得の開始連番と境界（QueryClient、8回目レビュー指摘の中・軽微2の残り）", () => {
  const KEY = ["items", "real", 1000] as const;
  const OTHER_KEY = ["items", "demo", 1000] as const;

  const deferred = () => {
    let resolve!: (value: string) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };
  const waitForCalls = async (calls: () => number, want: number) => {
    for (let i = 0; i < 50 && calls() < want; i++) {
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(calls()).toBe(want);
  };
  /** App の settleCompletionRefreshWatch と同じ判定：対象キーの
      状態だけを読み、連番は付けない（従来の呼び出し互換）。 */
  const judge = (
    client: QueryClient,
    watch: CompletionRefreshWatch,
  ) => {
    const s = client.getQueryState(watch.queryKey);
    const state: SummaryQueryRefreshState | undefined =
      s == null
        ? undefined
        : {
            fetchStatus: s.fetchStatus,
            status: s.status,
            dataUpdatedAt: s.dataUpdatedAt,
          };
    return nextCompletionRefreshWatch(watch, state);
  };
  /** App の settleCompletionRefreshWatch（subtask 1201 以降）と
      同じ判定：対象キーの状態に、その成否を作った取得の連番
      （createSummaryFetchCounter 由来）を添えて渡す。 */
  const judgeWithSeq = (
    client: QueryClient,
    counter: ReturnType<typeof createSummaryFetchCounter>,
    watch: CompletionRefreshWatch,
  ) => {
    const s = client.getQueryState(watch.queryKey);
    const state: SummaryQueryRefreshState | undefined =
      s == null
        ? undefined
        : {
            fetchStatus: s.fetchStatus,
            status: s.status,
            dataUpdatedAt: s.dataUpdatedAt,
            successFetchSeq: counter.successFetchSeq(watch.queryKey),
            errorFetchSeq: counter.errorFetchSeq(watch.queryKey),
          };
    return nextCompletionRefreshWatch(watch, state);
  };

  test("⑭ 取得の開始に連番が振られ、成功・失敗はその取得の連番に帰属する。stop で止まる", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    let calls = 0;
    const observer = new QueryObserver(client, {
      queryKey: KEY,
      queryFn: () => {
        calls += 1;
        const d = deferred();
        fetches.push(d);
        return d.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const other = new QueryObserver(client, {
      queryKey: OTHER_KEY,
      queryFn: () => Promise.resolve("デモの一覧"),
      retry: false,
      staleTime: 0,
    });
    const unsub = observer.subscribe(() => {});
    const unsubOther = other.subscribe(() => {});
    try {
      await waitForCalls(() => calls, 1);
      fetches[0]!.resolve("一覧");
      await flush();
      // 連番はキーごとに振られ、成功はその取得の連番に帰属する。
      expect(counter.fetchCount(KEY)).toBe(1);
      expect(counter.successFetchSeq(KEY)).toBe(1);
      expect(counter.errorFetchSeq(KEY)).toBe(0);
      expect(counter.fetchCount(OTHER_KEY)).toBe(1);
      expect(counter.successFetchSeq(OTHER_KEY)).toBe(1);

      // 2回目の取得が失敗すると、失敗は連番2に帰属する。
      void client.refetchQueries({ queryKey: KEY, exact: true });
      await waitForCalls(() => calls, 2);
      fetches[1]!.reject(new Error("取得の失敗"));
      await flush();
      expect(client.getQueryState(KEY)?.status).toBe("error");
      expect(counter.fetchCount(KEY)).toBe(2);
      expect(counter.errorFetchSeq(KEY)).toBe(2);
      // 成功の帰属は、最後に成功した取得（連番1）のまま。
      expect(counter.successFetchSeq(KEY)).toBe(1);

      counter.stop();
      void client.refetchQueries({ queryKey: KEY, exact: true });
      await waitForCalls(() => calls, 3);
      fetches[2]!.resolve("止めた後の一覧");
      await flush();
      // stop の後は数えず、帰属も更新しない。
      expect(counter.fetchCount(KEY)).toBe(2);
      expect(counter.successFetchSeq(KEY)).toBe(1);
    } finally {
      unsub();
      unsubOther();
      counter.stop();
      client.clear();
    }
  });

  test("⑭ 境界以前に始まった取得の成功・失敗では監視は終わらず、境界より後の取得の成否で終わる", () => {
    // 準備完了時点の境界が連番2の監視（連番1・2の取得は、準備
    // 開始前・準備中に始まったもの）。
    const watch: CompletionRefreshWatch = {
      ...beginCompletionRefreshWatch(KEY),
      ready: true,
      prevUpdatedAt: 1000,
      minSettleFetchSeq: 2,
    };
    const successState = (
      successFetchSeq: number,
    ): SummaryQueryRefreshState => ({
      fetchStatus: "idle",
      status: "success",
      dataUpdatedAt: 1001,
      successFetchSeq,
    });
    // dataUpdatedAt が進んだ成功でも、それを作った取得が境界
    // 以前に始まったものなら成功としない（連番2は準備自身の
    // 取得、連番1は準備開始前の取得）。
    expect(
      nextCompletionRefreshWatch(watch, successState(2)).lockEvent,
    ).toBeNull();
    expect(
      nextCompletionRefreshWatch(watch, successState(1)).lockEvent,
    ).toBeNull();
    // 境界より後に始まった取得の成功で初めて終わる。
    const done = nextCompletionRefreshWatch(watch, successState(3));
    expect(done.lockEvent).toBe("refresh-success");
    expect(done.watch).toBeNull();
    // 失敗も同じく、境界以前に始まった取得のエラーでは終えない。
    const failureState = (
      errorFetchSeq: number,
    ): SummaryQueryRefreshState => ({
      fetchStatus: "idle",
      status: "error",
      dataUpdatedAt: 1000,
      errorFetchSeq,
    });
    expect(
      nextCompletionRefreshWatch(watch, failureState(2)).lockEvent,
    ).toBeNull();
    const failed = nextCompletionRefreshWatch(watch, failureState(3));
    expect(failed.lockEvent).toBe("refresh-failure");
    expect(failed.watch).toBeNull();
    // 連番が無い状態では、連番で判定せず従来どおり終わる
    // （数え上げを使わない呼び出し互換）。
    const noSeq = nextCompletionRefreshWatch(watch, {
      fetchStatus: "idle",
      status: "success",
      dataUpdatedAt: 1001,
    });
    expect(noSeq.lockEvent).toBe("refresh-success");
    // fetchSettlesWatch の直接確認：境界ちょうどは「以前」、
    // 境界より後だけが「終わらせてよい」。
    expect(fetchSettlesWatch(undefined, watch)).toBe(true);
    expect(fetchSettlesWatch(2, watch)).toBe(false);
    expect(fetchSettlesWatch(3, watch)).toBe(true);
    expect(
      fetchSettlesWatch(1, { ...watch, minSettleFetchSeq: 0 }),
    ).toBe(true);
  });

  test("⑭ 準備開始前の取得・準備自身の取得・準備中の割り込み取得の成功では解けず、境界後に始まった取得の成功で解ける", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    let calls = 0;
    const observer = new QueryObserver(client, {
      queryKey: KEY,
      queryFn: () => {
        calls += 1;
        const d = deferred();
        fetches.push(d);
        return d.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      // 保存前の一覧が表示されている（取得1回目が完了、連番1）。
      await waitForCalls(() => calls, 1);
      fetches[0]!.resolve("保存前の一覧");
      await flush();
      expect(client.getQueryState(KEY)?.data).toBe("保存前の一覧");
      expect(counter.fetchCount(KEY)).toBe(1);
      expect(counter.successFetchSeq(KEY)).toBe(1);

      // 準備開始前に始まった取得A（連番2）が進行中。
      void client.refetchQueries({ queryKey: KEY, exact: true });
      await waitForCalls(() => calls, 2);
      expect(counter.fetchCount(KEY)).toBe(2);

      // 保存が成功し、App の開始側と同じ流れで監視と準備を
      // 進める。準備（beginCompletionRefresh）の最中にも、保存
      // とは無関係の再取得が割り込む。
      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(KEY);
      const preparation = beginCompletionRefresh(client, KEY);
      void client.refetchQueries({ queryKey: KEY, exact: true });
      const baseline = await preparation;
      // 準備完了時点の連番を境界として取り、監視を ready 化する
      // （App の開始側と同じ取り方）。境界は、準備開始前の取得A
      // （連番2）より後になっている。
      const boundary = counter.fetchCount(KEY);
      expect(boundary).toBeGreaterThan(2);
      watch = {
        ...watch,
        ready: true,
        prevUpdatedAt: baseline,
        minSettleFetchSeq: boundary,
      };

      // 取得Aが遅れて成功しても、準備の明示キャンセルで打ち
      // 切られているため一覧は変わらず、ロックは解けない。
      fetches[1]!.resolve("準備開始前の一覧");
      await flush();
      expect(client.getQueryState(KEY)?.data).toBe("保存前の一覧");
      const afterA = judgeWithSeq(client, counter, watch);
      expect(afterA.lockEvent).toBeNull();
      expect(afterA.watch).not.toBeNull();
      watch = afterA.watch ?? watch;

      // 準備完了までに始まった残りの取得（準備自身の invalidate
      // 由来と、準備中の割り込み）を全て成功させる。一覧が
      // 新しくなっても（dataUpdatedAt が基準より進んでも）、
      // その成功は境界以前に始まった取得のものなので、ロック
      // は解けない。
      for (let i = 2; i < fetches.length; i++) {
        fetches[i]!.resolve(`準備までの取得${i}の一覧`);
        await flush();
      }
      expect(counter.successFetchSeq(KEY)).toBeLessThanOrEqual(boundary);
      const afterPrep = judgeWithSeq(client, counter, watch);
      expect(afterPrep.lockEvent).toBeNull();
      expect(afterPrep.watch).not.toBeNull();
      watch = afterPrep.watch ?? watch;

      // 境界より後に始まった取得の成功で初めてロックが解ける。
      const callsBefore = calls;
      void client.refetchQueries({ queryKey: KEY, exact: true });
      await waitForCalls(() => calls, callsBefore + 1);
      fetches[callsBefore]!.resolve("保存後の一覧");
      await flush();
      expect(counter.successFetchSeq(KEY)).toBeGreaterThan(boundary);
      const done = judgeWithSeq(client, counter, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubscribe();
      counter.stop();
      client.clear();
    }
  });

  test("⑭ 準備開始前に始まった取得が準備完了後に成功しても解けず、その後に始まった取得の成功で解ける（共有される準備）", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    let calls = 0;
    const observer = new QueryObserver(client, {
      queryKey: KEY,
      queryFn: () => {
        calls += 1;
        const d = deferred();
        fetches.push(d);
        return d.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await waitForCalls(() => calls, 1);
      fetches[0]!.resolve("保存前の一覧");
      await flush();
      expect(counter.fetchCount(KEY)).toBe(1);

      // 同じキーの準備が既に走っている（App の開始側は、対象
      // キーの id 単位で準備を1本化する）。準備自身の取得B
      // （連番2）が始まる。
      const preparation = beginCompletionRefresh(client, KEY);
      await waitForCalls(() => calls, 2);
      // この監視は、取得Bが始まった後に作られた。監視の立場
      // では取得Bは「準備開始前に始まった取得」であり、この
      // 監視のために打ち切られることはない（走っている準備へ
      // 合流するだけ）。準備完了後に取得Bが成功しても、この
      // 監視のロックは解けてはならない（8回目レビュー指摘
      // （中1）のケース）。
      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(KEY);
      const baseline = await preparation;
      const boundary = counter.fetchCount(KEY);
      expect(boundary).toBe(2);
      watch = {
        ...watch,
        ready: true,
        prevUpdatedAt: baseline,
        minSettleFetchSeq: boundary,
      };
      // 取得Bが成功し、一覧は保存後のものに変わる
      // （dataUpdatedAt も基準より進む）。
      fetches[1]!.resolve("保存後の一覧");
      await flush();
      expect(client.getQueryState(KEY)?.data).toBe("保存後の一覧");
      expect(
        client.getQueryState(KEY)?.dataUpdatedAt,
      ).toBeGreaterThan(baseline);
      expect(counter.successFetchSeq(KEY)).toBe(2);
      const afterB = judgeWithSeq(client, counter, watch);
      expect(afterB.lockEvent).toBeNull();
      expect(afterB.watch).not.toBeNull();
      watch = afterB.watch ?? watch;

      // 境界より後に始まった取得（連番3）の成功で解ける。
      void client.refetchQueries({ queryKey: KEY, exact: true });
      await waitForCalls(() => calls, 3);
      fetches[2]!.resolve("さらに新しい一覧");
      await flush();
      expect(counter.successFetchSeq(KEY)).toBe(3);
      const done = judgeWithSeq(client, counter, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubscribe();
      counter.stop();
      client.clear();
    }
  });

  test("⑭ 付け替えでも境界が引き継がれ、境界以前の取得の成功では解けない", () => {
    // 付け替え先の準備完了時点で、境界（連番5）まで取得が
    // 始まっていたとする。
    const result = retargetCompletionRefreshWatch({
      queryKey: KEY,
      newKeyDataUpdatedAt: 1500,
      newKeyFetchSeqBoundary: 5,
      newKeyFetchStatus: "idle",
      wasPausedNotified: false,
    });
    expect(result.watch.minSettleFetchSeq).toBe(5);
    // 境界以前に始まった取得（連番5）の成功では解けない。
    const stale = nextCompletionRefreshWatch(result.watch, {
      fetchStatus: "idle",
      status: "success",
      dataUpdatedAt: 1501,
      successFetchSeq: 5,
    });
    expect(stale.lockEvent).toBeNull();
    expect(stale.watch).not.toBeNull();
    // 境界より後に始まった取得（連番6）の成功で解ける。
    const done = nextCompletionRefreshWatch(
      stale.watch ?? result.watch,
      {
        fetchStatus: "idle",
        status: "success",
        dataUpdatedAt: 1502,
        successFetchSeq: 6,
      },
    );
    expect(done.lockEvent).toBe("refresh-success");
    expect(done.watch).toBeNull();
  });

  test("⑭ 連番を使わない判定（従来の呼び出し）では、準備が始めた取得の成功で解ける", async () => {
    // ⑬以前からある統合テスト群と同じ形の確認：連番を渡さない
    // 判定では、準備（beginCompletionRefresh）が始めた取得の
    // 成功でロックが解ける（境界による制限は、境界を持つ監視
    // ＝App の開始側・付け替え側が連番を渡す場合だけに効く）。
    const client = new QueryClientImpl();
    const fetches: Array<ReturnType<typeof deferred>> = [];
    let calls = 0;
    const observer = new QueryObserver(client, {
      queryKey: KEY,
      queryFn: () => {
        calls += 1;
        const d = deferred();
        fetches.push(d);
        return d.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await waitForCalls(() => calls, 1);
      fetches[0]!.resolve("保存前の一覧");
      await flush();
      const baseline = await beginCompletionRefresh(client, KEY);
      await waitForCalls(() => calls, 2);
      const watch: CompletionRefreshWatch = {
        ...beginCompletionRefreshWatch(KEY),
        ready: true,
        prevUpdatedAt: baseline,
      };
      fetches[1]!.resolve("保存後の一覧");
      await flush();
      const done = judge(client, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubscribe();
      client.clear();
    }
  });
});

describe("境界確定後の再取得と保存元の種別（QueryClient、9回目レビュー指摘の中2件）", () => {
  const REAL_KEY = ["items", "real", 1000] as const;
  const DEMO_KEY = ["items", "demo", 1000] as const;
  const NEW_REAL_KEY = ["items", "real", 2000] as const;

  const deferred = () => {
    let resolve!: (value: string) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };
  const waitForCalls = async (calls: () => number, want: number) => {
    for (let i = 0; i < 50 && calls() < want; i++) {
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(calls()).toBe(want);
  };
  /** App の settleCompletionRefreshWatch（subtask 1201 以降）と
      同じ判定：対象キーの状態に、その成否を作った取得の連番
      （createSummaryFetchCounter 由来）を添えて渡す。 */
  const judgeWithSeq = (
    client: QueryClient,
    counter: ReturnType<typeof createSummaryFetchCounter>,
    watch: CompletionRefreshWatch,
  ) => {
    const s = client.getQueryState(watch.queryKey);
    const state: SummaryQueryRefreshState | undefined =
      s == null
        ? undefined
        : {
            fetchStatus: s.fetchStatus,
            status: s.status,
            dataUpdatedAt: s.dataUpdatedAt,
            successFetchSeq: counter.successFetchSeq(watch.queryKey),
            errorFetchSeq: counter.errorFetchSeq(watch.queryKey),
          };
    return nextCompletionRefreshWatch(watch, state);
  };
  /** 遅延させた取得を並べるオブザーバを作る（⑭と同じ形）。 */
  const deferredObserver = (
    client: QueryClient,
    queryKey: readonly unknown[],
    fetches: Array<ReturnType<typeof deferred>>,
    calls: { count: number },
  ) =>
    new QueryObserver(client, {
      queryKey,
      queryFn: () => {
        calls.count += 1;
        const d = deferred();
        fetches.push(d);
        return d.promise;
      },
      retry: false,
      staleTime: 0,
    });

  test("⑮ 対象キーは保存元の種別で決まる（現在の画面キーと種別が違う場合は種別を優先する）", () => {
    // 実データで保存開始→応答前にデモ表示：監視は実データキー。
    expect(completionRefreshWatchKey(DEMO_KEY, "real")).toEqual(REAL_KEY);
    // デモで保存開始→応答前に実データ表示：監視はデモキー。
    expect(completionRefreshWatchKey(REAL_KEY, "demo")).toEqual(DEMO_KEY);
    // 種別が現在のキーと同じなら、そのまま。
    expect(completionRefreshWatchKey(REAL_KEY, "real")).toEqual(REAL_KEY);
    expect(completionRefreshWatchKey(DEMO_KEY, "demo")).toEqual(DEMO_KEY);
    // 種別が渡されない呼び出し（再取得ボタン・再マウント時の
    // 再確認）は、従来どおり現在の画面キー。
    expect(completionRefreshWatchKey(DEMO_KEY, undefined)).toEqual(DEMO_KEY);
    expect(completionRefreshWatchKey(REAL_KEY, undefined)).toEqual(REAL_KEY);
    // reportSeenMs は現在の画面キーのものを引き継ぐ（保存元
    // モードのキーとして今有効な組み合わせにする）。
    expect(
      completionRefreshWatchKey(["items", "demo", 2000] as const, "real"),
    ).toEqual(["items", "real", 2000]);
  });

  test("⑮ 開始側：境界の確定直後に処理自身が開始した再取得の成功でロックが解ける（ポーリングにもテスト側の再取得にも頼らない）", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    const calls = { count: 0 };
    const observer = deferredObserver(client, REAL_KEY, fetches, calls);
    const unsubscribe = observer.subscribe(() => {});
    try {
      // 保存前の一覧が表示されている（取得1回目が完了、連番1）。
      await waitForCalls(() => calls.count, 1);
      fetches[0]!.resolve("保存前の一覧");
      await flush();
      expect(counter.fetchCount(REAL_KEY)).toBe(1);

      // 保存が成功し、App の開始側と同じ流れで監視と準備を
      // 進める：準備中の監視を立て、準備（beginCompletionRefresh）
      // で再取得（連番2）を始め、準備完了時点の連番を境界に
      // して ready 化する。
      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(REAL_KEY);
      const baseline = await beginCompletionRefresh(client, REAL_KEY);
      await waitForCalls(() => calls.count, 2);
      const boundary = counter.fetchCount(REAL_KEY);
      expect(boundary).toBe(2);
      watch = {
        ...watch,
        ready: true,
        prevUpdatedAt: baseline,
        minSettleFetchSeq: boundary,
      };
      // 準備自身の取得（連番2）が進行中の間は待つ。
      const during = judgeWithSeq(client, counter, watch);
      expect(during.lockEvent).toBeNull();
      expect(during.watch).not.toBeNull();
      watch = during.watch ?? watch;

      // 境界の確定直後に、処理自身が解除判定用の再取得を開始
      // する（App の開始側の準備完了と同じ呼び出し）。テスト側
      // の refetchQueries やポーリングは使っていないのに、新しい
      // 取得（連番3）が始まる。
      await startCompletionRefreshSettleFetch(client, REAL_KEY);
      await waitForCalls(() => calls.count, 3);
      expect(counter.fetchCount(REAL_KEY)).toBe(3);

      // 準備自身の取得（連番2）は、再取得の開始時に打ち切られて
      // いるため、その応答では一覧は変わらず、ロックも解けない。
      fetches[1]!.resolve("準備自身の取得の一覧");
      await flush();
      expect(client.getQueryState(REAL_KEY)?.data).toBe("保存前の一覧");
      const afterPrepFetch = judgeWithSeq(client, counter, watch);
      expect(afterPrepFetch.lockEvent).toBeNull();
      expect(afterPrepFetch.watch).not.toBeNull();
      watch = afterPrepFetch.watch ?? watch;

      // 処理自身が開始した再取得（連番3）の成功で初めて解ける。
      await new Promise((r) => setTimeout(r, 2));
      fetches[2]!.resolve("保存後の一覧");
      await flush();
      expect(counter.successFetchSeq(REAL_KEY)).toBe(3);
      const done = judgeWithSeq(client, counter, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubscribe();
      counter.stop();
      client.clear();
    }
  });

  test("⑮ 開始側：処理自身が開始した再取得が失敗すると「一覧を再取得」の案内が出る", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    const calls = { count: 0 };
    const observer = deferredObserver(client, REAL_KEY, fetches, calls);
    const unsubscribe = observer.subscribe(() => {});
    try {
      await waitForCalls(() => calls.count, 1);
      fetches[0]!.resolve("保存前の一覧");
      await flush();

      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(REAL_KEY);
      const baseline = await beginCompletionRefresh(client, REAL_KEY);
      await waitForCalls(() => calls.count, 2);
      const boundary = counter.fetchCount(REAL_KEY);
      expect(boundary).toBe(2);
      watch = {
        ...watch,
        ready: true,
        prevUpdatedAt: baseline,
        minSettleFetchSeq: boundary,
      };

      // 境界の確定直後に処理自身が開始した再取得（連番3）が
      // 失敗する。次の取得（ポーリング等）を待たずに、この失敗
      // で監視が終わり、refresh-failure（＝行に「一覧を再取得」
      // を出す遷移）になる。
      await startCompletionRefreshSettleFetch(client, REAL_KEY);
      await waitForCalls(() => calls.count, 3);
      fetches[2]!.reject(new Error("再取得の失敗"));
      await flush();
      expect(client.getQueryState(REAL_KEY)?.status).toBe("error");
      expect(counter.errorFetchSeq(REAL_KEY)).toBe(3);
      const failed = judgeWithSeq(client, counter, watch);
      expect(failed.lockEvent).toBe("refresh-failure");
      expect(failed.watch).toBeNull();
    } finally {
      unsubscribe();
      counter.stop();
      client.clear();
    }
  });

  test("⑮ 付け替え側：付け替え完了後に処理自身が開始した再取得の成功でロックが解ける", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    const calls = { count: 0 };
    const observer = deferredObserver(client, NEW_REAL_KEY, fetches, calls);
    const unsubscribe = observer.subscribe(() => {});
    try {
      // 付け替え先のキーでは初回取得（連番1）が進行中。
      await waitForCalls(() => calls.count, 1);

      // App の付け替え effect と同じ流れ：監視を準備中として
      // 新しいキーへ付け替え、準備（対象キーのキャンセルと
      // 基準値の設定）を終え、境界を取ってから
      // retargetCompletionRefreshWatch で付け替えを完了させる。
      let watch: CompletionRefreshWatch | null = {
        ...beginCompletionRefreshWatch(REAL_KEY),
        queryKey: NEW_REAL_KEY,
        ready: false,
      };
      const baseline = await beginCompletionRefresh(client, NEW_REAL_KEY);
      await waitForCalls(() => calls.count, 2);
      const boundary = counter.fetchCount(NEW_REAL_KEY);
      expect(boundary).toBe(2);
      watch = retargetCompletionRefreshWatch({
        queryKey: NEW_REAL_KEY,
        newKeyDataUpdatedAt: baseline,
        newKeyFetchSeqBoundary: boundary,
        newKeyFetchStatus:
          client.getQueryState(NEW_REAL_KEY)?.fetchStatus ?? "idle",
        wasPausedNotified: false,
      }).watch;
      expect(watch.ready).toBe(true);
      expect(watch.minSettleFetchSeq).toBe(boundary);
      // 準備自身の取得（連番2）が進行中の間は待つ。
      const during = judgeWithSeq(client, counter, watch);
      expect(during.lockEvent).toBeNull();
      expect(during.watch).not.toBeNull();
      watch = during.watch ?? watch;

      // 付け替えの完了直後に、処理自身が解除判定用の再取得を
      // 開始する（連番3）。テスト側の再取得には頼らない。
      await startCompletionRefreshSettleFetch(client, NEW_REAL_KEY);
      await waitForCalls(() => calls.count, 3);
      expect(counter.fetchCount(NEW_REAL_KEY)).toBe(3);

      await new Promise((r) => setTimeout(r, 2));
      fetches[2]!.resolve("付け替え後の一覧");
      await flush();
      expect(counter.successFetchSeq(NEW_REAL_KEY)).toBe(3);
      const done = judgeWithSeq(client, counter, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubscribe();
      counter.stop();
      client.clear();
    }
  });

  test("⑮ 実データで保存を開始し応答前にデモ表示へ切り替えても、監視は実データキーで作られ実データの取得成功で解ける", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const realFetches: Array<ReturnType<typeof deferred>> = [];
    const realCalls = { count: 0 };
    const demoFetches: Array<ReturnType<typeof deferred>> = [];
    const demoCalls = { count: 0 };
    const realObserver = deferredObserver(
      client,
      REAL_KEY,
      realFetches,
      realCalls,
    );
    const demoObserver = deferredObserver(
      client,
      DEMO_KEY,
      demoFetches,
      demoCalls,
    );
    const unsubReal = realObserver.subscribe(() => {});
    let unsubDemo: (() => void) | null = null;
    try {
      // 実データの一覧が表示されている（取得1回目が完了）。
      await waitForCalls(() => realCalls.count, 1);
      realFetches[0]!.resolve("保存前の実データ一覧");
      await flush();

      // 実データで保存を開始する。保存元の種別は保存開始時点で
      // 捕捉され、成功コールバックまで引き継がれる（App の行は
      // 保存の変数で引き継ぐ）。
      const saveOriginKind = "real" as const;

      // 応答前にデモ表示へ切り替わる：画面の現在キーはデモキー
      // になり、デモの取得が成功する。実データのクエリは
      // 非アクティブになる（オブザーバが外れる）。
      unsubDemo = demoObserver.subscribe(() => {});
      await waitForCalls(() => demoCalls.count, 1);
      demoFetches[0]!.resolve("デモの一覧");
      await flush();
      unsubReal();

      // 保存の応答が届く。監視は応答時点の画面キー（デモ）では
      // なく、保存元の種別（実データ）のキーで作られる。
      const watchKey = completionRefreshWatchKey(DEMO_KEY, saveOriginKind);
      expect(watchKey).toEqual(REAL_KEY);
      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(watchKey);

      // 準備：実データのクエリは非アクティブなため、
      // beginCompletionRefresh の invalidate では取得は始まら
      // ない（境界は連番1のまま）。
      const baseline = await beginCompletionRefresh(client, REAL_KEY);
      await flush();
      expect(realCalls.count).toBe(1);
      const boundary = counter.fetchCount(REAL_KEY);
      expect(boundary).toBe(1);
      watch = {
        ...watch,
        ready: true,
        prevUpdatedAt: baseline,
        minSettleFetchSeq: boundary,
      };
      // デモの取得成功では解けない（判定は対象キー＝実データ
      // の状態だけを読む）。
      const afterDemo = judgeWithSeq(client, counter, watch);
      expect(afterDemo.lockEvent).toBeNull();
      expect(afterDemo.watch).not.toBeNull();
      watch = afterDemo.watch ?? watch;

      // 境界の確定直後に処理自身が開始する再取得は、非アクティブ
      // な実データのクエリでも始まる（type: "all"）。
      await startCompletionRefreshSettleFetch(client, REAL_KEY);
      await waitForCalls(() => realCalls.count, 2);
      expect(counter.fetchCount(REAL_KEY)).toBe(2);

      // その取得の成功で初めてロックが解ける。
      await new Promise((r) => setTimeout(r, 2));
      realFetches[1]!.resolve("保存後の実データ一覧");
      await flush();
      expect(counter.successFetchSeq(REAL_KEY)).toBe(2);
      const done = judgeWithSeq(client, counter, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubDemo?.();
      counter.stop();
      client.clear();
    }
  });

  test("⑮ デモで保存を開始し応答前に実データ表示へ切り替えても、監視はデモキーで作られデモの取得成功で解ける", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const realFetches: Array<ReturnType<typeof deferred>> = [];
    const realCalls = { count: 0 };
    const demoFetches: Array<ReturnType<typeof deferred>> = [];
    const demoCalls = { count: 0 };
    const realObserver = deferredObserver(
      client,
      REAL_KEY,
      realFetches,
      realCalls,
    );
    const demoObserver = deferredObserver(
      client,
      DEMO_KEY,
      demoFetches,
      demoCalls,
    );
    const unsubDemo = demoObserver.subscribe(() => {});
    let unsubReal: (() => void) | null = null;
    try {
      // デモの一覧が表示されている（取得1回目が完了）。デモには
      // 定期取得がないため、この後の取得は処理自身が開始する
      // ものだけになる。
      await waitForCalls(() => demoCalls.count, 1);
      demoFetches[0]!.resolve("保存前のデモ一覧");
      await flush();

      // デモで保存を開始する（種別は保存開始時点で捕捉）。
      const saveOriginKind = "demo" as const;

      // 応答前に実データ表示へ切り替わる：画面の現在キーは
      // 実データキーになり、実データの取得が成功する。デモの
      // クエリは非アクティブになる。
      unsubReal = realObserver.subscribe(() => {});
      await waitForCalls(() => realCalls.count, 1);
      realFetches[0]!.resolve("実データの一覧");
      await flush();
      unsubDemo();

      // 監視は保存元の種別（デモ）のキーで作られる。
      const watchKey = completionRefreshWatchKey(REAL_KEY, saveOriginKind);
      expect(watchKey).toEqual(DEMO_KEY);
      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(watchKey);

      // 準備：デモのクエリは非アクティブなため、invalidate では
      // 取得は始まらない（境界は連番1のまま）。
      const baseline = await beginCompletionRefresh(client, DEMO_KEY);
      await flush();
      expect(demoCalls.count).toBe(1);
      const boundary = counter.fetchCount(DEMO_KEY);
      expect(boundary).toBe(1);
      watch = {
        ...watch,
        ready: true,
        prevUpdatedAt: baseline,
        minSettleFetchSeq: boundary,
      };
      // 実データの取得成功では解けない。
      const afterReal = judgeWithSeq(client, counter, watch);
      expect(afterReal.lockEvent).toBeNull();
      expect(afterReal.watch).not.toBeNull();
      watch = afterReal.watch ?? watch;

      // 境界の確定直後に処理自身が開始する再取得で、デモの
      // 取得（連番2）が始まる。
      await startCompletionRefreshSettleFetch(client, DEMO_KEY);
      await waitForCalls(() => demoCalls.count, 2);
      expect(counter.fetchCount(DEMO_KEY)).toBe(2);

      await new Promise((r) => setTimeout(r, 2));
      demoFetches[1]!.resolve("保存後のデモ一覧");
      await flush();
      expect(counter.successFetchSeq(DEMO_KEY)).toBe(2);
      const done = judgeWithSeq(client, counter, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubReal?.();
      counter.stop();
      client.clear();
    }
  });
});

describe("存在しない保存元キーと開始の共通管理（QueryClient、10回目レビュー指摘）", () => {
  const REAL_KEY = ["items", "real", 1000] as const;
  const DEMO_KEY = ["items", "demo", 1000] as const;
  const NEW_REAL_KEY = ["items", "real", 2000] as const;

  const deferred = () => {
    let resolve!: (value: string) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };
  const waitForCalls = async (calls: () => number, want: number) => {
    for (let i = 0; i < 50 && calls() < want; i++) {
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(calls()).toBe(want);
  };
  const judgeWithSeq = (
    client: QueryClient,
    counter: ReturnType<typeof createSummaryFetchCounter>,
    watch: CompletionRefreshWatch,
  ) => {
    const s = client.getQueryState(watch.queryKey);
    const state: SummaryQueryRefreshState | undefined =
      s == null
        ? undefined
        : {
            fetchStatus: s.fetchStatus,
            status: s.status,
            dataUpdatedAt: s.dataUpdatedAt,
            successFetchSeq: counter.successFetchSeq(watch.queryKey),
            errorFetchSeq: counter.errorFetchSeq(watch.queryKey),
          };
    return nextCompletionRefreshWatch(watch, state);
  };

  test("⑯ デモ中にreportSeenMsが進み、新しい実データキーはキャッシュにないケースでも、保存元のqueryFnでクエリを作成して監視が完結する", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const starter = createCompletionRefreshSettleFetchStarter(client);
    const realFetches: Array<ReturnType<typeof deferred>> = [];
    const realCalls = { count: 0 };
    const demoFetches: Array<ReturnType<typeof deferred>> = [];
    const demoCalls = { count: 0 };
    const newRealFetches: Array<ReturnType<typeof deferred>> = [];
    const newRealCalls = { count: 0 };
    const observerFor = (
      queryKey: readonly unknown[],
      fetches: Array<ReturnType<typeof deferred>>,
      calls: { count: number },
    ) =>
      new QueryObserver(client, {
        queryKey,
        queryFn: () => {
          calls.count += 1;
          const d = deferred();
          fetches.push(d);
          return d.promise;
        },
        retry: false,
        staleTime: 0,
      });
    const realObserver = observerFor(REAL_KEY, realFetches, realCalls);
    const demoObserver = observerFor(DEMO_KEY, demoFetches, demoCalls);
    const unsubReal = realObserver.subscribe(() => {});
    let unsubDemo: (() => void) | null = null;
    try {
      // 実データの一覧が表示されている（旧 reportSeenMs のキー）。
      await waitForCalls(() => realCalls.count, 1);
      realFetches[0]!.resolve("保存前の実データ一覧");
      await flush();

      // 実データで保存を開始する（種別は開始時点で捕捉）。
      const saveOriginKind = "real" as const;

      // 応答前にデモ表示へ切り替わり、実データは非アクティブに。
      unsubDemo = demoObserver.subscribe(() => {});
      await waitForCalls(() => demoCalls.count, 1);
      demoFetches[0]!.resolve("デモの一覧");
      await flush();
      unsubReal();

      // デモ表示のまま報告タブを離れ、reportSeenMs が 1000→2000
      // へ進む。画面の現在キーは ["items","demo",2000]。
      const currentKey = ["items", "demo", 2000] as const;

      // 保存の応答が届く。監視キーは保存元（real）＋現在の
      // reportSeenMs（2000）で、新しい実データキーはキャッシュ
      // に存在しない。
      const watchKey = completionRefreshWatchKey(currentKey, saveOriginKind);
      expect(watchKey).toEqual(NEW_REAL_KEY);
      expect(client.getQueryState(NEW_REAL_KEY)).toBeUndefined();

      // 準備：存在しないキーへの cancel／invalidate は空振りで、
      // 取得は始まらない（境界は連番0）。
      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(watchKey);
      const baseline = await beginCompletionRefresh(client, NEW_REAL_KEY);
      await flush();
      expect(baseline).toBe(0);
      expect(counter.fetchCount(NEW_REAL_KEY)).toBe(0);
      watch = {
        ...watch,
        ready: true,
        prevUpdatedAt: baseline,
        minSettleFetchSeq: counter.fetchCount(NEW_REAL_KEY),
      };

      // 従来の refetchQueries だけでは存在しないキーの取得は
      // 始まらない（今回の指摘の再現）。
      await startCompletionRefreshSettleFetch(client, NEW_REAL_KEY);
      await flush();
      expect(client.getQueryState(NEW_REAL_KEY)).toBeUndefined();
      expect(newRealCalls.count).toBe(0);

      // スターターは保存元の queryFn で対象クエリを明示的に
      // 作成し、取得を開始する（連番1）。
      await starter.start(NEW_REAL_KEY, {
        minSettleFetchSeq: watch.minSettleFetchSeq,
        queryFn: () => {
          newRealCalls.count += 1;
          const d = deferred();
          newRealFetches.push(d);
          return d.promise;
        },
      });
      await waitForCalls(() => newRealCalls.count, 1);
      expect(client.getQueryState(NEW_REAL_KEY)).toBeDefined();
      expect(counter.fetchCount(NEW_REAL_KEY)).toBe(1);
      // 取得が進行中の間は待つ。
      const during = judgeWithSeq(client, counter, watch);
      expect(during.lockEvent).toBeNull();
      watch = during.watch ?? watch;

      // 作成されたクエリの取得成功で監視が完結する。
      await new Promise((r) => setTimeout(r, 2));
      newRealFetches[0]!.resolve("保存後の実データ一覧");
      await flush();
      expect(counter.successFetchSeq(NEW_REAL_KEY)).toBe(1);
      const done = judgeWithSeq(client, counter, watch);
      expect(done.lockEvent).toBe("refresh-success");
      expect(done.watch).toBeNull();
    } finally {
      unsubDemo?.();
      counter.stop();
      client.clear();
    }
  });

  test("⑯ 開始側と付け替え側をまたいでも、同じキーの進行中の開始は共有され、発行済みの取得は新しい境界では共有されない", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const starter = createCompletionRefreshSettleFetchStarter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    const calls = { count: 0 };
    const observer = new QueryObserver(client, {
      queryKey: REAL_KEY,
      queryFn: () => {
        calls.count += 1;
        const d = deferred();
        fetches.push(d);
        return d.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await waitForCalls(() => calls.count, 1);
      fetches[0]!.resolve("保存前の一覧");
      await flush();
      expect(counter.fetchCount(REAL_KEY)).toBe(1);

      // 開始側と付け替え側がほぼ同時に同じキーの開始を呼ぶ
      // （境界はどちらも連番1）。進行中の開始は共有され、取得は
      // 1回（連番2）だけ始まる。
      const p1 = starter.start(REAL_KEY, { minSettleFetchSeq: 1 });
      const p2 = starter.start(REAL_KEY, { minSettleFetchSeq: 1 });
      expect(p2).toBe(p1);
      await Promise.all([p1, p2]);
      await waitForCalls(() => calls.count, 2);
      await flush();
      expect(calls.count).toBe(2);
      expect(counter.fetchCount(REAL_KEY)).toBe(2);

      // 発行済みの取得（連番2）は、新しい境界（連番2）に対しては
      // 共有されない：開始し直すと新しい取得（連番3）が始まる。
      fetches[1]!.resolve("保存後の一覧");
      await flush();
      await starter.start(REAL_KEY, { minSettleFetchSeq: 2 });
      await waitForCalls(() => calls.count, 3);
      expect(counter.fetchCount(REAL_KEY)).toBe(3);
      fetches[2]!.resolve("次の保存後の一覧");
      await flush();
    } finally {
      unsubscribe();
      counter.stop();
      client.clear();
    }
  });
});

describe("未作成キーの取得失敗と発行直後の共有（QueryClient、11回目レビュー指摘）", () => {
  const REAL_KEY = ["items", "real", 1000] as const;
  const NEW_REAL_KEY = ["items", "real", 2000] as const;

  const deferred = () => {
    let resolve!: (value: string) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  };
  const flush = async () => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  };
  const waitForCalls = async (calls: () => number, want: number) => {
    for (let i = 0; i < 50 && calls() < want; i++) {
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(calls()).toBe(want);
  };
  const judgeWithSeq = (
    client: QueryClient,
    counter: ReturnType<typeof createSummaryFetchCounter>,
    watch: CompletionRefreshWatch,
  ) => {
    const s = client.getQueryState(watch.queryKey);
    const state: SummaryQueryRefreshState | undefined =
      s == null
        ? undefined
        : {
            fetchStatus: s.fetchStatus,
            status: s.status,
            dataUpdatedAt: s.dataUpdatedAt,
            successFetchSeq: counter.successFetchSeq(watch.queryKey),
            errorFetchSeq: counter.errorFetchSeq(watch.queryKey),
          };
    return nextCompletionRefreshWatch(watch, state);
  };

  test("⑰ 未作成キーの取得が失敗しても未処理のPromise拒否を出さず、再取得案内へ進む", async () => {
    // fetchQuery が client 既定の retry を継がないよう、retry
    // なしのクライアントで失敗を即時に確定させる。
    const client = new QueryClientImpl({
      defaultOptions: { queries: { retry: false } },
    });
    const counter = createSummaryFetchCounter(client);
    const starter = createCompletionRefreshSettleFetchStarter(client);
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandled.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      expect(client.getQueryState(NEW_REAL_KEY)).toBeUndefined();
      let watch: CompletionRefreshWatch | null =
        beginCompletionRefreshWatch(NEW_REAL_KEY);
      const baseline = await beginCompletionRefresh(client, NEW_REAL_KEY);
      expect(baseline).toBe(0);
      watch = {
        ...watch,
        ready: true,
        prevUpdatedAt: baseline,
        minSettleFetchSeq: counter.fetchCount(NEW_REAL_KEY),
      };

      // 保存元の queryFn で未作成キーを作成するが、その取得が
      // 通信エラーで失敗する。
      let queryFnCalls = 0;
      await starter.start(NEW_REAL_KEY, {
        minSettleFetchSeq: watch.minSettleFetchSeq,
        queryFn: () => {
          queryFnCalls += 1;
          return Promise.reject(new Error("通信エラー"));
        },
      });
      expect(queryFnCalls).toBe(1);
      await waitForCalls(() => counter.errorFetchSeq(NEW_REAL_KEY), 1);
      await flush();

      // 失敗はキャッシュ経由で判定され、再取得案内へ進む。
      const done = judgeWithSeq(client, counter, watch);
      expect(done.lockEvent).toBe("refresh-failure");
      expect(done.watch).toBeNull();

      // fetchQuery の拒否が未処理の Promise 拒否になっていない。
      await new Promise((r) => setTimeout(r, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
      counter.stop();
      client.clear();
    }
  });

  test("⑰ 取得発行の通知直後に同じキーを新しい境界で呼び出すと、発行済みの取得は共有されず新しい取得が始まる", async () => {
    const client = new QueryClientImpl();
    const counter = createSummaryFetchCounter(client);
    const starter = createCompletionRefreshSettleFetchStarter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    const calls = { count: 0 };
    let secondStart: Promise<void> | null = null;
    const observer = new QueryObserver(client, {
      queryKey: REAL_KEY,
      queryFn: () => {
        calls.count += 1;
        const d = deferred();
        fetches.push(d);
        if (calls.count === 2 && secondStart == null) {
          // 処理自身の再取得（連番2）が発行された直後（その取得
          // はまだ完了していない）。同じキーを新しい境界
          // （連番2）で呼び出す。発行済みの取得の連番2は境界2を
          // 超えないため、共有されてはならない（先行取得の成功
          // まで待たずに確認する）。
          secondStart = starter.start(REAL_KEY, {
            minSettleFetchSeq: 2,
          });
        }
        return d.promise;
      },
      retry: false,
      staleTime: 0,
    });
    const unsubscribe = observer.subscribe(() => {});
    try {
      await waitForCalls(() => calls.count, 1);
      fetches[0]!.resolve("保存前の一覧");
      await flush();
      expect(counter.fetchCount(REAL_KEY)).toBe(1);

      // 境界1で開始する。連番2の取得が発行され、その queryFn の
      // 中から境界2で再度 start が呼ばれる。
      await starter.start(REAL_KEY, { minSettleFetchSeq: 1 });
      expect(secondStart).not.toBeNull();

      // 共有されていなければ、2回目の開始が連番2の取得を打ち
      // 切って連番3の取得を発行する。
      await waitForCalls(() => calls.count, 3);
      expect(counter.fetchCount(REAL_KEY)).toBe(3);
      await secondStart;
      fetches[2]!.resolve("新しい境界の取得結果");
      await flush();
    } finally {
      unsubscribe();
      counter.stop();
      client.clear();
    }
  });

  test("⑱ 未作成キーで最初のstart()が戻った直後に発行済みの連番を境界として再度start()すると、新しい取得が始まる", async () => {
    const client = new QueryClientImpl({
      defaultOptions: { queries: { retry: false } },
    });
    const counter = createSummaryFetchCounter(client);
    const starter = createCompletionRefreshSettleFetchStarter(client);
    const fetches: Array<ReturnType<typeof deferred>> = [];
    let queryFnCalls = 0;
    const queryFn = () => {
      queryFnCalls += 1;
      const d = deferred();
      fetches.push(d);
      return d.promise;
    };
    try {
      expect(client.getQueryState(NEW_REAL_KEY)).toBeUndefined();

      // 空のキャッシュから start() を呼び、完了を待たない。
      // fetchQuery は同期的に取得（連番1）を発行する。
      void starter.start(NEW_REAL_KEY, {
        minSettleFetchSeq: 0,
        queryFn,
      });
      expect(queryFnCalls).toBe(1);
      expect(counter.fetchCount(NEW_REAL_KEY)).toBe(1);

      // 発行済みの連番1を境界として、同じキーを再度 start()
      // する。連番1は境界1を超えないため、発行済みの取得を
      // 共有してはならず、新しい取得が始まらなければなら
      // ない。修正前はエントリ登録が fetch 通知より後だった
      // ため issuedFetchSeq が null のままとなり、未発行とし
      // て共有されて新しい取得が始まらなかった。
      void starter.start(NEW_REAL_KEY, {
        minSettleFetchSeq: 1,
        queryFn,
      });
      await waitForCalls(() => queryFnCalls, 2);
      expect(counter.fetchCount(NEW_REAL_KEY)).toBe(2);

      fetches[1]!.resolve("新しい取得の結果");
      await flush();
    } finally {
      counter.stop();
      client.clear();
    }
  });
});
