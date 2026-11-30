// 「手が空いたら」プールの行組み立て（item 139 subtask 1852、2026-11-29、
// 3AI相談で決定。仕様の正は sub1846_homework_sonoichi_draft_20261129.md
// と sub1791_integration_draft_20261129.md）。
//
// listReservePool（sub 1851 で新設：listHomework＋その他欄の和集合）の
// 応答を行へ組み立てる純粋関数群。表示側（App.tsx の
// ReservePoolSheet）はここで決めた分類・並び・文言をそのまま描くだけ。
//
// 分類（2グループだけ）：
// - 着手可：新規着手できる行だけ（isReservePoolNewlyStartable：
//   未開始・分類 reason "ready"・親案件がキュー外（順位なし）・
//   手動待避でない・中断でない）。見張り（queue-idle-watchdog）が
//   拾う条件と揃えた共通条件で、宿題由来・その他由来の両方に効く
//   （sub 1852 の Codex レビュー指摘4、sub 1913 で修正）。従来は
//   availability.category === "startable" だけで数えていたため、
//   キュー内・手動待避・開始済み（作業中）の行まで「着手可」に
//   入り、件数が実際に拾える件数とズレていた。
// - 待機中：それ以外（future／blocked／開始済み／キュー内／手動
//   待避／availability なし／未完了サブタスク0件の案件行＝分解
//   待ち）。状態は2行目の stateLabel で区別する（作業中・キュー
//   内・待避中・分解待ちなど）。
// 並びはサーバー順（ready_at の古い順）を保ち、締切が7日以内の行
// だけ各グループの先頭へ固定する（期限切れも含む。放っておけない
// ため）。固定行同士は締切の早い順に並べる。
// 畳んだ見出しに出す締切は、固定された行の中で最も早い締切。
// 2行目は「由来・種別」（secondLinePrefix）＋親案件名
// （parentTitle、省略対象）＋状態（stateLabel）＋締切
// （deadlineLabel）の順。締切があっても状態は締切に置き換えず
// 両方出す（レビュー指摘3：締切がある行で「分解待ち」「作業中」
// が消えていた）。親案件名だけを省略対象にし、状態と締切は常に
// 読める幅を確保する（描画側は親案件名の span だけ truncate す
// る）。

const DAY_MS = 86_400_000;
const URGENT_DEADLINE_DAYS = 7;
export const RESERVE_POOL_VISIBLE_ROWS = 5;

// listReservePool の1行のうち、この組み立てが読む項目だけを抜いた形。
// 応答の完全な行（ApiResponse<typeof api, "listReservePool">["entries"]
// [number]）は構造的部分型としてそのまま渡せる。
export type ReservePoolEntryInput = {
  origin: "homework" | "other" | "both";
  item_id: number;
  item_title: string;
  // 親案件の順位（キュー所属なら非 null）と手動待避フラグ。新規
  // 着手できるかの共通条件（isReservePoolNewlyStartable）が読む。
  item_rank: number | null;
  item_queue_excluded: boolean;
  item_deadline: string | null;
  item_est_start_at: string | null;
  subtask: {
    id: number;
    title: string;
    est_start_at: string | null;
    start_at: string | null;
  } | null;
  availability: {
    category: "startable" | "future" | "blocked" | "done";
    reason: string;
  } | null;
  ready_at: string | null;
  // サブタスクの中断（手動で棚上げ）フラグ。共通条件が読む。
  paused: boolean;
  is_candidate: boolean;
  needs_decomposition: boolean;
};

export type ReservePoolRow = {
  key: string;
  entry: ReservePoolEntryInput;
  group: "ready" | "waiting";
  pinned: boolean;
  // 新規着手できる行か（共通条件）。group "ready" と同値。
  newlyStartable: boolean;
  title: string;
  // 2行目の頭（由来・種別）。親案件名は parentTitle（省略対象）。
  secondLinePrefix: string;
  parentTitle: string | null;
  // 状態の文言（分解待ち・作業中・キュー内・待避中・待機理由）。
  // 締切とは別に常に出す。新規着手可で状態が無い行は null。
  stateLabel: string | null;
  // 「M/D締切」。太字にするのは描画側。締切が無い行は null。
  deadlineLabel: string | null;
  // 締切の時刻（固定行の締切順ソートと比較用）。無い行は null。
  deadlineMs: number | null;
};

export type ReservePoolGroups = {
  ready: ReservePoolRow[];
  waiting: ReservePoolRow[];
  readyCount: number;
  waitingCount: number;
  total: number;
  // 7日以内の締切のうち最も早いもの（畳んだ見出しに出す）。無ければ null。
  nearestUrgentDeadlineLabel: string | null;
};

