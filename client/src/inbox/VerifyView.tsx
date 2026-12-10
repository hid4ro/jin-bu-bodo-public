import { useEffect, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from "react";
import { learningWeekCount } from "../../../server/src/learningWeek";
import type { LearningBoard } from "../../../server/src/learningLoop";
import { Face } from "./NowTab";
import { Num } from "./motion";
import { matchesPastQuery } from "./PastTab";

type Lesson = LearningBoard["lessons"][number];
type Failure = LearningBoard["failures"][number];
type Scope = Pick<Lesson, "categories" | "workTypes" | "keywords">;

export const emptyLearningBoard: LearningBoard = {
  weekStart: 0,
  redoneSubtaskIds: [],
  weeks: Array.from({ length: learningWeekCount }, () => ({ ratio: null, added: false })),
  numbers: { replyMinutes: null, pauses: 0, estimateDelta: null },
  failures: [],
  lessons: [],
};

function percent(value: number | null) {
  return value == null ? null : Math.round(value * 100);
}

function signed(value: number) {
  return value > 0 ? `+${value}` : String(value);
}

function FirstPassChart({ weeks }: { weeks: LearningBoard["weeks"] }) {
  const current = percent(weeks.at(-1)?.ratio ?? null);
  const first = percent(weeks[0]?.ratio ?? null);
  return <section className="vhero" aria-label="一度で通った割合">
    <div className="vh-num">
      <span>一度で通った</span>
      {current == null ? <b>—<small>%</small></b> : <Num tag="b" value={current} count><small>%</small></Num>}
      <span className="vh-delta">12週前から <strong>{first == null || current == null ? "—" : signed(current - first)}</strong> ポイント</span>
      <span className="vh-key"><i />学びが増えた週</span>
    </div>
    <div className="vh-chart">
      <div className="wks">{weeks.map(({ ratio, added }, week) => {
        const lit = Math.round((ratio ?? 0) * 10);
        const label = week === learningWeekCount - 1 ? "今週" : `${learningWeekCount - 1 - week}週前`;
        return <div className="wk" key={week} role="img"
          aria-label={`${label}・${ratio == null ? "完了なし" : `${percent(ratio)}%`}${added ? "・学びが増えた週" : ""}`}>
          <i className={added ? "lw" : "lw off"} title={added ? "学びが増えた週" : undefined} />
          {Array.from({ length: 10 }, (_, dot) =>
            <i key={dot} className={10 - dot <= lit ? "on" : ""}
              style={{ "--n": week * 3 + dot } as CSSProperties} />)}
        </div>;
      })}</div>
      <div className="axis"><span>12週前</span><span>今週</span></div>
    </div>
  </section>;
}

function WeeklyNumbers({ numbers, reportRatio }: { numbers: LearningBoard["numbers"]; reportRatio: number | null }) {
  const { replyMinutes, pauses, estimateDelta } = numbers;
  const rows = [
    { label: "返事まで", value: replyMinutes == null ? "—" : `平均 ${Math.round(replyMinutes)}分`, fill: (replyMinutes ?? 0) / 60 },
    { label: "止まった回数", value: `${pauses}回`, fill: pauses / 10 },
    { label: "推定とのズレ", value: estimateDelta == null ? "—" : `${signed(percent(estimateDelta)!)}%`, fill: Math.abs(estimateDelta ?? 0) },
    { label: "報告の既読", value: reportRatio == null ? "—" : `${percent(reportRatio)}%`, fill: reportRatio ?? 0 },
  ];
  return <>
    <div className="sec">今週の数字</div>
    <div className="list pad16 stack12">{rows.map(({ label, value, fill }, row) =>
      <div className="stat" key={label}>
        <span>{label}</span><span className="track"><i style={{ "--p": Math.max(0, Math.min(fill, 1)),
          animationDelay: `${row * 80}ms` } as CSSProperties} /></span><b>{value}</b>
      </div>)}</div>
  </>;
}

export function draftForFailure({ draft, recovery }: Pick<Failure, "draft" | "recovery">) {
  const firstSentence = recovery?.trim().match(/^.+?(?:[。！？!?]|\.(?=\s|$)|\r?\n|$)/)?.[0]?.trim() ?? "";
  return (draft?.trim() || firstSentence).slice(0, 120);
}

function FailureCard({ failure, disabled, portrait, adopt }: {
  failure: Failure; disabled: boolean; portrait: (name: string) => string | undefined;
  adopt: (id: number, text: string) => Promise<void>;
}) {
  const [draft, setDraft] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const person = failure.person || "担当者未定";
  if (draft === undefined) return <div className="fail">
    <div className="who"><Face name={person} src={portrait(person)} size="s" />
      <div><b>{failure.title}</b><span>{person}・{failure.item}</span></div></div>
    <button className="btn" type="button" onClick={() => setDraft(draftForFailure(failure))}>学びにする</button>
  </div>;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!draft?.trim() || disabled || busy) return;
    setBusy(true);
    setError(false);
    try {
      await adopt(failure.id, draft.trim());
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  return <form className="fail draft" onSubmit={submit}>
    <span className="tag">{failure.draft?.trim() ? "AI の下書き" : "下書き"}</span>
    {/* 一行の文だが、狭い幅でも切れずに折り返して読めるよう textarea にする。Enter は改行せずに送る。 */}
    <p><textarea aria-label="学びの下書き" placeholder="次に気をつけることを一行で" maxLength={120} rows={2} value={draft} autoFocus
      onChange={(event) => setDraft(event.target.value.replace(/[\r\n]+/g, " "))}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }} /></p>
    <span className="src">{failure.item}「{failure.title}」から</span>
    <div className="acts">
      <button className="btn ink" type="submit" disabled={disabled || busy || !draft.trim()}>学びの帳に入れる</button>
      <button className="btn" type="button" disabled={busy} onClick={() => { setDraft(undefined); setError(false); }}>やめる</button>
    </div>
    {error && <span role="alert">学びを保存できませんでした</span>}
  </form>;
}

