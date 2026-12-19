import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { z } from "zod";
import type { boardProgressShape } from "../../../server/src/subtaskBoardProgress";
import { timelineClock, timelinePoint, timelinePointLabel } from "../timeline";
import "./board-progress.css";

type Progress = z.infer<typeof boardProgressShape>;
type ProgressRow = {
  board_progress?: Progress;
  done?: boolean;
  people?: string | null;
  paused_at?: string | null;
  est_start_at?: string | null;
  is_returned?: boolean;
};
type SignalState = "live" | "quiet" | "stale" | "waiting" | "paused" | "none";
const stages = ["todo", "working", "artifact", "review", "done"] as const;
const labels = ["未着手", "作業中", "成果物あり", "確認待ち", "完了"] as const;
const minutes = 60_000;

export function isYourTurn(people?: string | null) {
  return people?.split(/[、・]/)[0]?.trim() === "オーナー";
}

export function signalState(row: ProgressRow, now: Date): SignalState {
  const progress = row.board_progress;
  if (!progress || row.done || progress.stage === "todo" || progress.stage === "done" || isYourTurn(row.people)) return "none";
  if (row.paused_at) return "paused";
  if (progress.waiting_for_you) return "waiting";
  if (progress.last_signal_at == null) return "none";
  const elapsed = now.getTime() - progress.last_signal_at;
  if (elapsed >= 180 * minutes) return "stale";
  return elapsed < 15 * minutes ? "live" : "quiet";
}

export function relativeSignal(at: number, now: Date) {
  const elapsed = Math.max(0, Math.floor((now.getTime() - at) / minutes));
  if (elapsed === 0) return "たった今";
  if (elapsed < 60) return `${elapsed}分前`;
  return `${Math.floor(elapsed / 60)}時間前`;
}

export function lastSignalText(row: ProgressRow, now: Date): string | null {
  const progress = row.board_progress;
  if (isYourTurn(row.people)) return "あなたの番";
  switch (signalState(row, now)) {
    case "none": return null;
    case "waiting": return "オーナー待ち";
    case "paused": {
      const label = progress?.suspend_reason ? `中断：${progress.suspend_reason}` : "中断中";
      const planned = timelinePoint(row.est_start_at ?? null);
      return planned && planned.ms > timelineClock(now).getTime() ? `${label}・再開 ${timelinePointLabel(planned)}` : label;
    }
    case "stale": return `${Math.floor((now.getTime() - (progress?.last_signal_at ?? now.getTime())) / (60 * minutes))}時間 動きなし`;
    default: return progress?.last_signal_at == null ? null : relativeSignal(progress.last_signal_at, now);
  }
}

export function nextStep(progress?: Progress) {
  return progress?.steps.find((step) => step.done_at === null);
}

export function queueProgressNote(row: ProgressRow, now: Date, over: boolean) {
  if (isYourTurn(row.people)) return "あなたの番";
  if (row.is_returned) return "差し戻し";
  const state = signalState(row, now);
  if (state === "stale") return `止まってる？ ${lastSignalText(row, now)}`;
  if (state === "waiting") return "オーナー待ち";
  if (state === "paused") return lastSignalText(row, now);
  if (over) return "目安超え";
  const step = nextStep(row.board_progress);
  return !step ? lastSignalText(row, now) : `次：${step.title}`;
}

const clock = new Intl.DateTimeFormat("ja-JP", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Tokyo",
});
export const boardClock = (date: Date | number) => clock.format(date);

export function LastSignal({ row, now }: { row: ProgressRow; now: Date }) {
  const text = lastSignalText(row, now);
  return text && <span className="hdot-signal" data-signal={signalState(row, now)}>{text}</span>;
}

