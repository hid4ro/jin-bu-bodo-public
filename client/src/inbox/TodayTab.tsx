import type { CSSProperties } from "react";
import { Num, useIntro } from "./motion";
import { instantDateKey, instantTime, isoDateKey, isoTime, type TodayPlanInput } from "./todayPlans";

/* 今日すすんだ手：時計と「いま」の点は東京の時刻なので、数える日も、点を置く時間も東京にそろえる。
   （サーバーの「今日」は見ている端末の地域の暦日。日本の外から見ると、時計より後の時間に点が付いていた） */
export function tokyoTodayHands(hands: readonly number[], now: Date) {
  const today = instantDateKey(now.toISOString());
  const counted = hands.filter((at) => instantDateKey(new Date(at).toISOString()) === today);
  return { count: counted.length, hours: new Set(counted.map((at) => Number(instantTime(new Date(at).toISOString())!.slice(0, 2)))) };
}

export type TimelineRow = {
  id: number;
  title: string;
  at: string;
  detail: string;
  kind: "done" | "current" | "later";
  overdue?: boolean;
  dateOnly?: boolean;
};

type ScheduledItem = TodayPlanInput & {
  end_at: string | null;
  live_subtasks?: readonly unknown[];
  subtasks: readonly { done: boolean; end_at: string | null; updated_at: string }[];
};

export function boardTimeline(items: readonly ScheduledItem[], now: Date, recent: readonly {
  item_id: number; action: string; at: number;
}[] = []) {
  const today = instantDateKey(now.toISOString())!;
  const clock = instantTime(now.toISOString())!;
  const recentDone = new Map<number, number>();
  for (const event of recent) {
    if (event.action === "subtask-done") {
      recentDone.set(event.item_id, Math.max(event.at, recentDone.get(event.item_id) ?? 0));
    }
  }
  const rows = items.flatMap((item): TimelineRow[] => {
    const deadline = isoDateKey(item.deadline);
    const start = isoDateKey(item.est_start_at);
    const end = isoDateKey(item.est_end_at);
    const entry = (at: string, detail: string, kind: TimelineRow["kind"], overdue = false, dateOnly = false) =>
      [{ id: item.id, title: item.title, at, detail: [item.people?.replaceAll("、", "・"), detail].filter(Boolean).join("・"),
        kind, overdue, dateOnly }];

    const time = isoTime(item.deadline);
    if (item.status !== "完了") {
      if (deadline && deadline <= today) {
        const overdue = deadline < today || (time != null && time < clock);
        return entry(`${deadline}T${time ?? "23:59"}`, "締切", "later", overdue, !time);
      }
      if (item.live_subtasks?.length) return entry(`${today}T${clock}`, "作業中", "current");
      if (start && start <= today && (!end || end >= today)) {
        const time = isoTime(item.est_start_at);
        const current = start < today || !time || time <= clock;
        return entry(`${today}T${current ? clock : time}`, current ? "期間中" : "開始予定", current ? "current" : "later");
      }
    }

    const recentAt = recentDone.get(item.id);
    const completed = [
      ...(recentAt != null ? [new Date(recentAt).toISOString()] : []),
      ...(item.status === "完了" ? [item.end_at] : []),
      ...item.subtasks.filter((task) => task.done).map((task) => task.end_at ?? task.updated_at),
    ].filter((at) => instantDateKey(at) === today)
      .map((at) => instantTime(at) ?? "00:00").sort().at(-1);
    if (completed) return entry(`${today}T${completed}`, "済み", "done");
    if (item.status === "完了") return [];
    const startTime = isoTime(item.est_start_at);
    if (start && start > today && (!deadline || start < deadline)) {
      return entry(`${start}T${startTime ?? "00:00"}`, "開始予定", "later", false, !startTime);
    }
    if (deadline) return entry(`${deadline}T${time ?? "23:59"}`, "締切", "later", false, !time);
    const endTime = isoTime(item.est_end_at);
    if (end && end >= today) return entry(`${end}T${endTime ?? "23:59"}`, "終了予定", "later", false, !endTime);
    return [];
  }).sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id);
  const plans = rows.filter((row) => row.kind !== "done" && !row.overdue);
  return { rows, next: plans.slice(0, 3), remaining: plans.filter((row) => row.at.startsWith(today)).length };
}

/* モックの timeline(rows)：時刻・点・題・一言の線1本。 */
export function BoardTimeline({ rows, today, openItem }: {
  rows: readonly TimelineRow[];
  today: string;
  openItem: (id: number) => void;
}) {
  return <ul className="tl">{rows.map((row) => <li key={row.id}
    className={row.kind === "current" ? "now" : row.overdue ? "over" : row.kind}>
    <button type="button" onClick={() => openItem(row.id)}>
      <time dateTime={row.dateOnly ? row.at.slice(0, 10) : row.at}>
        {row.at.slice(0, 10) === today ? (row.dateOnly ? "終日" : row.at.slice(11)) : row.at.slice(5, 10).replace("-", "/")}
      </time>
      {row.kind === "current" && <em>いま</em>}
      <b>{row.title}{row.overdue && "・超過"}</b><span>{row.detail}</span>
    </button>
  </li>)}</ul>;
}

/* モックの todayPanel()：黒いパネルに、今日すすんだ手の数と24の点。onOpen があれば押して今日タブへ。 */
export function TodayPanel({ hands, hours, nowHour, onOpen }: {
  hands: number;
  hours: ReadonlySet<number>;
  nowHour: number;
  onOpen?: () => void;
}) {
  const content = <>
    <div className="h"><span>今日すすんだ手</span><Num tag="b" value={hands} count><small>手</small></Num></div>
    <div className="g24" aria-hidden="true">{Array.from({ length: 24 }, (_, hour) =>
      <i key={hour} className={hour === nowHour ? "cur" : hours.has(hour) ? "on" : undefined}
        style={{ "--n": hour } as CSSProperties} />)}</div>
    <div className="axis" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>
  </>;
  return onOpen ?
    <button className="panel" type="button" onClick={onOpen} aria-label={`今日すすんだ手 ${hands}手。今日を開く`}>{content}</button> :
    <div className="panel">{content}</div>;
}

/* モックの viewToday()。 */
export function TodayTab({ timeline, today, nowHour, hands, hours, reports, openItem, openReports, openNow }: {
  timeline: ReturnType<typeof boardTimeline>;
  today: string;
  nowHour: number;
  hands: number;
  hours: ReadonlySet<number>;
  reports: number;
  openItem: (id: number) => void;
  openReports: () => void;
  openNow: () => void;
}) {
  const intro = useIntro();
  return <div className="bp">
    <div className="view today-grid" data-in={intro}>
      <div className="stack12">
        <TodayPanel hands={hands} hours={hours} nowHour={nowHour} />
        <div className="mini">
          <button type="button" onClick={openReports}>今日の報告<b>{reports}</b></button>
          <button type="button" onClick={openNow}>予定の残り<b>{timeline.remaining}</b></button>
        </div>
      </div>
      {/* 広い画面では、見出しの行を付けた盤にする（狭い画面では .board も .cap も箱を作らない） */}
      {timeline.rows.length ? <div className="board">
        <div className="cap" aria-hidden="true"><span>時刻</span><span>案件</span><span>だれが・ようす</span></div>
        <BoardTimeline rows={timeline.rows} today={today} openItem={openItem} />
      </div> :
        <p className="empty">今日の予定と済んだことはまだありません</p>}
    </div>
  </div>;
}