function LessonCard({ lesson, open, fresh, onToggle, disabled, edit, retire }: {
  lesson: Lesson; open: boolean; fresh: boolean; onToggle: () => void; disabled: boolean;
  edit: (id: number, text: string, scope: Scope) => Promise<void>;
  retire: (id: number) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const scopeFields = [["categories", "案件カテゴリ"], ["workTypes", "作業種別"], ["keywords", "題の語"]] as const;
  async function save(action: () => Promise<void>) {
    setBusy(true);
    setError(false);
    try {
      await action();
      setEditing(false);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  return <article className={fresh ? "lcard fresh" : "lcard"} data-st={lesson.signal}>
    <button type="button" data-lopen={lesson.id} aria-expanded={open} onClick={onToggle}>
      <span className="chip">{lesson.status === "retired" ? "終了" : lesson.signal}</span>
      <h4>{lesson.text}</h4>
      {lesson.source && <span className="from">{lesson.source}から</span>}
      <span className="nums"><span><b>{lesson.used}</b>回 読まれた</span><span><b>{lesson.recurred}</b>回 再発</span></span>
    </button>
    {open && <div className="lmore">
      <span>読んだ案件</span>
      {lesson.cases.length ? lesson.cases.map((title) => <em key={title}>{title}</em>) : <em>まだありません</em>}
      {lesson.status === "active" && <div className="acts">
        <button className="btn" type="button" disabled={disabled || busy} onClick={() => void save(() => retire(lesson.id))}>もう要らない</button>
        <button className="btn" type="button" disabled={disabled || busy} onClick={() => setEditing(true)}>直す</button>
      </div>}
      {editing && <form className="stack10" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const text = String(form.get("text")).trim();
        const scope = (key: keyof Scope) => [...new Set(String(form.get(key)).split(/\r?\n/).map((entry) => entry.trim()).filter(Boolean))];
        if (text) void save(() => edit(lesson.id, text, {
          categories: scope("categories"), workTypes: scope("workTypes"), keywords: scope("keywords"),
        }));
      }}>
        <label>学び<input name="text" maxLength={120} defaultValue={lesson.text} required /></label>
        {scopeFields.map(([key, title]) => <label key={key}>{title}
          <textarea name={key} defaultValue={lesson[key].join("\n")} />
        </label>)}
        <div className="acts">
          <button className="btn ink" type="submit" disabled={busy}>保存する</button>
          <button className="btn" type="button" disabled={busy} onClick={() => setEditing(false)}>やめる</button>
        </div>
      </form>}
      {error && <span role="alert">学びを保存できませんでした</span>}
    </div>}
  </article>;
}

/** 詳しい数字の一行。名前を押すと、その場で中身が開く。 */
export type VerifyDetail = { name: string; count?: number; body: ReactNode };

function DetailRows({ rows, note }: { rows: VerifyDetail[]; note?: string }) {
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  return <details className="grp">
    <summary>詳しい数字<small>{rows.length}</small></summary>
    <div className="list bare">{rows.map(({ name, count, body }) =>
      <details key={name} onToggle={(event) => {
        if (event.currentTarget.open) setOpened((names) => new Set(names).add(name));
      }}>
        <summary><b>{name}</b>{count != null && <span>{count}件</span>}</summary>
        {opened.has(name) && <div className="legacy">{body}</div>}
      </details>)}
      {note && <div><span>{note}</span></div>}</div>
  </details>;
}

export type VerifyViewProps = {
  board: LearningBoard;
  query: string;
  focusedLesson?: number;
  reportRatio: number | null;
  reviewCount: number;
  reviews: ReactNode;
  details: VerifyDetail[];
  detailNote?: string;
  status?: ReactNode;
  disabled: boolean;
  portrait: (name: string) => string | undefined;
  adopt: (id: number, text: string) => Promise<number>;
  edit: (id: number, text: string, scope: Scope) => Promise<void>;
  retire: (id: number) => Promise<void>;
};

export function VerifyView({ board, query, focusedLesson, reportRatio, reviewCount, reviews, details, detailNote,
  status, disabled, portrait, adopt, edit, retire }: VerifyViewProps) {
  const [open, setOpen] = useState(focusedLesson);
  const [fresh, setFresh] = useState<number>();
  const cards = useRef<HTMLDivElement>(null);
  const focusedReady = board.lessons.some((lesson) => lesson.id === focusedLesson);
  useEffect(() => {
    if (focusedLesson == null || !focusedReady) return;
    setOpen(focusedLesson);
    cards.current?.querySelector<HTMLButtonElement>(`[data-lopen="${focusedLesson}"]`)?.focus();
  }, [focusedLesson, focusedReady]);
  useEffect(() => {
    if (fresh == null) return;
    const timer = window.setTimeout(() => setFresh(undefined), 400);
    return () => window.clearTimeout(timer);
  }, [fresh]);

  const activeCount = board.lessons.filter((lesson) => lesson.status === "active").length;
  const lessons = board.lessons.filter((lesson) => lesson.id === focusedLesson || lesson.id === fresh ||
    (lesson.status === "active" && matchesPastQuery(query, lesson.text, lesson.source)));
  const failures = board.failures.filter((failure) =>
    matchesPastQuery(query, failure.title, failure.item, failure.draft, failure.recovery));
  return <>
    {status}
    <div className="vgrid">
      <FirstPassChart weeks={board.weeks} />
      <section className="vcol va">
        <div className={reviewCount ? "sec red" : "sec"}>完了確認<small>{reviewCount}</small></div>
        {reviews}
        <div className="sec">学びになっていない失敗<small>{failures.length}</small></div>
        {failures.length ? failures.map((failure) =>
          <FailureCard key={failure.id} failure={failure} disabled={disabled} portrait={portrait}
            adopt={async (id, text) => {
              const adopted = await adopt(id, text);
              if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) setFresh(adopted);
            }} />) :
          <p className="empty">{query ? "該当する失敗はありません" : "失敗はすべて学びになっています"}</p>}
      </section>
      <section className="vcol vb">
        <div className="sec">学びの帳<small>{activeCount}</small></div>
        <p className="vnote">似た作業を始める前に、AI がここを読みます</p>
        <div className="lcards" ref={cards}>
          {lessons.length ? lessons.map((lesson) => <LessonCard key={lesson.id} lesson={lesson}
            open={open === lesson.id} fresh={fresh === lesson.id} disabled={disabled} edit={edit} retire={retire}
            onToggle={() => setOpen((id) => id === lesson.id ? undefined : lesson.id)} />) :
            <p className="empty">{query ? `「${query}」の学びはありません` : "学びはまだありません"}</p>}
        </div>
      </section>
      <section className="vcol vc">
        <WeeklyNumbers numbers={board.numbers} reportRatio={reportRatio} />
        <DetailRows rows={details} note={detailNote} />
      </section>
    </div>
  </>;
}

