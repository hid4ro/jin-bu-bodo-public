// 検証タブ「確認・修正」欄の対象抽出（純粋関数。bun test で検証）。
// 2026-11-23、item 181 subtask 965（Codex先生への相談6「検証タブの
// 「問題」ドーナツグラフ」、codex_queue_refine_20261122.md）：ドーナツ
// グラフを外し、対応が必要な項目だけを2つの一覧で出す。
// - 案件の完了確認：サブタスクが全て完了しているのに案件が未完了の
//   まま開いているもの（旧 computeValidationIssues の「全完了なのに
//   未完了」と同じ条件）。案件名・サブタスクの完了数・案件の現在状態
//   を出し、完了・継続・次の作業追加を選べる。
// - 失敗原因の記録待ち：初回で完了しなかった完了サブタスクのうち、
//   失敗の原因ジャンルが未記録のもの。サブタスク名・案件名・失敗日時
//   を出し、原因をその場で入力できる。
// - 「不明」の扱い（相談6の「溜めないための扱い」より）：原因として
//   「不明」と記録したものは記録待ちから外す。failure_cause が null
//   のものだけが記録待ち。旧ルール（null または「不明」を未記録扱い）
//   とは違うため、テストで固定する。※要確認：2026-11-23 現在の
//   3件（sub 201・237・374）は全て 2026-11-18 の深掘り分類で
//   「不明」と確定済みの行のため、このルールでは一覧は 0 件になる。
//   設計書の「3件」は旧ルールでの件数。
// - 母集団はどちらも検証スコープ（転職活動カテゴリを除く）。
// - 常設ミッションは完了確認の対象にしない（相談6の「溜めないため
//   の扱い」より：常設案件は完了条件が残数0で、次回見直し時刻で
//   扱う。サブタスクが全完了でも案件を完了にする判断にはならない）。
// 元の配列は書き換えない。

import { hashKey, type QueryClient } from "@tanstack/react-query";

export type VerificationReviewSubtask = {
  id: number;
  title: string;
  done: boolean;
  first_pass: boolean | null;
  failure_cause: string | null;
  end_at: string | null;
  updated_at: string;
};

export type VerificationReviewItem = {
  id: number;
  title: string;
  category: string;
  status: string | null;
  /** 常設ミッション（招待コード配布など）かどうか。 */
  isPermanentMission: boolean;
  subtasks: readonly VerificationReviewSubtask[];
};

/** 検証スコープ：転職活動カテゴリは自動タスクの検証対象外
    （verificationScopeItems と同じ条件）。 */
export function isVerificationScopeItem(
  item: Pick<VerificationReviewItem, "category">,
): boolean {
  return item.category !== "転職活動";
}

/** 案件の完了確認の対象：サブタスクが1件以上あり全て完了し、案件が
    未完了（status が「完了」でない）で、常設ミッションでないもの。
    入力順を保つ。 */
export function completionReviewTargets<T extends VerificationReviewItem>(
  items: readonly T[],
): Array<{ item: T; doneCount: number; totalCount: number }> {
  const out: Array<{ item: T; doneCount: number; totalCount: number }> = [];
  for (const item of items) {
    if (!isVerificationScopeItem(item)) continue;
    if (item.isPermanentMission) continue;
    if (item.subtasks.length === 0) continue;
    if (!item.subtasks.every((s) => s.done)) continue;
    if (item.status === "完了") continue;
    out.push({
      item,
      doneCount: item.subtasks.length,
      totalCount: item.subtasks.length,
    });
  }
  return out;
}

/** 失敗の日時：実績の終了日時、無ければ更新日時。表示用の
    フォーマットは呼び出し側で行う。 */
export function failureDateIso(
  sub: Pick<VerificationReviewSubtask, "end_at" | "updated_at">,
): string {
  return sub.end_at ?? sub.updated_at;
}

/** 失敗原因の記録待ちの対象：初回で完了しなかった完了サブタスクの
    うち、失敗の原因ジャンルが未記録（failure_cause が null）のもの。
    「不明」と記録済みのものは含まない（上記の「不明」の扱いを参照）。
    失敗日時の新しい順に並べる（同日時はサブタスク id 順）。 */
export function failureCauseReviewTargets<
  T extends VerificationReviewItem,
>(
  items: readonly T[],
): Array<{ item: T; sub: VerificationReviewSubtask }> {
  const out: Array<{ item: T; sub: VerificationReviewSubtask }> = [];
  for (const item of items) {
    if (!isVerificationScopeItem(item)) continue;
    for (const sub of item.subtasks) {
      if (!sub.done) continue;
      if (sub.first_pass !== false) continue;
      if (sub.failure_cause != null) continue;
      out.push({ item, sub });
    }
  }
  return out.sort((a, b) => {
    const ta = failureDateIso(a.sub);
    const tb = failureDateIso(b.sub);
    if (ta !== tb) return tb < ta ? -1 : 1;
    return a.sub.id - b.sub.id;
  });
}

/** 案件の完了確認の1行のコピー用テキスト（2026-11-23、item 181
    subtask 1239）：行に表示している内容（案件名・サブタスクの完了数・
    案件の現在状態）をそのまま写す。現在状態のラベルは表示側
    （statusLabelText）で作ったものを渡す。 */
export function completionReviewCopyText(
  target: {
    item: Pick<VerificationReviewItem, "title">;
    doneCount: number;
    totalCount: number;
  },
  statusLabel: string,
): string {
  const lines: string[] = [];
  lines.push("【確認お願い】進捗ボードの案件の完了を確認してほしい");
  lines.push(`■ ${target.item.title}`);
  lines.push(`サブタスク：${target.doneCount}/${target.totalCount} 完了`);
  lines.push(`現在：${statusLabel}`);
  return lines.join("\n");
}

/** 失敗原因の記録待ちの1行のコピー用テキスト（2026-11-23、item 181
    subtask 1239）：行に表示している内容（サブタスク名・案件名・失敗
    日時）をそのまま写す。失敗日時の表示は呼び出し側（fmtDateTime）
    で作ったものを渡す（日時が取れなければ「日時不明」）。 */
export function failureCauseReviewCopyText(
  target: {
    item: Pick<VerificationReviewItem, "title">;
    sub: Pick<VerificationReviewSubtask, "title">;
  },
  failedAtLabel: string,
): string {
  const lines: string[] = [];
  lines.push("【確認お願い】進捗ボードの失敗原因を記録してほしい");
  lines.push(`■ ${target.sub.title}`);
  lines.push(`案件：${target.item.title}`);
  lines.push(`失敗日時：${failedAtLabel}`);
  return lines.join("\n");
}

/** 検証の4グループのデフォルト開閉（タブ集約T3・subtask 1857）。
    開くのは「完了確認レビュー」だけ（対象がある時）。completionTotal
    は「継続する」で隠す前の件数で、隠したものが残る間も開く（旧
    reviewSectionVisibility の「隠したものが残る間は欄は残る」規則
    の継承）。 */
export type VerificationGroupId = "now" | "completion" | "failure" | "history";
export function verificationGroupDefaultOpen(
  group: VerificationGroupId,
  completionTotal: number,
): boolean {
  return group === "completion" && completionTotal > 0;
}

