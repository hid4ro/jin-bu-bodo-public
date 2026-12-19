// item 139 sub 3458（2026-12-14 本人希望）：キューの順番待ちが
// 「何待ちなのか」を、サーバーの work_availability 分類と
// サブタスクの構造化フィールドだけで組み立てる純粋関数。
// 自由文（status_note 等）からは推測しない。

export type WaitingReasonInput = {
  status: string | null;
  rank: number | null;
  queue_excluded?: boolean | null;
  rank_restore_pending?: boolean | null;
  permanent_mission?: unknown;
  live_subtasks?: readonly unknown[] | null;
  work_availability?: {
    open_count: number;
    subtasks: readonly { id: number; category: string; reason: string }[];
  } | null;
  subtasks: readonly {
    id: number;
    title: string;
    done: number | boolean;
    est_start_at?: string | null;
    start_at?: string | null;
    suspend_reason?: string | null;
    board_progress?: { suspend_reason?: string | null } | null;
  }[];
};

function fmtWhen(v: string | null | undefined): string | null {
  if (!v) return null;
  return v.replace("T", " ").slice(0, 16);
}

/** 順番待ちの理由1行。作業中・完了は null（既存表示が担う）。 */
export function queueWaitingReason(
  item: WaitingReasonInput,
): string | null {
  if (item.status === "完了") return null;
  if ((item.live_subtasks?.length ?? 0) > 0) return null;
  if (item.status === "対応待ち") return "待ち：オーナーの確認・回答";
  if (item.status === "結果待ち") return "待ち：結果の連絡";
  if (item.queue_excluded) return "待ち：待避中（順位は保持）";
  if (item.rank_restore_pending && item.rank == null)
    return "待ち：順位の復帰";

  const wa = item.work_availability;
  const open = item.subtasks.filter((s) => !s.done);
  if (open.length === 0) {
    return item.permanent_mission
      ? "待ち：次の手の見直し（常設ミッション）"
      : "待ち：未完了サブタスクなし";
  }
  const reasonById = new Map(
    (wa?.subtasks ?? []).map((s) => [s.id, s.reason]),
  );
  if (open.some((s) => reasonById.get(s.id) === "ready"))
    return "着手できるけど順番待ち";
  // 先頭の未完了サブタスクが一番手前のブロッカー。
  const head = open[0]!;
  const reason = reasonById.get(head.id);
  const title = head.title;
  switch (reason) {
    case "paused":
      return `待ち：一時停止中「${title}」${
        (head.suspend_reason ?? head.board_progress?.suspend_reason) ? `（${head.suspend_reason ?? head.board_progress?.suspend_reason}）` : ""
      }`;
    case "confirmation_role":
      return `待ち：オーナーの確認「${title}」`;
    case "user_assignee":
      return `待ち：オーナーの実施「${title}」`;
    case "item_result_waiting":
      return `待ち：結果の連絡「${title}」`;
    case "future_est_start":
    case "future_start": {
      const when = fmtWhen(head.est_start_at ?? head.start_at);
      return `待ち：開始予定${when ? ` ${when}` : ""}「${title}」`;
    }
    case "already_started":
      return `待ち：開始済みで止まってる「${title}」`;
    default:
      return `待ち：「${title}」`;
  }
}