function useNewDot<T extends Element>(latest: number | undefined) {
  const currentDot = useRef<T | null>(null);
  const previous = useRef(latest);
  useEffect(() => {
    const last = previous.current;
    previous.current = latest;
    if (latest === undefined || latest <= (last ?? -1)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const animation = currentDot.current?.animate?.(
      [{ transform: "scale(0)" }, { transform: "scale(1)" }],
      { duration: 350, easing: "ease-out" },
    );
    return () => animation?.cancel();
  }, [latest]);
  return currentDot;
}

export function StepRing({ progress, avatar }: { progress?: Progress; avatar: ReactNode }) {
  const stage = progress ? stages.indexOf(progress.stage) + 1 : 0;
  const count = progress?.count ?? (stage > 0 ? { done: stage, total: 5, unit: "段" } : null);
  const filled = count ? Math.min(24, Math.round(24 * count.done / count.total)) : 0;
  const currentDot = useNewDot<SVGCircleElement>(count?.done);
  return (
    <span className="hdot-ring-row" data-all-done={count?.unit === "手" && count.done === count.total && progress?.stage !== "done"}>
      <span className="hdot-ring" aria-hidden="true">
        <svg viewBox="0 0 76 76" width="76" height="76">
          {Array.from({ length: 24 }, (_, index) => {
            const angle = index * Math.PI / 12;
            return <circle key={index} ref={index === filled - 1 ? currentDot : undefined} cx={38 + Math.sin(angle) * 33} cy={38 - Math.cos(angle) * 33}
              r="2.6" data-dot={index === filled - 1 ? "current" : index < filled ? "on" : "off"}
              style={{ "--dot-order": index } as CSSProperties} />;
          })}
        </svg>
        <span className="hdot-portrait">{avatar}</span>
      </span>
      {count && <span className="hdot-ring-value"><b>{count.done}/{count.total}</b><small>{count.unit}</small>
        {count.unit === "手" && count.done === count.total && progress?.stage !== "done" &&
          <span className="hdot-all-hands">最後の手まで済み・完了待ち</span>}
      </span>}
    </span>
  );
}

export function ItemSegments({ done, total }: { done: number; total: number }) {
  if (total === 0) return null;
  const filled = Math.round(21 * done / total);
  return <span className="hdot-item-segments" role="img" aria-label={`${done}/${total}件 完了`}>
    <span className="hdot-dot-strip" aria-hidden="true">
      {Array.from({ length: 21 }, (_, index) =>
        <i key={index} data-dot={index < filled ? "on" : "off"} style={{ "--dot-order": index } as CSSProperties} />)}
    </span>
  </span>;
}

type TodayProgress = { hands: number[]; done: number; start_at: number };

export function TodayStrip({ today, onOpen }: { today: TodayProgress; onOpen: () => void }) {
  const hours = new Set(today.hands.map((at) => Math.floor((at - today.start_at) / (60 * minutes))));
  return (
    <button type="button" className="bplus-today-strip" onClick={onOpen}>
      <span>今日 <b>{today.hands.length}手</b></span>
      <span className="hdot-dot-strip" aria-hidden="true">
        {Array.from({ length: 24 }, (_, hour) => (
          <i key={hour} data-dot={hours.has(hour) ? "on" : "off"} />
        ))}
      </span>
    </button>
  );
}

export function TodayPanel({ today, now }: {
  today: { hands: number[]; done: number; start_at: number }; now: Date;
}) {
  const slots = today.hands.map((at) => Math.floor((at - today.start_at) / (15 * minutes)))
    .filter((slot) => slot >= 0 && slot < 96);
  const occupied = new Set(slots);
  const newest = Math.max(-1, ...slots);
  const currentDot = useNewDot<HTMLElement>(today.hands.at(-1));
  return <section className="hdot-today" aria-label="今日すすんだ手">
    <div className="hdot-panel-head">
      <div><span>今日すすんだ手</span><div><b>{today.hands.length}</b><small>手</small></div></div>
      <div className="hdot-today-done"><span>完了</span><b>{today.done}</b></div>
    </div>
    <div className="hdot-today-grid" aria-hidden="true">
      {Array.from({ length: 96 }, (_, index) =>
        <i key={index} ref={index === newest ? currentDot : undefined} data-dot={index === newest ? "current" : occupied.has(index) ? "on" : "off"}
          style={{ "--dot-order": index, gridColumn: Math.floor(index / 4) + 1, gridRow: index % 4 + 1 } as CSSProperties} />)}
    </div>
    <div className="hdot-axis"><span>4:00</span><span>12:00</span><span>20:00</span><span>いま {boardClock(now)}</span></div>
  </section>;
}

const stageEvent = [null, "started", ["artifact", "report"], "waiting_created", "done"] as const;
const eventLabels: Record<Progress["events"][number]["kind"], string> = {
  started: "開始", step_planned: "手を追加", step_done: "手 済", artifact: "成果物",
  report: "報告", waiting_created: "確認依頼", waiting_resolved: "確認の応答",
  returned: "差し戻し", suspended: "中断", resumed: "再開", done: "完了", skipped: "飛ばし記録",
};

export function StageDots({ progress }: { progress: Progress }) {
  const stageIndex = stages.indexOf(progress.stage);
  return <ol className="hdot-stages" aria-label="段の履歴">
    {labels.map((label, index) => {
      const kinds = stageEvent[index];
      const event = progress.events.find((event) => kinds === event.kind
        || (Array.isArray(kinds) && kinds.some((kind) => kind === event.kind)));
      return <li key={label} aria-current={index === stageIndex ? "step" : undefined}>
        <i style={{ "--dot-order": index } as CSSProperties} data-dot={index === stageIndex ? "current" : index < stageIndex ? "on" : "off"} />
        <span>{label}</span><time>{event ? boardClock(event.at_ms) : "なし"}</time>
      </li>;
    })}
  </ol>;
}

export function ActivityDots({ progress, now, compact = false }: { progress: Progress; now: Date; compact?: boolean }) {
  const length = compact ? 12 : 36;
  const interval = 180 * minutes / length;
  const buckets = Array<number>(length).fill(0);
  const since = now.getTime() - 180 * minutes;
  let newest = -1;
  for (const event of progress.events) {
    if (event.at_ms < since || event.at_ms > now.getTime()) continue;
    const index = Math.min(length - 1, Math.floor((event.at_ms - since) / interval));
    buckets[index] = (buckets[index] ?? 0) + 1;
    newest = Math.max(newest, index);
  }
  return <>
    <div className="hdot-activity" style={{ "--bucket-count": length } as CSSProperties} aria-label="直近3時間の動き">
      {buckets.map((count, index) => <i key={index} style={{ "--dot-order": index } as CSSProperties} data-dot={index === newest ? "current" : count > 1 ? "on" : count === 1 ? "single" : "off"} />)}
    </div>
    {!compact && <div className="hdot-axis"><span>{boardClock(since)}</span><span>{boardClock(since + 90 * minutes)}</span><span>いま</span></div>}
  </>;
}

export function ProgressDetail({ row, title, itemTitle, now, workedMinutes, estimate, legacy, write }: {
  row: ProgressRow & { updated_at: string }; title: string; itemTitle?: string; now: Date;
  workedMinutes: number; estimate: number | null; legacy: number | null;
  write: (action: "plan" | "add" | "check" | "continue" | "pause" | "done", value?: string | number) => Promise<unknown>;
}) {
  const [entry, setEntry] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [pausing, setPausing] = useState(false);
  const [reason, setReason] = useState("");
  const progress = row.board_progress;
  if (isYourTurn(row.people)) return <p className="hdot-signal" data-signal="waiting">あなたの番</p>;
  if (!progress) return null;
  const state = signalState(row, now);
  const next = nextStep(progress);
  const count = progress.count;
  const canEdit = progress.stage !== "todo" && progress.stage !== "done";
  const estimateSource = { route_worktype: "経路×種別の中央値", route: "経路の中央値", manual: "手入力" };
  const send = async (action: Parameters<typeof write>[0], value?: string | number) => {
    setBusy(true);
    setMessage("");
    try {
      const result = await write(action, value);
      if (result && typeof result === "object" && "ok" in result && !result.ok) throw new Error();
      if (action === "plan" || action === "add") setEntry("");
      if (action === "pause") setPausing(false);
    } catch {
      setMessage("保存できませんでした");
    } finally {
      setBusy(false);
    }
  };
  return <section className="hdot-detail" aria-label={`${title}の進捗詳細`}>
    {itemTitle && <small>{itemTitle}</small>}
    <h3>{title}</h3>
    <div className="hdot-detail-status">
      {state === "live" && <strong className="hdot-live-mark">動いてる</strong>}
      <LastSignal row={row} now={now} />
      {row.is_returned && <strong className="hdot-over">差し戻し</strong>}
      {row.people && <span>{row.people}</span>}
    </div>
    <div className="hdot-detail-panel">
      <div className="hdot-panel-head">
        {count && <div><span>{count.unit === "手" ? "済んだ手" : "済んだ件数"}</span><div><b>{count.done}</b><small>/{count.total}{count.unit}</small></div></div>}
        <div className="hdot-current-stage"><span>いまの段</span><strong>{labels[stages.indexOf(progress.stage)]}</strong></div>
      </div>
      <StageDots progress={progress} />
    </div>
    {(progress.steps.length > 0 || canEdit) && <div className="hdot-detail-section">
      <h4>やること</h4>
      {progress.steps.map((step) => <button className="hdot-step" key={step.id} type="button"
        disabled={!canEdit || busy || step.done_at !== null}
        onClick={() => void send("check", step.id)} aria-label={step.done_at != null ? `${step.title} 済` : `${step.title}を済にする`}>
        <i data-dot={step.done_at !== null ? "on" : step.id === next?.id ? "current" : "off"} />
        {step.title}{step.added_after_start && <small>追加</small>}
      </button>)}
      {canEdit && count?.unit === "手" && count.done === count.total && <p>最後の手まで済み・完了待ち</p>}
      {progress.steps.some((step) => step.added_after_start) &&
        <p>開始後に{progress.steps.filter((step) => step.added_after_start).length}手追加</p>}
      {canEdit && progress.steps.length < 12 && <>
        {progress.steps.length
          ? <input aria-label="追加する手" value={entry} onChange={(event) => setEntry(event.target.value)} />
          : <textarea aria-label="やることリスト" placeholder="1行に1手（3〜7手を推奨）" value={entry} onChange={(event) => setEntry(event.target.value)} />}
        <button type="button" disabled={busy || !entry.trim()}
          onClick={() => void send(progress.steps.length ? "add" : "plan", entry)}>
          {progress.steps.length ? "手を追加" : "手を宣言"}
        </button>
      </>}
    </div>}
    <div className="hdot-detail-section">
      <h4>動き</h4>
      <ActivityDots progress={progress} now={now} />
      <ol className="hdot-events">{progress.events.slice(-3).reverse().map((event) =>
        <li key={event.id}><time>{boardClock(event.at_ms)}</time> {eventLabels[event.kind]} {event.detail} {event.actor}</li>)}</ol>
    </div>
    <div className="hdot-detail-section">
      <h4>時間</h4>
      <dl className="hdot-times" data-over={estimate != null && workedMinutes > estimate * 1.5}>
        <div><dt>目安{progress.est_source && <small>（{estimateSource[progress.est_source]}）</small>}</dt>
          <dd>{estimate != null && "約"}<b>{estimate == null ? "—" : Math.round(estimate)}</b>{estimate != null && "分"}</dd></div>
        <div><dt>いままで</dt><dd><b>{Math.floor(workedMinutes)}</b>分</dd></div>
      </dl>
      {estimate != null && workedMinutes > estimate * 1.5 && <p className="hdot-over">目安超え</p>}
    </div>
    {state === "stale" && <div className="hdot-detail-section">
      <strong className="hdot-over">止まってる？</strong>
      <div className="hdot-detail-actions">
        <button type="button" disabled={busy} onClick={() => void send("continue")}>継続</button>
        <button type="button" disabled={busy} onClick={() => setPausing(!pausing)}>中断</button>
        <button type="button" disabled={busy} onClick={() => void send("done")}>終了</button>
      </div>
      {pausing && <>
        <input aria-label="中断の理由" value={reason} onChange={(event) => setReason(event.target.value)} />
        <button type="button" disabled={busy || !reason.trim()} onClick={() => void send("pause", reason)}>中断を記録</button>
      </>}
    </div>}
    {legacy != null && <small>旧記録 {legacy}%（{new Intl.DateTimeFormat("ja-JP", { month: "numeric", day: "numeric", timeZone: "Asia/Tokyo" }).format(new Date(row.updated_at))}）</small>}
    {message && <p role="alert">{message}</p>}
  </section>;
}