/** 検証グループ見出しの件数（AI Studioレビュー・中④、subtask 1985）。
    集計グラフ入りのグループ（失敗記録・学び／履歴・月次・その他）は、
    確認対象が0件のときに「0件」と出さない（グラフがあるのに0件は
    実態とズレる）。完了確認レビューは一覧だけが中身なので0件も出す。
    showZero が true のグループは0件でも件数を返し、false のグループ
    は0件のとき undefined を返す。 */
export function verificationGroupCount(
  listLength: number,
  showZero: boolean,
): number | undefined {
  return listLength > 0 || showZero ? listLength : undefined;
}

/** 検証グループの自動で開く判定（AI Studioレビュー・中④、subtask
    1985）。ポーリングで対象が増えて defaultOpen が false→true に
    変わった回だけ開く。利用者が手で閉じたまま（defaultOpen が true
    のまま）のときは開き直さない。 */
export function shouldAutoOpenVerificationGroup(
  prevDefaultOpen: boolean,
  defaultOpen: boolean,
): boolean {
  return !prevDefaultOpen && defaultOpen;
}

/** 完了確認の1行の保存ロック（2026-11-23、item 181 subtask 1180、
    subtask 965 の再レビュー指摘（中2件）の修正）。ロックは行の中の
    useState ではなく、タブ切替で破棄されない親（App）で案件IDごと
    に持つ。行は検証タブを離れるとアンマウントされ、戻ると useMutation
    も useState も初期状態から始まるため、行の中だけでは「保存中に
    タブを離れて戻る」抜け道を塞げない。保存の応答（onMutate・
    onSuccess・onError）は Mutation オブジェクト自身で await される
    ため、行がアンマウントされた後に保存が終わっても発火し、親の
    ロックは更新される（@tanstack/query-core 5.100 の mutation.js
    を実地確認）。そのため saving は保存開始時に立て、保存の応答が
    返るまで下ろさない。
    - saving：保存リクエストの処理中（保存開始〜応答返却）。
    - refreshing：保存成功後、一覧の再取得を待っている間。
    - refreshFailed：一覧の再取得に失敗し、再取得待ちの間。
      refreshing を立てたままにし、最新の表示が確認できるまで
      ロックを解かない。invalidateQueries は既定では再取得の失敗を
      握りつぶして解決するため、呼び出し側で throwOnError: true
      を渡して失敗を検知する（同 5.100 の queryClient.js を実地確認）。
    - paused（一時停止）：保存直後にオフラインになると、再取得が
      paused になる。invalidateQueries の Promise は paused の
      クエリを Promise.resolve() に置き換えて解決するため（同
      5.100 の refetchQueries を実地確認。throwOnError: true でも
      一時停止はエラーにならない）、その解決を成功として扱っては
      いけない。解除条件は「対象の listSummary が実際に成功し、
      新しい一覧が反映されたこと」だけにする（refreshOutcomeForSummary
      を参照）。paused の間はロックを立てたまま待つ。item 181
      subtask 1182、subtask 965 の再々レビュー指摘（中1件）の修正。
    - 監視の置き場所（2026-11-23、item 181 subtask 1185、再々々
      レビュー指摘（中1件）の修正）：再取得の開始と監視は行の中に
      置かない。保存の応答（onSuccess）は行の Mutation が返すため、
      行がアンマウントされた後に保存が終わると、行のクロージャが
      掴んでいる summaryQueryKey は古いままになる。報告タブを経由
      すると reportLastSeenMs が変わってキーが切り替わり、旧クエリ
      は非アクティブで既定の invalidateQueries では再取得されない
      ため、旧キーを監視し続ける行側の仕組みではロックが解けない。
      そこで再取得の開始と監視は、タブ切替で破棄されない App に
      置く（nextCompletionRefreshWatch／
      retargetCompletionRefreshWatch を参照）。保存成功時点で画面が
      使っている現在のキーを対象にし、待機中にキーが変わったら
      新しいキーへ監視を付け替える。解除条件は「保存後に始まった
      取得の成功」だけ。行は保存の応答が来たら親へ onRefresh を
      呼ぶだけで、購読は持たない。
    - 対象キーと準備中フラグ（2026-11-23、item 181 subtask 1190、
      subtask 965 の再々々々々レビュー（5回目）指摘（中1件）の
      修正）：監視は対象キーと準備中フラグを持ち、成否の判定は
      対象キーの状態だけで行い、対象キーのキャンセルと基準値の
      設定が終わるまでは判定しない。付け替えは reportSeenMs
      以外が同じキー同士だけに限り、実データ⇔デモの切り替えでは
      付け替えない（実データの保存ロックは実データのサマリ取得
      だけで解除する）。詳細は CompletionRefreshWatch のコメント
      を参照。
    ロックが空になった案件の行は表から取り除き、表が育ち続けない
    ようにする。テストは bun test（verificationReview.test.ts）で回す。 */
export type CompletionRowLock = {
  /** 保存リクエストの処理中か。 */
  saving: boolean;
  /** 保存成功後、一覧の再取得を待っているか。 */
  refreshing: boolean;
  /** 一覧の再取得に失敗し、再取得待ちか。 */
  refreshFailed: boolean;
  /** 保存後の再取得がオフラインで一時停止しているか。paused の間
      だけ行に「保存しました。接続が戻ると一覧を更新します」と出す
      （2026-11-23、item 181 subtask 1185、再々々レビューの質問(4)
      への回答。合格条件ではないが先生が「付けるのがよい」とした
      表示改善）。 */
  paused: boolean;
};

/** ロック無し（行が空き状態）の値。 */
export const EMPTY_COMPLETION_ROW_LOCK: CompletionRowLock = {
  saving: false,
  refreshing: false,
  refreshFailed: false,
  paused: false,
};

/** ロックの遷移イベント。 */
export type CompletionRowLockEvent =
  | "save-start"
  | "save-error"
  | "save-success"
  | "refresh-start"
  | "refresh-success"
  | "refresh-failure"
  | "refresh-paused"
  /** 一時停止から取得が再開した（2026-11-23、item 181 subtask 1187、
      再々々々レビューの軽微な表示修正）。行の paused だけを下ろす。 */
  | "refresh-resumed";