function parsePoolDate(value: string | null): Date | null {
  if (value == null) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function deadlineShortLabel(deadline: string): string {
  const d = parsePoolDate(deadline);
  if (!d) return deadline;
  return `${d.getMonth() + 1}/${d.getDate()}締切`;
}

function originLabel(origin: ReservePoolEntryInput["origin"]): string {
  return origin === "homework"
    ? "宿題"
    : origin === "other"
      ? "その他"
      : "宿題・その他";
}

// 新規着手できる行かの共通条件（レビュー指摘4）。見張り
// （queue-idle-watchdog）が宿題を拾う is_candidate の意味と揃え
// る：未開始で分類が reason "ready"、親案件がキュー外（順位な
// し）、手動待避でなく、中断（paused）でもない。is_candidate 自
// 体は宿題専用（その他由来の行は常に false）なので、両由来に効
// く条件をここで組み立てる。
export function isReservePoolNewlyStartable(
  entry: ReservePoolEntryInput,
): boolean {
  return (
    entry.subtask != null &&
    entry.subtask.start_at == null &&
    entry.availability?.category === "startable" &&
    entry.availability.reason === "ready" &&
    !entry.paused &&
    entry.item_rank == null &&
    !entry.item_queue_excluded
  );
}

function groupOf(entry: ReservePoolEntryInput): "ready" | "waiting" {
  return isReservePoolNewlyStartable(entry) ? "ready" : "waiting";
}

// 7日以内の締切かどうか。期限切れ（締切が今より前）も含む：
// 放っておけない行ほど先頭に固定するのが狙いのため。
function isUrgentDeadline(
  entry: ReservePoolEntryInput,
  now: Date,
): boolean {
  const d = parsePoolDate(entry.item_deadline);
  if (!d) return false;
  return d.getTime() - now.getTime() <= URGENT_DEADLINE_DAYS * DAY_MS;
}

// 状態の文言（締切とは別に常に出す）。新規着手可で状態が無い行
// は null。締切がある行でも状態は締切に置き換えない（レビュー
// 指摘3：従来は締切がある行の尾が締切だけになり、「分解待ち」
// 「作業中」などの判断情報が消えていた）。
function stateLabel(
  entry: ReservePoolEntryInput,
  now: Date,
): string | null {
  if (entry.subtask == null) {
    // 未完了サブタスク0件の案件行：そのままでは着手できず、サブタスク
    // への分解待ち（見張りの手順3.7aの対象）。
    return "分解待ち";
  }
  const reason = entry.availability?.reason;
  if (reason == null) return "待機中";
  switch (reason) {
    case "ready":
      // 分類上は着手可でも、新規着手の共通条件から外れる理由を
      // 状態として出す（着手可グループに入らない行の区別）。
      if (entry.item_rank != null) return "キュー内";
      if (entry.item_queue_excluded) return "待避中";
      if (entry.paused) return "中断中";
      return null;
    case "already_started":
      return "作業中";
    case "future_est_start":
    case "future_start": {
      // 未来のゲート（自身・親案件の開始予定、開始日時のうち最も遅
      // いもの）から「○月○日から着手可」を出す（従来の宿題一覧と
      // 同じ導出）。
      let gate: Date | null = null;
      for (const v of [
        entry.subtask.est_start_at,
        entry.item_est_start_at,
        entry.subtask.start_at,
      ]) {
        const g = parsePoolDate(v);
        if (
          g &&
          g.getTime() > now.getTime() &&
          (!gate || g.getTime() > gate.getTime())
        )
          gate = g;
      }
      return gate
        ? `${gate.getMonth() + 1}月${gate.getDate()}日から着手可`
        : "開始予定待ち";
    }
    case "confirmation_role":
      return "確認待ち";
    case "user_assignee":
      return "本人の対応待ち";
    case "item_result_waiting":
      return "結果待ち";
    case "paused":
      return "中断中";
    case "done":
      return "完了済み";
    default:
      return "待機中";
  }
}

function buildRow(
  entry: ReservePoolEntryInput,
  now: Date,
): ReservePoolRow {
  const group = groupOf(entry);
  const pinned = isUrgentDeadline(entry, now);
  const title = entry.subtask?.title ?? entry.item_title;
  // 案件行（subtask null）は1行目が案件名そのものなので、2行目に親
  // 案件名を重ねない。サブタスク行だけ親案件名を入れる。親案件名は
  // 省略対象として別フィールドに分け、描画側でその span だけを
  // truncate する（状態と締切は常に読める幅を確保する）。
  const secondLinePrefix =
    entry.subtask == null
      ? `${originLabel(entry.origin)}・案件`
      : `${originLabel(entry.origin)}・サブタスク`;
  const parentTitle = entry.subtask == null ? null : entry.item_title;
  const deadline = entry.item_deadline;
  const deadlineDate =
    deadline != null ? parsePoolDate(deadline) : null;
  return {
    key:
      entry.subtask != null
        ? `sub-${entry.subtask.id}`
        : `item-${entry.item_id}`,
    entry,
    group,
    pinned,
    newlyStartable: group === "ready",
    title,
    secondLinePrefix,
    parentTitle,
    stateLabel: stateLabel(entry, now),
    deadlineLabel:
      deadline != null ? deadlineShortLabel(deadline) : null,
    deadlineMs: deadlineDate?.getTime() ?? null,
  };
}

// グループ内の並び：固定行（7日以内の締切あり）を先頭へ、固定行
// 同士は締切の早い順。残りはサーバー順（ready_at の古い順）の
// まま（安定ソートで保つ）。
function sortGroup(rows: ReservePoolRow[]): ReservePoolRow[] {
  return [...rows].sort((a, b) => {
    if (a.pinned !== b.pinned) return Number(b.pinned) - Number(a.pinned);
    if (a.pinned && b.pinned) {
      return (a.deadlineMs ?? 0) - (b.deadlineMs ?? 0);
    }
    return 0;
  });
}

export function buildReservePoolRows(
  entries: readonly ReservePoolEntryInput[],
  now: Date,
): ReservePoolGroups {
  const rows = entries.map((e) => buildRow(e, now));
  const ready = sortGroup(rows.filter((r) => r.group === "ready"));
  const waiting = sortGroup(rows.filter((r) => r.group === "waiting"));
  // 畳んだ見出しに出す締切：固定された行の中で最も早い締切。
  let nearest: { ms: number; label: string } | null = null;
  for (const row of [...ready, ...waiting]) {
    if (!row.pinned || row.entry.item_deadline == null) continue;
    const d = parsePoolDate(row.entry.item_deadline);
    if (!d) continue;
    if (nearest == null || d.getTime() < nearest.ms) {
      nearest = {
        ms: d.getTime(),
        label: deadlineShortLabel(row.entry.item_deadline),
      };
    }
  }
  return {
    ready,
    waiting,
    readyCount: ready.length,
    waitingCount: waiting.length,
    total: rows.length,
    nearestUrgentDeadlineLabel: nearest?.label ?? null,
  };
}

// 開いた直後は合計5行まで＋「ほかn件」。開き直すたびに5行へ戻る
// （showAll は閉じるときに描画側で落とす）。
// 最初の5枠の選び方（レビュー指摘3）：着手可が5件あると翌日締切
// の「分解待ち」が初期表示から隠れた反省から、両グループを通じ
// て期限切れ・7日以内の締切がある行（固定行）を締切順に優先し
// て枠を埋め、残りの枠を従来順（着手可→待機中、各グループ内の
// 並び）で埋める。グループ別の表示は各グループの並びを保つ。
export function visibleReservePoolRows(
  groups: ReservePoolGroups,
  showAll: boolean,
  // 表示行数の上限（既定は RESERVE_POOL_VISIBLE_ROWS）。タブ集約
  // T1（subtask 1975）で、キューが空のときに第2章へ出すプールの
  // 先頭だけを絞るときに使う。
  limit: number = RESERVE_POOL_VISIBLE_ROWS,
): {
  visibleReady: ReservePoolRow[];
  visibleWaiting: ReservePoolRow[];
  hiddenCount: number;
} {
  const all = [...groups.ready, ...groups.waiting];
  if (showAll || all.length <= limit) {
    return {
      visibleReady: groups.ready,
      visibleWaiting: groups.waiting,
      hiddenCount: 0,
    };
  }
  const urgentByDeadline = all
    .filter((r) => r.pinned)
    .sort((a, b) => (a.deadlineMs ?? 0) - (b.deadlineMs ?? 0));
  const chosen = new Set<string>();
  for (const row of urgentByDeadline) {
    if (chosen.size >= limit) break;
    chosen.add(row.key);
  }
  for (const row of all) {
    if (chosen.size >= limit) break;
    chosen.add(row.key);
  }
  return {
    visibleReady: groups.ready.filter((r) => chosen.has(r.key)),
    visibleWaiting: groups.waiting.filter((r) => chosen.has(r.key)),
    hiddenCount: all.length - chosen.size,
  };
}