/** ロックの状態遷移（純粋関数）。 */
export function nextCompletionRowLock(
  lock: CompletionRowLock,
  event: CompletionRowLockEvent,
): CompletionRowLock {
  switch (event) {
    case "save-start":
      // 保存開始：前の再取得失敗が残っていても、今回の保存を優先する。
      return {
        saving: true,
        refreshing: false,
        refreshFailed: false,
        paused: false,
      };
    case "save-error":
      // 保存が失敗したら一覧は変わらないため、ロックは要らない。
      return EMPTY_COMPLETION_ROW_LOCK;
    case "save-success":
      // 保存成功：一覧の再取得が終わるまでロックを続ける。
      return {
        saving: false,
        refreshing: true,
        refreshFailed: false,
        paused: false,
      };
    case "refresh-start":
      // 再取得の開始（保存直後・「一覧を再取得」・再マウント時の再確認）。
      // 失敗フラグはこの回の成否で付け直すため、ここでは下ろす。
      // 一時停止フラグもこの回の状態で付け直すため下ろす。
      return {
        saving: false,
        refreshing: true,
        refreshFailed: false,
        paused: false,
      };
    case "refresh-success":
      // 最新の一覧が取れた時点で解除する。
      return EMPTY_COMPLETION_ROW_LOCK;
    case "refresh-failure": {
      // 再取得に失敗したら、ロックは立てたまま失敗フラグを立てる。
      // ボタンは止めたまま「一覧を再取得」を出す。ただし、再取得が
      // 2本並走して先に成功した方がロックを解いた後に、遅れた方の
      // 失敗が届くことがある（保存直後の再取得と再マウント時の再確認
      // の並走）。その時は一覧は最新のため、ロックを立て直さない。
      // 失敗は一時停止ではないため paused は下ろす（失敗の案内を出す）。
      if (!lock.refreshing) return lock;
      return {
        saving: false,
        refreshing: true,
        refreshFailed: true,
        paused: false,
      };
    }
    case "refresh-paused": {
      // 一時停止は成功でも失敗でもない。再接続後の取得成功まで
      // ロックを立てたまま待つ。ロックが既に空の時に遅れて届いた
      // ものでは、立て直さない（refresh-failure と同じガード）。
      // refreshFailed はそのまま残す（失敗フラグが立っている時に
      // 一時停止が届いても、「一覧を再取得」を隠さない）。
      // paused を立て、行に「保存しました。接続が戻ると一覧を
      // 更新します」と出せるようにする（subtask 1185、質問(4)）。
      if (!lock.refreshing) return lock;
      return {
        saving: false,
        refreshing: true,
        refreshFailed: lock.refreshFailed,
        paused: true,
      };
    }
    case "refresh-resumed": {
      // 一時停止から取得が再開した（2026-11-23、item 181 subtask
      // 1187、再々々々レビューの軽微な表示修正）。「一時停止中だけ」
      // の表示に合わせ、行の paused だけを下ろす。ロックは立てた
      // ままにし、取得の成否が決まるまで待つ。ロックが既に空の時に
      // 遅れて届いたものでは、何もしない。
      if (!lock.refreshing) return lock;
      return { ...lock, paused: false };
    }
  }
}

/** 案件IDごとのロック表の更新（純粋関数）。ロックが空になった案件
    の行は表から取り除く。 */
export function updateCompletionRowLocks(
  locks: Readonly<Record<number, CompletionRowLock>>,
  itemId: number,
  event: CompletionRowLockEvent,
): Record<number, CompletionRowLock> {
  const next = nextCompletionRowLock(
    locks[itemId] ?? EMPTY_COMPLETION_ROW_LOCK,
    event,
  );
  if (
    !next.saving &&
    !next.refreshing &&
    !next.refreshFailed &&
    !next.paused
  ) {
    if (!(itemId in locks)) return locks as Record<number, CompletionRowLock>;
    const { [itemId]: _removed, ...rest } = locks;
    return rest;
  }
  return { ...locks, [itemId]: next };
}

/** 一覧（listSummary）の再取得の成否判定（2026-11-23、item 181
    subtask 1182、subtask 965 の再々レビュー指摘（中1件）の修正）。
    解除条件は「対象の listSummary が実際に成功し、新しい一覧が
    反映されたこと」。保存前の dataUpdatedAt を渡し、その値より
    進んだ成功だけを成功とする。
    - paused：一時停止は成功でも失敗でもない。再接続後の取得成功
      まで待つ（"waiting" を返す）。dataUpdatedAt が進んでいても、
      paused の間は取得が完了していないため成功としない。
    - fetching：まだ取得中。待つ。
    - error（取得中でない）：失敗。再取得待ちにする。ただしリトライ
      中（fetching）は失敗としない。
    - success でも dataUpdatedAt が進んでいない：保存後に始まった
      取得の成功ではない（保存前の取得が遅れて届いた等）。待つ。
    - クエリがキャッシュに無い：取得が始まっていない。待つ。
    呼び出し側はこの判定をクエリキャッシュの購読で回し、"success"
    で初めてロックを解く。invalidateQueries の Promise は使わない
    （paused の時に成功を待たずに解決するため）。 */
/** サマリ（一覧）のクエリキーの型（2026-11-23、item 181
    subtask 1198 で App に明示し、subtask 1201（8回目レビュー
    指摘の軽微2の残り）でこのファイルへ移した）：reportSeenMs
    以外の要素は文字列で、数値要素は reportSeenMs だけである
    ことを型で保証する。isRetargetableSummaryKey は「キー内の
    唯一の数値要素が reportSeenMs」という前提で付け替え可否を
    判定するため、この保証が崩れると、別の数値要素の違いを
    reportSeenMs の変化と誤認しかねない。App の summaryQueryKey
    と、取得連番の数え上げ（createSummaryFetchCounter）の両方
    がこの型を使う。 */
export type SummaryQueryKey = readonly [string, "demo" | "real", number];

export type SummaryQueryRefreshState = {
  /** 取得の進行状態。 */
  fetchStatus: "idle" | "fetching" | "paused";
  /** クエリの状態。 */
  status: "success" | "error" | "pending";
  /** 最後にデータが更新された時刻（ミリ秒）。 */
  dataUpdatedAt: number;
  /** 現在の dataUpdatedAt を作った取得の連番
      （createSummaryFetchCounter 由来）。監視の境界
      （minSettleFetchSeq）と比べて、その成功が境界より後に
      始まった取得のものかどうかを判定する。無い場合は連番で
      判定せず、dataUpdatedAt だけで判定する（従来の呼び出し
      互換）。 */
  successFetchSeq?: number;
  /** 現在のエラー状態を作った取得の連番
      （createSummaryFetchCounter 由来）。成功と同じく境界と
      比べて判定する。無い場合は連番で判定しない。 */
  errorFetchSeq?: number;
};

/** 一覧の再取得の判定結果。 */
export type RefreshOutcome = "waiting" | "success" | "failure";

export function refreshOutcomeForSummary(
  prevDataUpdatedAt: number,
  state: SummaryQueryRefreshState | undefined,
): RefreshOutcome {
  if (state == null) return "waiting";
  // 一時停止は成功でも失敗でもない。再接続まで待つ。
  if (state.fetchStatus === "paused") return "waiting";
  // 取得中（リトライ中を含む）は、成否が決まるまで待つ。
  if (state.fetchStatus === "fetching") return "waiting";
  // 取得が終わってエラーなら失敗。
  if (state.status === "error") return "failure";
  // 成功は、保存前の値より dataUpdatedAt が進んだものだけ。
  if (state.status === "success" && state.dataUpdatedAt > prevDataUpdatedAt) {
    return "success";
  }
  return "waiting";
}

/** 保存後の一覧再取得の監視（2026-11-23、item 181 subtask 1185、
    subtask 965 の再々々レビュー指摘（中1件）の修正）。監視は行の中
    ではなく、タブ切替で破棄されない App に置く（上のロックの
    コメント「監視の置き場所」を参照）。App はクエリキャッシュの
    購読でこの判定を回し、"success" / "failure" で監視を外して
    ロックを解く。
    対象キーと準備中フラグ（2026-11-23、item 181 subtask 1190、
    subtask 965 の再々々々々レビュー（5回目）指摘（中1件・軽微1件）
    の修正）：監視は対象キー（queryKey）を持ち、成否の判定はその
    キーの状態だけで行う。以前の実装は基準時刻だけを持ち、購読が
    その時点の現在のキー（summaryQueryKeyRef.current）の状態を
    読んでいたため、次の穴があった。
    - 付け替え処理がキャンセルと再取得の開始を待っている間も、
      購読は旧キーの基準時刻で新キーの状態を判定できた。
    - 実データの保存後にデモ表示へ切り替えると、付け替え完了後も
      デモ用サマリの取得成功で実データ側のロックが解除された。
      実データ表示に戻った際、保存前のキャッシュが残っていれば、
      古い行で「完了にする」を押せた。
    対策は次の通り。
    - 監視に対象キーを持たせ、購読は監視の対象キーの状態だけを
      読む。実データの保存ロックは実データのサマリ取得だけで
      解除する。
    - 監視に準備中フラグ（ready）を持たせ、対象キーのキャンセル
      と基準値の設定が終わるまで成功・失敗を判定しない。開始時と
      付け替え時は、まず準備中の監視を立ててから非同期で準備を
      完了させる。
    - 付け替えは、reportSeenMs（数値の要素）の位置を除く全ての
      要素が同じキー同士だけに行う（isRetargetableSummaryKey）。
      実データ⇔デモの切り替え（"real"／"demo" の要素が違う）
      では付け替えず、監視は対象キーのまま待つ。実データ表示に
      戻れば、そのキーの取得成功で初めて解除される。
    - 軽微の修正：付け替えでは監視側の pausedNotified をリセット
      する一方で行の paused が残り、付け替え先がそのまま fetching
      に入ると refresh-resumed が送られず、取得の成否が出るまで
      案内が残った。付け替えの完了時点で、新キーで取得中と判定
      できれば行の paused も解除する（retargetCompletionRefreshWatch
      が "refresh-resumed" を返す）。
    - 取得の開始連番と境界（2026-11-23、item 181 subtask 1201、
      subtask 965 の8回目レビュー指摘（中2件）の修正）：監視は
      準備完了時点の取得連番の境界（minSettleFetchSeq）を持ち、
      境界より後に始まった取得の成否だけで監視を終える。準備
      開始前に始まった取得は、いつ成功してもロックを解かない。
      準備の最中に始まった取得（準備自身の invalidate 由来を
      含む）も解かない。連番はクエリキャッシュの購読で 'fetch'
      アクションに振り、成功・失敗の帰属は、その時点で最新の
      取得として記録する（createSummaryFetchCounter を参照）。
      旧方式（修正8）は準備の前後で取得開始回数を比べ、準備
      自身が始めた分（0または1）を超えたら準備をやり直して
      いたが、「準備自身が始める取得は0回または1回」という
      前提が TanStack Query の仕様として保証されておらず、
      開始前に走っていた取得と準備自身の取得を区別できない
      抜けがあったため、境界方式へ置き換えた。
    - 境界確定後の再取得（2026-11-23、item 181 subtask 1207、
      subtask 965 の9回目レビュー指摘（中2件）のうち中1の
      修正）：境界は準備の完了時点で取るため、準備自身が始めた
      再取得の成否は必ず判定から外れる。そのままでは境界より
      後の取得がいつ来るか保証がないため、境界の確定直後に
      処理自身が解除判定に使える再取得を明示的に1回開始する
      （startCompletionRefreshSettleFetch。開始側・付け替え側
      の両方）。その取得の成否で監視が完結する。
    - 対象キーは保存元の種別で決める（2026-11-23、item 181
      subtask 1207、9回目レビュー指摘の中2の修正）：保存の
      応答が返った時点の画面キーではなく、保存を開始した時点
      の種別（demo/real）のキーで監視を始める
      （completionRefreshWatchKey）。応答前に表示を切り替えて
      も、監視は保存元のキーの取得成功だけで解除される。 */
export type CompletionRefreshWatch = {
  /** 対象のサマリのクエリキー。成否の判定はこのキーの状態だけ
      で行う（現在の画面のキーではない）。 */
  queryKey: SummaryQueryKey;
  /** 準備が終わっているか。対象キーのキャンセルと基準値の設定
      が終わるまでは false で、その間は成功・失敗を判定しない。 */
  ready: boolean;
  /** 監視開始時点の一覧の dataUpdatedAt。これより進んだ成功だけを
      成功とする（refreshOutcomeForSummary の条件）。 */
  prevUpdatedAt: number;
  /** 準備完了時点の取得連番の境界。これより後に始まった取得の
      成否だけで監視を終える（準備開始前・準備中に始まった取得の
      成否では終えない）。連番は createSummaryFetchCounter が
      振る。0 は境界なし（連番で判定しない従来の監視）として
      扱う。 */
  minSettleFetchSeq: number;
  /** paused の説明（refresh-paused）を送ったか。同じ一時停止で
      何度も送らないための旗。取得が再開したら下ろす。 */
  pausedNotified: boolean;
};

/** 準備中の監視を作る（純粋関数）。開始時と付け替え時に、まず
    この形で監視を立ててから、対象キーのキャンセルと基準値の
    設定（beginCompletionRefresh）を非同期で終えて ready を立てる。
    準備が終わるまでは、別キーの取得結果でロックが解除される
    ことはない。 */
export function beginCompletionRefreshWatch(
  queryKey: SummaryQueryKey,
): CompletionRefreshWatch {
  return {
    queryKey,
    ready: false,
    prevUpdatedAt: 0,
    minSettleFetchSeq: 0,
    pausedNotified: false,
  };
}

/** サマリのクエリキーの一致判定（純粋関数）。キーは App の
    summaryQueryKey（["items", "demo"|"real", reportSeenMs]）の
    形を想定するが、ここでは要素の並びとしてだけ比べる。 */
export function summaryQueryKeysEqual(
  a: readonly unknown[],
  b: readonly unknown[],
): boolean {
  return a.length === b.length && a.every((value, i) => value === b[i]);
}

/** 監視を付け替えてよいキー同士か（純粋関数）：reportSeenMs
    の位置を除く全ての要素が同じ時だけ付け替える。reportSeenMs
    はサマリのクエリキー（App の summaryQueryKey：
    ["items", "demo"|"real", reportSeenMs]）の中で唯一の数値
    要素で、キー内での位置は問わない（2026-11-23、item 181
    subtask 1193、再々々々々々レビュー（6回目）指摘の軽微の
    修正。以前は末尾の要素だけを付け替え可としていたため、
    reportSeenMs が末尾でないキーでは付け替えが実行されず、
    古い監視が残り続けた）。実データ⇔デモの切り替え
    （"real"／"demo" の要素が違う）は付け替え対象にしない。
    実データの保存ロックは、実データのサマリ取得だけで解除
    するため。数値要素が2か所以上違う場合も付け替えない。 */
export function isRetargetableSummaryKey(
  from: readonly unknown[],
  to: readonly unknown[],
): boolean {
  if (from.length !== to.length || from.length === 0) return false;
  let seenPosition = -1;
  for (let i = 0; i < from.length; i++) {
    if (from[i] === to[i]) continue;
    // 違ってよいのは reportSeenMs（数値の要素）の位置だけ。
    if (typeof from[i] !== "number" || typeof to[i] !== "number") {
      return false;
    }
    if (seenPosition !== -1) return false;
    seenPosition = i;
  }
  return true;
}

/** 監視の対象キーを、保存元の種別（demo/real）から決める
    （純粋関数、2026-11-23、item 181 subtask 1207、subtask 965 の
    9回目レビュー指摘（中2件）のうち中2の修正）：保存の成功
    コールバックは、応答が返った時点の画面キーではなく、保存を
    開始した時点の種別のキーで監視を始めなければならない。
    実データで保存を開始し、応答前にデモ表示へ切り替えると、
    応答時点の画面キー（デモ）で監視が作られてしまう。デモには
    定期取得がなく、実データ⇔デモ間の付け替えは禁止されている
    ため、その監視は実データの取得成功を永遠に拾えない。逆方向
    （デモで保存開始→応答前に実データ表示）も同じ。
    そこで行は保存開始時点の種別を保存の変数として成功
    コールバックまで引き継ぎ、親（App）はこの関数で対象キーを
    決める。reportSeenMs（3番目の要素）は現在の画面キーのものを
    使う：保存元モードのキーとして今有効なのは、現在の
    reportSeenMs と組み合わせたキーであり、reportSeenMs の変化
    は付け替え（isRetargetableSummaryKey、種別が同じキー同士）
    で追いかける。種別が渡されない呼び出し（「一覧を再取得」
    ボタン・再マウント時の再確認）は、従来どおり現在の画面キー
    をそのまま対象にする。 */
export function completionRefreshWatchKey(
  currentKey: SummaryQueryKey,
  saveOriginKind?: "demo" | "real",
): SummaryQueryKey {
  if (saveOriginKind == null || currentKey[1] === saveOriginKind) {
    return currentKey;
  }
  return [currentKey[0], saveOriginKind, currentKey[2]];
}

/** その成否で監視を終えてよいか（純粋関数、2026-11-23、
    item 181 subtask 1201、subtask 965 の8回目レビュー指摘
    （中）の修正）：成否を作った取得の連番が、監視の境界
    （minSettleFetchSeq）より後なら終えてよい。連番が無い
    （数え上げを使わない呼び出し）場合は、連番では判定せず
    終えてよいものとして扱う（従来の呼び出し互換）。境界が
    0（境界なし）の監視では、実在する取得の連番は1以上に
    なるため、常に終えてよい側になる。 */
export function fetchSettlesWatch(
  fetchSeq: number | undefined,
  watch: CompletionRefreshWatch,
): boolean {
  if (fetchSeq == null) return true;
  return fetchSeq > watch.minSettleFetchSeq;
}

/** 保存後の一覧再取得の監視の1回の判定（純粋関数）。戻りの watch
    が null なら監視は終わり（ロックの解除・失敗フラグは lockEvent
    で親へ伝える）。lockEvent が null なら監視を続ける。
    state は監視の対象キー（watch.queryKey）の状態だけを渡すこと。
    現在の画面のキーの状態を渡すと、別キーの取得結果でロックが
    解除されてしまう（subtask 1190、5回目レビュー指摘の中）。
    準備中（ready が false）の間は、成功・失敗を判定しない。
    - 成功：境界（minSettleFetchSeq）より後に始まった取得が
      成功した。監視を外し、"refresh-success" でロックを解く。
      dataUpdatedAt が進んだ成功でも、それを作った取得が境界
      以前に始まったものなら成功としない（fetchSettlesWatch）。
    - 失敗：取得が終わってエラーになった。監視を外し、
      "refresh-failure" で「一覧を再取得」を出す。
    - 一時停止（paused）：成功でも失敗でもない。ロックを立てたまま
      待つ。初めての一時停止だけ "refresh-paused" を送り、行に
      「保存しました。接続が戻ると一覧を更新します」と出せるように
      する。2回目以降は送らない（同じ一時停止でロック更新を繰り返
      さない）。
    - 取得の再開：paused の説明を送った後、取得が再開（fetching）
      したら "refresh-resumed" を送り、行の paused を下ろす
      （2026-11-23、item 181 subtask 1187、再々々々レビューの軽微な
      表示修正。「一時停止中だけ」の表示に合わせる）。ロック自体は
      立てたままにし、取得の成否が決まるまで待つ。 */
export function nextCompletionRefreshWatch(
  watch: CompletionRefreshWatch,
  state: SummaryQueryRefreshState | undefined,
): {
  /** 監視を続ける場合の次の監視。null なら監視は終わり。 */
  watch: CompletionRefreshWatch | null;
  /** 親のロックへ送る遷移。null ならロックは動かさない。 */
  lockEvent: CompletionRowLockEvent | null;
} {
  // 準備中（対象キーのキャンセルと基準値の設定が未完了）の間は
  // 判定しない。付け替えの最中に別キーの状態で判定する穴を塞ぐ
  // （subtask 1190、5回目レビュー指摘の中）。
  if (!watch.ready) return { watch, lockEvent: null };
  let outcome = refreshOutcomeForSummary(watch.prevUpdatedAt, state);
  // 境界より後に始まった取得の成否だけで監視を終える
  // （2026-11-23、item 181 subtask 1201、8回目レビュー指摘
  // （中）の修正）：dataUpdatedAt が進んだ成功でも、それを作った
  // 取得が準備開始前・準備中に始まったものなら、成功としない。
  // 失敗も同じく、境界以前に始まった取得のエラーでは終えない。
  // 状態に連番が無い場合は、連番で判定せず従来どおりにする。
  if (outcome === "success" && !fetchSettlesWatch(state?.successFetchSeq, watch)) {
    outcome = "waiting";
  }
  if (outcome === "failure" && !fetchSettlesWatch(state?.errorFetchSeq, watch)) {
    outcome = "waiting";
  }
  if (outcome === "success") {
    return { watch: null, lockEvent: "refresh-success" };
  }
  if (outcome === "failure") {
    return { watch: null, lockEvent: "refresh-failure" };
  }
  if (state?.fetchStatus === "paused") {
    if (watch.pausedNotified) return { watch, lockEvent: null };
    return {
      watch: { ...watch, pausedNotified: true },
      lockEvent: "refresh-paused",
    };
  }
  if (watch.pausedNotified) {
    // 一時停止から取得が再開したら、行の paused も解除する
    // （subtask 1187、軽微な表示修正）。取得が再開していない状態
    // （idle 等）では旗だけ下ろし、イベントは送らない。
    if (state?.fetchStatus === "fetching") {
      return {
        watch: { ...watch, pausedNotified: false },
        lockEvent: "refresh-resumed",
      };
    }
    return { watch: { ...watch, pausedNotified: false }, lockEvent: null };
  }
  return { watch, lockEvent: null };
}

/** 監視の付け替えの完了（純粋関数）：付け替え先のキーで準備
    （キャンセルと基準値の設定）が終わった時点の監視を作る。
    戻り値の監視は ready=true（準備完了済み）で、付け替えの
    完了はこの戻り値を監視に据えた時点で確定する。呼び出し側
    （App）は、準備が終わったら、その時点で画面のキーが先へ
    進んでいてもこの関数で付け替えを完了させること。完了させ
    ずに抜けると監視が ready=false のまま残り、付け替え後に
    対象キーの取得が成功してもロックが解除されない
    （2026-11-23、item 181 subtask 1193、再々々々々々
    レビュー（6回目）指摘の中の修正）。
    新しいキーの取得は呼び出し側（App）で beginCompletionRefresh
    により開始し、その戻り値（キャンセル直後の dataUpdatedAt）を
    基準にする。付け替え直後の取得が保存前に始まったものだと、
    成功しても dataUpdatedAt は基準を越えないため成功としない
    （保存後に始まった取得だけが成功になる）。paused の通知旗も
    下ろし、新しいキーでの一時停止でまた送れるようにする。
    軽微の修正（2026-11-23、item 181 subtask 1190、5回目レビュー
    指摘）：付け替え前のキーで一時停止の説明を送っていた
    （wasPausedNotified）場合、行の paused が残ったままになる。
    付け替え先がそのまま取得中（fetching）なら、成否が出るまで
    待たずにこの時点で "refresh-resumed" を返し、行の paused も
    解除する。 */
export function retargetCompletionRefreshWatch(args: {
  /** 付け替え先のクエリキー。 */
  queryKey: SummaryQueryKey;
  /** 付け替え先のキーで準備が終わった時点の dataUpdatedAt
      （beginCompletionRefresh の戻り値）。 */
  newKeyDataUpdatedAt: number;
  /** 付け替え先のキーで準備が終わった時点の取得連番の境界
      （createSummaryFetchCounter の fetchCount）。これより後に
      始まった取得の成否だけで監視を終える（2026-11-23、
      item 181 subtask 1201、8回目レビュー指摘（中）の修正。
      開始側の準備完了と同じ境界の取り方）。 */
  newKeyFetchSeqBoundary: number;
  /** 付け替え先のキーの、準備完了時点の取得の進行状態。 */
  newKeyFetchStatus: SummaryQueryRefreshState["fetchStatus"];
  /** 付け替え前のキーで一時停止の説明を送っていたか。 */
  wasPausedNotified: boolean;
}): {
  /** 付け替え完了後の監視（準備完了済み）。 */
  watch: CompletionRefreshWatch;
  /** 親のロックへ送る遷移。null ならロックは動かさない。 */
  lockEvent: CompletionRowLockEvent | null;
} {
  return {
    watch: {
      queryKey: args.queryKey,
      ready: true,
      prevUpdatedAt: args.newKeyDataUpdatedAt,
      minSettleFetchSeq: args.newKeyFetchSeqBoundary,
      pausedNotified: false,
    },
    lockEvent:
      args.wasPausedNotified && args.newKeyFetchStatus === "fetching"
        ? "refresh-resumed"
        : null,
  };
}

/** 保存後の一覧再取得の開始（2026-11-23、item 181 subtask 1187、
    subtask 965 の再々々々レビュー指摘（中1件）の修正）。対象キーの
    進行中の取得を明示的にキャンセルしてから再取得する。
    TanStack Query 5.100.10 の cancelRefetch は、キャッシュにデータが
    ある場合にだけ進行中の取得を打ち切る（Query.fetch の実地確認：
    `this.state.data !== void 0 && fetchOptions?.cancelRefetch` の時
    だけ cancel し、データがまだ無い初回取得では進行中のリクエストを
    再利用してその promise を返す）。そのため invalidateQueries だけ
    では、保存前に始まった新しいキーの初回取得の応答で dataUpdatedAt
    が 0 から進み、保存後の取得の成功とみなされてしまう。
    cancelQueries で打ち切ってから invalidate すれば、ここで始まる
    取得は保存後に始まったものになる。戻り値はキャンセル直後の一覧の
    dataUpdatedAt（監視の基準）。invalidate の Promise は待たない
    （paused の時に成功を待たずに解決するため。成否はクエリキャッシュ
    の購読で見る）。 */
export async function beginCompletionRefresh(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
): Promise<number> {
  await queryClient.cancelQueries({ queryKey, exact: true });
  const prevUpdatedAt =
    queryClient.getQueryState(queryKey)?.dataUpdatedAt ?? 0;
  void queryClient.invalidateQueries({ queryKey, exact: true });
  return prevUpdatedAt;
}

/** 境界を確定した後に、解除判定に使える再取得を処理自身が
    明示的に開始する（2026-11-23、item 181 subtask 1207、
    subtask 965 の9回目レビュー指摘（中2件）のうち中1の修正）。
    境界（minSettleFetchSeq）は準備の完了時点で取るため、準備
    自身が invalidate で始めた再取得は境界以前に始まった取得
    として必ず判定から外れる。監視は ready になるが、そのまま
    では「境界より後に始まった取得」が次にいつ来るか保証が
    ない（実データでは5秒ポーリングが担うが、デモには定期取得
    がなく、保存後の再取得だけでは監視が完結しない）。そこで
    境界の確定直後に、この関数で再取得を1回だけ明示的に開始
    する。その取得は境界より後に始まるため、その成否で正しく
    解除判定できる（成功ならロック解除、失敗なら「一覧を
    再取得」の案内）。
    開始側・付け替え側の両方の準備完了から呼ぶ。監視の判定
    （settle）からは呼ばない：判定はキャッシュの購読で何度も
    走るため、そこで開始すると再取得が繰り返されてしまう。
    準備は対象キーの id 単位で1本化されているため、準備の
    完了ごとに1回だけ開始され、二重開始にはならない。
    準備中に走っている取得を再利用しないこと（再利用すると
    その取得の連番は境界以下に帰属し、また判定から外れる）：
    TanStack Query 5.100.10 の実地確認では、refetchQueries は
    cancelRefetch: true を既定で渡すが、Query.fetch が進行中の
    取得を打ち切るのはキャッシュにデータがある場合だけ
    （`this.state.data !== void 0 && fetchOptions?.cancelRefetch`）
    で、データがまだ無い初回取得では進行中のリクエストを再利用
    してしまう。そのため、まず cancelQueries で進行中の取得を
    明示的に打ち切ってから（cancelQueries はデータの有無に
    かかわらず打ち切る）refetchQueries する。打ち切りが終わった
    時点では取得は idle のため、refetchQueries の取得は必ず
    新しい 'fetch' として連番を取る。
    非アクティブなクエリも対象に含める（type: "all"）：保存元の
    モードと表示中のモードが違う場合（subtask 1207、中2の修正。
    completionRefreshWatchKey を参照）、対象キーのクエリは
    非アクティブであり、invalidateQueries や type: "active" の
    再取得では取得が始まらない。refetchQueries の Promise は
    待たない（成否はクエリキャッシュの購読で見る。
    beginCompletionRefresh と同じ）。 */
export async function startCompletionRefreshSettleFetch(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
): Promise<void> {
  await queryClient.cancelQueries({ queryKey, exact: true });
  void queryClient.refetchQueries({
    queryKey,
    exact: true,
    type: "all",
  });
}

/** 境界確定後の再取得の開始を、キー単位で共通管理するスターター
    （2026-11-23、item 181 subtask 1215、subtask 965 の10回目
    レビュー指摘（中1件・軽微1件）の修正。共有の条件は subtask
    1223（11回目レビュー指摘の中1件・軽微1件）で直した）。
    - 中への対応（存在しない保存元キーを監視してしまう）：
      completionRefreshWatchKey は reportSeenMs に現在の画面キー
      の値を使うため、実データ保存の応答待ち中にデモ表示のまま
      報告タブを離れて reportSeenMs が進むと、対象キー
      （例 ["items","real",新しい reportSeenMs]）はキャッシュに
      存在しない組み合わせになり得る。存在しないキーへの
      cancelQueries／invalidateQueries／refetchQueries は全て
      空振りで、取得が始まらず監視が完結しない。そこで開始時に
      対象クエリがキャッシュに無ければ、保存元の queryFn で
      そのクエリを明示的に作成して取得を始める（fetchQuery）。
      fetchQuery が発行する取得は境界より後に始まるため、その
      成否で正しく解除判定できる。queryFn が渡されない場合は
      従来どおり refetchQueries 側へ委ねる（作成はできない）。
      fetchQuery の Promise の拒否はその場で捕捉する（11回目
      レビュー指摘の中）：成否の判定はキャッシュ購読に任せる
      ため、拒否を放置すると監視が再取得案内へ進んでも別途
      unhandledrejection になってしまう。
    - 軽微への対応（開始側と付け替え側をまたぐとキーごとに
      1回とは限らない）：開始側・付け替え側の両経路はこの
      スターターを経由し、同じキーの開始を共有する。エントリ
      は取得処理の実行前に登録する（12回目レビュー指摘の
      軽微、subtask 1230 で修正）：未作成キーの fetchQuery は
      同期的に 'fetch' 通知を出すため、実行後の登録では最初
      の通知で連番を記録できない。共有して
      よいのは次の場合だけ（11回目レビュー指摘の軽微で条件を
      明確化）：
      (1) まだ取得を発行していない開始。発行はこの呼び出し
      より後になるため、その取得は呼び出し側の境界
      （minSettleFetchSeq）より後に始まることが保証される。
      (2) 発行済みの開始で、その取得の実際の連番が呼び出し側
      の境界を超えている場合。連番は発行時点（キャッシュへの
      'fetch' 通知時点）で記録する。task の完了（finally）を
      基準にすると、発行から完了までの間に来た呼び出しが、
      境界以下しか発行していない取得まで共有してしまう。
      発行済みの取得の連番が境界以下なら共有せず、エントリを
      置き換えて新しい取得を開始する。発行した取得の成否が
      キャッシュに記録された時点でエントリは外れる（それ以降
      の呼び出しは、共有ではなく新しい取得の開始になる。安全
      側＝再取得が増える方向に倒れる）。
    連番の数え上げは createSummaryFetchCounter と同じ方式
    （クエリキャッシュの購読）で、このスターターが作られた
    時点から数える。境界を渡す側のカウンタと数え始めを揃える
    ため、スターターは対象キーの取得が始まる前に作ること
    （App では両方とも初回レンダーで作っている）。 */
export type CompletionRefreshSettleFetchStarter = {
  start: (
    queryKey: SummaryQueryKey,
    options?: {
      /** 呼び出し側の監視の境界。これより後に始まった取得だけが
          解除判定に使える（共有の可否の説明は上のコメント）。 */
      minSettleFetchSeq?: number;
      /** 対象クエリがキャッシュに無い場合に、そのクエリを
          作成するための取得関数（保存元の種別のサマリ取得）。
          デモのサマリは同期的に組み立てるため、戻り値は
          Promise でなくてもよい。 */
      queryFn?: () => Promise<unknown> | unknown;
    },
  ) => Promise<void>;
};

export function createCompletionRefreshSettleFetchStarter(
  queryClient: QueryClient,
): CompletionRefreshSettleFetchStarter {
  type StarterEntry = {
    task: Promise<void>;
    /** 取得の発行中（発行のための呼び出しを実行中）か。発行の
        'fetch' 通知はこの間に届くため、その取得をこのエントリ
        のものとして連番を記録できる。 */
    issuing: boolean;
    /** この開始が発行した取得の連番。未発行なら null。 */
    issuedFetchSeq: number | null;
  };
  const entries = new Map<string, StarterEntry>();
  const fetchCounts = new Map<string, number>();
  // 発行時点の連番の記録と、発行した取得の成否が記録された
  // 時点でのエントリの後片付け。'fetch' の通知は取得の実行
  // （queryFn の呼び出し）より前に届くため、発行直後の呼び
  // 出しでも実際の連番で共有可否を判定できる。
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const hash = event.query.queryHash;
    if (event.action.type === "fetch") {
      const seq = (fetchCounts.get(hash) ?? 0) + 1;
      fetchCounts.set(hash, seq);
      const entry = entries.get(hash);
      if (entry != null && entry.issuing && entry.issuedFetchSeq == null) {
        entry.issuedFetchSeq = seq;
      }
    } else if (
      event.action.type === "success" ||
      event.action.type === "error"
    ) {
      const entry = entries.get(hash);
      if (entry != null && entry.issuedFetchSeq != null) {
        entries.delete(hash);
      }
    }
  });
  return {
    start(queryKey, options) {
      const keyId = hashKey(queryKey);
      const existing = entries.get(keyId);
      if (existing != null) {
        if (existing.issuedFetchSeq == null) {
          // まだ発行していない開始は共有してよい：発行はこの
          // 呼び出しより後になるため、その取得は呼び出し側の
          // 境界より後に始まる。
          return existing.task;
        }
        if (
          options?.minSettleFetchSeq != null &&
          existing.issuedFetchSeq > options.minSettleFetchSeq
        ) {
          // 発行済みでも、その取得の連番が呼び出し側の境界を
          // 超えている場合だけ共有する。
          return existing.task;
        }
        // 発行済みの取得では境界を満たせない：エントリを置き
        // 換えて新しい取得を開始する。
        entries.delete(keyId);
      }
      const entry: StarterEntry = {
        task: Promise.resolve(),
        issuing: false,
        issuedFetchSeq: null,
      };
      // エントリは取得処理の実行前に登録する（12回目レビュー
      // 指摘の軽微）。未作成キーの分岐では fetchQuery が同期
      // 的に 'fetch' 通知を出すため、実行後に登録すると通知
      // 時点ではエントリが無く、発行した取得の連番を記録で
      // きないまま発行済みの取得を「未発行」として共有して
      // しまう。
      entries.set(keyId, entry);
      const task = (async () => {
        entry.issuing = true;
        try {
          if (
            queryClient.getQueryState(queryKey) == null &&
            options?.queryFn != null
          ) {
            // 対象クエリが存在しない：保存元の queryFn で明示
            // 的に作成し、取得を開始する。この取得が境界確定
            // 後の解除判定用の取得になる。拒否はその場で捕捉
            // する（成否はキャッシュ購読で判定するため、ここ
            // で握りつぶしても監視の遷移には影響しない）。
            const fetchPromise = queryClient.fetchQuery({
              queryKey,
              queryFn: options.queryFn,
            });
            void fetchPromise.catch(() => {});
            return;
          }
          if (options?.queryFn != null) {
            // 未作成キーで発行した取得を、境界を満たさないため
            // 置き換えて開始し直す場合：クエリは存在するが、
            // 観測者がおらず一度も成否が記録されていないため、
            // refetchQueries では無効なクエリとして対象から外
            // れてしまい、新しい取得が始まらない（TanStack
            // Query 5.100.10 の isDisabled／refetchQueries の
            // 実コードで確認）。その場合は進行中の取得を打ち
            // 切ってから fetchQuery で明示的に開始する。
            const state = queryClient.getQueryState(queryKey);
            const query = queryClient
              .getQueryCache()
              .find({ queryKey, exact: true });
            if (
              state != null &&
              query != null &&
              query.getObserversCount() === 0 &&
              state.dataUpdateCount + state.errorUpdateCount === 0
            ) {
              await queryClient.cancelQueries({
                queryKey,
                exact: true,
              });
              const fetchPromise = queryClient.fetchQuery({
                queryKey,
                queryFn: options.queryFn,
              });
              void fetchPromise.catch(() => {});
              return;
            }
          }
          await startCompletionRefreshSettleFetch(queryClient, queryKey);
        } finally {
          entry.issuing = false;
        }
      })();
      entry.task = task;
      void task.finally(() => {
        // 発行できなかった開始はエントリを残さない（残すと
        // 以後の呼び出しが開始済みでない処理を共有し続けて
        // しまう）。発行済みのエントリは、発行した取得の成否
        // が記録されるまで上の購読が保持・後片付けする。
        if (entry.issuedFetchSeq == null && entries.get(keyId) === entry) {
          entries.delete(keyId);
        }
      });
      return task;
    },
  };
}

/** 対象キーの取得の連番の数え上げと、成否の帰属の記録
    （2026-11-23、item 181 subtask 1198 で取得開始回数の
    数え上げとして新設し、subtask 1201（subtask 965 の8回目
    レビュー指摘（中2件・軽微2の残り））で連番方式へ拡張）。
    TanStack Query のクエリ状態には「取得が始まった回数」や
    「現在のデータをどの取得が作ったか」を表す値が無いため、
    クエリキャッシュの購読で数える。キーの同一性は hashKey
    （queryHash、対象キーの id）で判定し、キーは
    SummaryQueryKey の型で受ける（軽微2の残り：以前は
    unknown[] のままだった）。
    - 'fetch' アクションが連番の発行点になる。TanStack Query
      5.100.10 の Query.fetch は、取得中（fetchStatus が
      "fetching"）でメタが同じ再取得では 'fetch' を発行せず
      進行中のリクエストを再利用する（実地確認）。そのため
      再利用された取得は新しい連番を持たず、その成功は元の
      取得の連番に帰属する。これは不変条件（境界以前に始まった
      取得では解けない）の側に倒れる帰属であり、境界より後に
      始まったはずの取得が境界以前の連番に帰属して解除が遅れる
      ことはあっても、逆に境界以前の取得が境界より後の連番に
      帰属することはない。
    - 'success'／'error' アクションでは、その時点で最新の
      取得（最後に 'fetch' を発行した取得）の連番を、現在の
      dataUpdatedAt／エラー状態を作った取得の連番として記録
      する。同一クエリの取得は直列化され、打ち切られた取得の
      応答は成功として届かない（実地確認）ため、この帰属で
      「どの取得の成否か」を区別できる。
    監視の境界（minSettleFetchSeq）は、準備
    （beginCompletionRefresh）の await が完了した時点の
    fetchCount（＝その時点の最新の連番）として取る。 */
export type SummaryFetchCounter = {
  /** 指定キーで取得が始まった回数（＝最新の取得の連番）。
      準備完了時点の境界を取るために使う。 */
  fetchCount: (queryKey: SummaryQueryKey) => number;
  /** 指定キーの現在の dataUpdatedAt を作った取得の連番。
      成功がまだ無ければ 0。 */
  successFetchSeq: (queryKey: SummaryQueryKey) => number;
  /** 指定キーの現在のエラー状態を作った取得の連番。
      エラーがまだ無ければ 0。 */
  errorFetchSeq: (queryKey: SummaryQueryKey) => number;
  /** 数え上げをやめる（購読を解除する）。 */
  stop: () => void;
};

export function createSummaryFetchCounter(
  queryClient: QueryClient,
): SummaryFetchCounter {
  const counts = new Map<string, number>();
  const successSeqs = new Map<string, number>();
  const errorSeqs = new Map<string, number>();
  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (event.type !== "updated") return;
    const hash = event.query.queryHash;
    if (event.action.type === "fetch") {
      counts.set(hash, (counts.get(hash) ?? 0) + 1);
    } else if (event.action.type === "success") {
      successSeqs.set(hash, counts.get(hash) ?? 0);
    } else if (event.action.type === "error") {
      errorSeqs.set(hash, counts.get(hash) ?? 0);
    }
  });
  return {
    fetchCount: (queryKey) => counts.get(hashKey(queryKey)) ?? 0,
    successFetchSeq: (queryKey) => successSeqs.get(hashKey(queryKey)) ?? 0,
    errorFetchSeq: (queryKey) => errorSeqs.get(hashKey(queryKey)) ?? 0,
    stop: unsubscribe,
  };
}

/** 完了確認の1行のボタン無効化（2026-11-23、item 181 subtask 1178、
    subtask 965 の完成品レビュー指摘2の修正）：「完了にする」と「次の
    作業を追加」は同じ行の保存操作として相互に無効化する。どちらか
    一方が保存中の間は、もう一方の保存ボタンを押せない。保存が成功
    した後も、一覧の再取得（refreshing）が終わるまでは両方とも押せ
    ないままにし、保存後の一覧更新まで待つ。そうしないと、追加の
    応答を待つ間に完了を押せてしまい、完了した案件に未完了の作業が
    残る。コンポーネント側はこの戻り値を disabled にそのまま渡す。
    呼び出し側は、行の useMutation の isPending に加えて、親で持つ
    ロック（CompletionRowLock）の saving も pending へ混ぜること。
    行が作り直された直後は isPending が false に戻るため、親の
    saving が無いと保存中のタブ切替でロックが抜ける。
    テストは bun test（verificationReview.test.ts）で回す。 */
export function completionRowButtonDisabled(state: {
  demoMode: boolean;
  /** 「完了にする」の保存中か。 */
  completePending: boolean;
  /** 「次の作業を追加」の保存中か。 */
  addPending: boolean;
  /** 保存成功後、一覧の再取得を待っているか。 */
  refreshing: boolean;
  /** 追加する作業のタイトルが空か。 */
  addTitleEmpty: boolean;
}): {
  /** 「完了にする」ボタン。 */
  complete: boolean;
  /** 「次の作業を追加」ボタン（追加フォームの開閉）。 */
  addToggle: boolean;
  /** 「追加する」ボタン。 */
  addSubmit: boolean;
  /** 「継続する」ボタン（保存操作ではないが、保存中に行が消えると
      分かりにくいため保存中は止める）。 */
  continue: boolean;
} {
  const busy =
    state.completePending || state.addPending || state.refreshing;
  return {
    complete: state.demoMode || busy,
    addToggle: state.demoMode || busy,
    addSubmit: state.demoMode || busy || state.addTitleEmpty,
    continue: busy,
  };
}
