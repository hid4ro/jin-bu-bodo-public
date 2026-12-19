import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { attachmentVersionMismatch, pickAttachments, previewLines } from "./nowText";
import { BoardTimeline, TodayPanel, type TimelineRow } from "./TodayTab";
import { calm, Num, useFlip, useIntro, useLeave } from "./motion";
import { waitingGuiltMeter } from "./waitingGuiltMeter";
import "./bplus.css";

/* いまタブ。入れ子とクラス名は mock-bplus.html の viewNow・youCard・column・queueList・sheet・liveSheet
   をそのまま写している。見た目は bplus.css だけで決まる。 */

export type NowRequest = {
  key: string; itemId: number; title: string; person: string; ago: string; createdAt: number; body: string;
  version: string | null; structured: boolean;
  files: { id: number; name: string; url: string }[];
};
export type NowPerson = { name: string; summary: string; live?: boolean; stalled?: boolean };
export type NowColumn = {
  id: number; title: string; ago: string; progress: number; waiting: boolean; stalled?: boolean;
  people: NowPerson[]; delegations: { id: number; person: NowPerson }[];
  /** この案件で、残っている作業がレビューだけの人。木のいちばん下に置き、上向きの点線でつなぐ。 */
  reviewers?: NowPerson[];
};
export type NowWork = {
  itemId: number; name: string; title: string; summary: string; at: number; ago: string;
  since?: string; stalled: boolean; progress: number;
};
export type NowQueueRow = {
  id: number; rank: number; title: string; person: string; detail?: string; status: string;
  waiting: boolean; locked: boolean; removable: boolean;
  /** sub 3458：何待ちなのかの理由1行（あれば status の代わりに出す）。 */
  waitingReason?: string;
  /** 罪悪感メーターの起算（waiting_request.published_at）。未掲載は null。 */
  waitingSince?: string | null;
};
export type NowProposal = { id: number; title: string; rank: number; reason: string };
export type WorkFocus = { name: string; itemId?: number };
type QueueAction = "top" | "end" | "position" | "drop" | "unlock";
type Props = {
  portrait: (name: string) => string | undefined;
  requests: NowRequest[]; oldest: string; columns: NowColumn[]; work: NowWork[];
  queue: NowQueueRow[]; pool: { key: string; itemId: number; title: string }[];
  proposal?: NowProposal; unread: number; hours: ReadonlySet<number>; hands: number;
  timeline?: { rows: TimelineRow[]; today: string; nowHour: number };
  sheet?: "waiting" | "working"; disabled: boolean; queueBusy: boolean; poolError: boolean;
  onRetryPool: () => void;
  openItem: (id: number, replace?: boolean, tab?: "talk", sheet?: "answer") => void;
  openSheet: (sheet: "waiting" | "working") => void; close: () => void;
  openReports: () => void; openToday: () => void;
  onDisplayed: (request: NowRequest) => void;
  onReply: (request: NowRequest, kind: "done" | "redo", comment: string) => void;
  onRank: (id: number, action: QueueAction, target?: number) => Promise<string>;
  onRemove: (id: number) => void;
  /** sub 3458：案件そのものの削除（確認は行メニュー側で2段階）。 */
  onDelete?: (id: number) => Promise<string>;
  openWaitingList: () => void;
  undo: { id: string; title: string }[];
  onUndo: (id: string) => void;
  onExclude: (id: number, excluded: boolean) => void;
  held: { id: number; title: string }[];
  onProposal: (id: number, accept: boolean) => Promise<string>;
  onPoke: (work: NowWork) => Promise<boolean>;
};

export function Face({ name, src, size = "" }: { name: string; src?: string; size?: string }) {
  const className = `face${size ? ` ${size}` : ""}`;
  return src ? <img src={src} alt="" className={className} /> :
    <span className={className} aria-hidden="true">{name.slice(0, 1)}</span>;
}

export function Progress({ value }: { value: number }) {
  return <span className="pbar" role="img" aria-label={`進捗 ${Math.round(value * 100)}%`}>
    <i style={{ "--p": Math.max(0, Math.min(1, value)) } as CSSProperties} />
  </span>;
}

const fileLink = (file: NowRequest["files"][number]) => /^(https?:\/\/|\/(?![/\\]))/i.test(file.url) ?
  <a href={file.url} target="_blank" rel="noreferrer">{file.name}</a> : <span>{file.name}</span>;

/** 添付は、本文の版に合うもの（無ければいちばん新しい1件）だけを出し、残りは「ほか N件」に畳む。 */
export function Attachments({ request }: { request: NowRequest }) {
  if (!request.files.length) return null;
  const { shown, rest } = pickAttachments(request.files, request.version, request.body);
  return <div className="att">{shown.map((file) => <div key={file.id}>
    {fileLink(file)}
    {attachmentVersionMismatch(request.version, request.body, file.name) && <strong>本文と版が違います</strong>}
  </div>)}
    {rest.length > 0 && <details className="att-more"><summary>ほか {rest.length}件の添付</summary>
      <ul>{rest.map((file) => <li key={file.id}>{fileLink(file)}</li>)}</ul>
    </details>}
  </div>;
}

/* モックの .shade + .sheet。閉じるのは、外を押す・Escape・ブラウザの戻る。
   キーボードと読み上げのために「閉じる」ボタンを持つ（Tab で来た時だけ見える）。 */
/* leaving を立てると、出ていく動きを済ませてから close を呼ぶ（答え終わった時に親から閉じる用）。 */
export function NowSheet({ label, heading, close: done, leaving, children }: { label: string; heading: ReactNode; close: () => void; leaving?: boolean; children: ReactNode }) {
  const dialog = useRef<HTMLElement>(null);
  // 閉じる時は、出ていく動きの分だけ待ってから本当に閉じる（done）。
  const [out, close] = useLeave(done);
  const intro = useIntro();
  useEffect(() => { if (leaving) close(); }, [leaving]); // eslint-disable-line react-hooks/exhaustive-deps
  // 中身が入れ替わって高さが変わる時（答えたあとの「送りました」など）は、前の高さから今の高さへなめらかに。
  useLayoutEffect(() => {
    const sheet = dialog.current;
    if (!sheet || calm() || typeof ResizeObserver === "undefined") return;
    let last = sheet.offsetHeight, busy = false;
    const watch = new ResizeObserver(() => {
      if (busy) return;
      const now = sheet.offsetHeight;
      if (!last || Math.abs(now - last) < 8) { last = now; return; }
      busy = true;
      const settle = () => { busy = false; last = sheet.offsetHeight; };
      const pin = { overflow: "hidden", alignContent: "start" };
      sheet.animate([{ height: `${last}px`, ...pin }, { height: `${now}px`, ...pin }],
        { duration: 320, easing: "cubic-bezier(.2,0,0,1)" }).finished.then(settle, settle);
    });
    watch.observe(sheet);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    const previous = document.activeElement;
    const preventBackgroundScroll = (event: Event) => {
      if (event.target instanceof Node && !dialog.current?.contains(event.target)) event.preventDefault();
    };
    document.addEventListener("wheel", preventBackgroundScroll, { passive: false });
    document.addEventListener("touchmove", preventBackgroundScroll, { passive: false });
    dialog.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("wheel", preventBackgroundScroll);
      document.removeEventListener("touchmove", preventBackgroundScroll);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);
  return <>
    <div className={out ? "shade out" : "shade"} onClick={close} />
    <section ref={dialog} tabIndex={-1} className={out ? "sheet out" : "sheet"} data-in={intro} role="dialog" aria-modal="true" aria-label={label}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
        if (event.key !== "Tab") return;
        const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled)"));
        const edge = event.shiftKey ? controls[0] : controls.at(-1);
        if (document.activeElement === edge || document.activeElement === dialog.current) {
          event.preventDefault();
          (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
        }
      }}>
      <div className="grab" /><div className="step">{heading}</div>
      {children}
      <button className="shut" type="button" onClick={close}>閉じる</button>
    </section>
  </>;
}

/* 段と段をつなぐ線の道すじ。まっすぐ下ろせない時は、途中（fork の高さ）で横に渡して角を丸める。 */
export function wirePath(sx: number, sy: number, tx: number, ty: number, fork: number) {
  if (Math.abs(tx - sx) < 1) return `M${sx} ${sy}V${ty}`;
  const r = Math.min(8, Math.abs(tx - sx) / 2, Math.abs(fork - sy), Math.abs(ty - fork));
  const dx = Math.sign(tx - sx) * r, dy = Math.sign(ty - sy) * r;
  return `M${sx} ${sy}V${fork - dy}Q${sx} ${fork} ${sx + dx} ${fork}H${tx - dx}Q${tx} ${fork} ${tx} ${fork + dy}V${ty}`;
}

/* 横向き（広い画面の「だれが何を」）の道すじ。左右に進み、高さが違う時は途中（fork の横位置）で縦に渡して角を丸める。 */
export function wirePathAcross(sx: number, sy: number, tx: number, ty: number, fork: number) {
  if (Math.abs(ty - sy) < 1) return `M${sx} ${sy}H${tx}`;
  const r = Math.min(8, Math.abs(ty - sy) / 2, Math.abs(fork - sx), Math.abs(tx - fork));
  const dx = Math.sign(tx - sx) * r, dy = Math.sign(ty - sy) * r;
  return `M${sx} ${sy}H${fork - dx}Q${fork} ${sy} ${fork} ${sy + dy}V${ty - dy}Q${fork} ${ty} ${fork + dx} ${ty}H${tx}`;
}

type Wire = { key: string; up: boolean; d: string; tip: string; flow: boolean };
type Wires = { w: number; h: number; lines: Wire[]; down?: number; up?: number; tags?: { key: string; x: number; y: number; label: string; under?: boolean }[] };
const noWires: Wires = { w: 0, h: 0, lines: [] };

/* だれが何を の木。上から、主担当 → 委託 → 任された人 → レビュー（下から上） → レビューする人。
   段（.tier）の入れ子はモックの tree(c) のまま。線だけは、モックの宙に浮いた矢印をやめて、
   人の位置を測って 人から人へ引く（.wires の SVG）。点は、いま動いている相手への線だけを走る。 */
export function CaseTree({ column, portrait, onPerson, flat, across }: {
  column: NowColumn;
  portrait: Props["portrait"];
  onPerson: (name: string) => void;
  flat?: boolean;
  /** 広い画面の「だれが何を」。段を左から右へ並べ、線も横に引く（レビューは右から戻る点線）。 */
  across?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [wires, setWires] = useState(noWires);
  const drawn = useRef("");
  const faces = (kind: "lead" | "help" | "review", people: NowPerson[]) =>
    people.map((person) => <button key={person.name} type="button" className="pp" data-node={kind}
      data-live={person.live ? "" : undefined} data-stall={person.stalled ? "" : undefined}
      onClick={() => onPerson(person.name)}>
      <span className="ring"><Face name={person.name} src={portrait(person.name)} /></span>
      <b>{person.name}</b><span title={person.summary}>{person.summary}</span>
    </button>);
  const tier = (kind: "lead" | "help" | "review", people: NowPerson[]) => <div className="tier">{faces(kind, people)}</div>;
  // いちばん上は案件の主担当。その下に、主担当から作業を任された人（委託の記録がある人が先）。
  const [lead, ...others] = column.people;
  const reviewers = (column.reviewers ?? []).filter((person) => person.name !== lead?.name);
  const reviewing = new Set(reviewers.map((person) => person.name));
  const helpers = new Map<string, NowPerson>();
  for (const { person } of column.delegations) {
    if (person.name !== lead?.name && !reviewing.has(person.name) && !helpers.has(person.name)) helpers.set(person.name, person);
  }
  for (const person of others) if (!reviewing.has(person.name) && !helpers.has(person.name)) helpers.set(person.name, person);

  useLayoutEffect(() => {
    const tree = root.current;
    if (!tree) return;
    const measure = () => {
      // 木の左上からの位置。動きの最中（transform）でもずれないよう、レイアウト上の位置をたどる。
      const place = (node: HTMLElement) => {
        let x = 0, y = 0;
        for (let at: HTMLElement | null = node; at && at !== tree; at = at.offsetParent as HTMLElement | null) {
          x += at.offsetLeft;
          y += at.offsetTop;
        }
        return { x, y };
      };
      const nodes = (kind: string) => Array.from(tree.querySelectorAll<HTMLElement>(`[data-node="${kind}"]`), (node) => {
        const ring = node.querySelector<HTMLElement>(".ring")!;
        const words = node.lastElementChild as HTMLElement;
        const at = place(ring);
        return { x: at.x + ring.offsetWidth / 2, top: at.y, bottom: place(words).y + words.offsetHeight, live: node.hasAttribute("data-live") };
      });
      const gap = (kind: string) => {
        const edge = tree.querySelector<HTMLElement>(`[data-edge="${kind}"]`);
        return edge && { ...place(edge), height: edge.offsetHeight };
      };
      const [from] = nodes("lead"), to = nodes("help"), judges = nodes("review");
      const lines: Wire[] = [];
      const next: Wires = { w: tree.offsetWidth, h: tree.offsetHeight, lines };
      if (across) {
        // 顔の左右の端と、顔の中心の高さ。人（顔と字）の右端から、相手の顔の左へ。
        const sides = (kind: string) => Array.from(tree.querySelectorAll<HTMLElement>(`[data-node="${kind}"]`), (node) => {
          const ring = node.querySelector<HTMLElement>(".ring")!;
          const at = place(ring);
          return { left: at.x, y: at.y + ring.offsetHeight / 2, right: place(node).x + node.offsetWidth, live: node.hasAttribute("data-live") };
        });
        const [lead] = sides("lead"), help = sides("help"), review = sides("review");
        const tags: NonNullable<Wires["tags"]> = [];
        const nearest = help[0];
        if (lead && nearest) {
          const sx = lead.right + 8, tx = nearest.left - 8, fork = tx - 22;
          for (const [index, node] of help.entries()) {
            lines.push({ key: `down${index}`, up: false, flow: node.live,
              d: wirePathAcross(sx, lead.y, tx, node.y, fork),
              tip: `M${tx - 5} ${node.y - 4.5}L${tx} ${node.y}L${tx - 5} ${node.y + 4.5}` });
          }
          tags.push({ key: "down", x: Math.round((sx + fork) / 2), y: Math.round(lead.y), label: "委託" });
        }
        const above = help.length ? help : lead ? [lead] : [];
        const judged = above.some((node) => node.live) ? above.filter((node) => node.live) : above;
        for (const [j, judge] of review.entries()) {
          const sx = judge.left - 8, fork = sx - 14;
          for (const [index, node] of judged.entries()) {
            const tx = node.right + 10;
            lines.push({ key: `up${j}-${index}`, up: true, flow: judge.live,
              d: wirePathAcross(sx, judge.y, tx, node.y, fork),
              tip: `M${tx + 11} ${node.y}H${tx}M${tx + 5} ${node.y - 4.5}L${tx} ${node.y}L${tx + 5} ${node.y + 4.5}` });
          }
          // 名札は線の上に重ねず、矢じりへ向かう最後の横線の外側（曲がって下りる時は下、それ以外は上）に添える。
          const first = judged[0];
          if (j === 0 && first) {
            const straight = Math.abs(first.y - judge.y) < 1;
            tags.push({ key: "up", x: Math.round(((straight ? sx : fork) + first.right + 10) / 2), y: Math.round(first.y), label: "レビュー",
              under: first.y - judge.y >= 1 });
          }
        }
        next.tags = tags;
        const key = JSON.stringify(next);
        if (key === drawn.current) return;
        drawn.current = key;
        setWires(next);
        return;
      }
      const down = gap("down");
      if (from && down) {
        next.down = Math.round(from.x - down.x);
        for (const [index, node] of to.entries()) {
          const tx = node.x, ty = node.top - 6;
          lines.push({ key: `down${index}`, up: false, flow: node.live,
            d: wirePath(from.x, from.bottom + 5, tx, ty, down.y + 46),
            tip: `M${tx - 4.5} ${ty - 5}L${tx} ${ty}L${tx + 4.5} ${ty - 5}` });
        }
      }
      const up = gap("up");
      // レビューする人から、その上の段（任された人。居なければ主担当）へ。いま動いている人が居れば、その人の作業を見る線にする。
      const above = to.length ? to : from ? [from] : [];
      const judged = above.some((node) => node.live) ? above.filter((node) => node.live) : above;
      if (up && judges[0]) next.up = Math.round(judges[0].x - up.x);
      if (up) for (const [j, judge] of judges.entries()) for (const [index, node] of judged.entries()) {
        const tx = node.x, ty = node.bottom + 6;
        lines.push({ key: `up${j}-${index}`, up: true, flow: judge.live,
          d: wirePath(judge.x, judge.top - 5, tx, ty, up.y + 18),
          // 点線が矢じりの手前で切れて見えないよう、先だけ短い実線を重ねる。
          tip: `M${tx} ${ty + 11}V${ty}M${tx - 4.5} ${ty + 5}L${tx} ${ty}L${tx + 4.5} ${ty + 5}` });
      }
      const key = JSON.stringify(next);
      if (key === drawn.current) return;
      drawn.current = key;
      setWires(next);
    };
    measure();
    // 字の折り返しや幅が変わったら引き直す（フォントが遅れて入った時も、段の高さが変わるのでここに来る）。
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(tree);
    tree.querySelectorAll("[data-node]").forEach((node) => watch?.observe(node));
    return () => watch?.disconnect();
  });

  const label = (x?: number): CSSProperties | undefined => x == null ? undefined : { left: x };
  const lines = <svg className="wires" aria-hidden="true" width={wires.w} height={wires.h}>
    {wires.lines.map((line) => <g key={line.key} className={line.up ? "wire up" : "wire"}>
      {/* 実線は pathLength を 1 にそろえて、入ってくる時に根元から先へ引く（点線は間隔が変わるので付けない）。 */}
      <path d={line.d} pathLength={line.up ? undefined : 1} /><path d={line.tip} />
      {line.flow && <path className="dot" d={line.d} pathLength={100} />}
    </g>)}
  </svg>;
  // 横向き：段はいつも3つ（主担当・任された人・レビューする人）。空でも置いて、行どうしで列をそろえる。
  if (across) return <div ref={root} className="tree across">
    {lines}
    <div className="tier" data-tier="lead">{lead && faces("lead", [lead])}</div>
    <div className="tier" data-tier="help">{faces("help", [...helpers.values()])}</div>
    <div className="tier" data-tier="review">{lead && faces("review", reviewers)}</div>
    {(wires.tags ?? []).map((tag) => <span key={tag.key} className="tag" data-under={tag.under ? "" : undefined} style={{ left: tag.x, top: tag.y }}>{tag.label}</span>)}
  </div>;
  return <div ref={root} className={flat ? "tree flat" : "tree"}>
    {lines}
    {lead && tier("lead", [lead])}
    {lead && helpers.size > 0 && <div className="edge" data-edge="down"><span style={label(wires.down)}>委託</span></div>}
    {helpers.size > 0 && tier("help", [...helpers.values()])}
    {lead && reviewers.length > 0 && <div className="edge up" data-edge="up"><span style={label(wires.up)}>レビュー</span></div>}
    {lead && reviewers.length > 0 && tier("review", reviewers)}
  </div>;
}

export function NowTab(props: Props) {
  const { requests, columns, work, queue, sheet, close, openItem, openSheet } = props;
  const [step, setStep] = useState(0);
  const intro = useIntro();
  const [focus, setFocus] = useState<WorkFocus>();
  const [fix, setFix] = useState<{ key: string; text: string; sheet: boolean }>();
  const [out, setOut] = useState<{ request: NowRequest; sheet: boolean }>();
  const [answered, setAnswered] = useState(false);
  const [menu, setMenu] = useState<number>();
  const [confirmDelete, setConfirmDelete] = useState<number>();
  const [position, setPosition] = useState<number>();
  // 並べ替えた時と、行の操作を開け閉めした時に、行を前の場所から滑らせる。
  const queueList = useRef<HTMLOListElement>(null);
  useFlip(queueList, `${props.queue.map((row) => row.id).join()}|${menu}|${position}`);
  const [moved, setMoved] = useState<number>();
  const [drag, setDrag] = useState<number>();
  const [wide, setWide] = useState(() => typeof window !== "undefined" && (window.matchMedia?.("(min-width: 1100px)").matches ?? false));
  const nowHour = new Date().getHours();
  const [toast, setToast] = useState("");
  const [busy, setBusy] = useState(false);
  const toastTimer = useRef<number | undefined>(undefined);
  const replyTimer = useRef<number | undefined>(undefined);
  const submitting = useRef(false);
  useEffect(() => {
    const media = window.matchMedia?.("(min-width: 1100px)");
    const sync = () => { setWide(media?.matches ?? false); setDrag(undefined); };
    media?.addEventListener?.("change", sync);
    return () => media?.removeEventListener?.("change", sync);
  }, []);
  useEffect(() => () => {
    window.clearTimeout(toastTimer.current);
    window.clearTimeout(replyTimer.current);
  }, []);
  const announce = (message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2200);
  };

  const inStepper = sheet === "waiting";
  const editingIndex = fix?.sheet === inStepper ? requests.findIndex((request) => request.key === fix.key) : -1;
  const index = editingIndex >= 0 ? editingIndex : inStepper ? Math.min(step, Math.max(0, requests.length - 1)) : 0;
  const current = requests[index];
  const shown = out?.sheet === inStepper ? out.request : current;
  const displayed = props.onDisplayed;
  useEffect(() => {
    if (current && (!sheet || inStepper)) displayed(current);
  }, [current?.key, sheet, displayed]);
  useEffect(() => {
    if (inStepper && !shown) close();
  }, [inStepper, shown, close]);

  const reply = (request: NowRequest, kind: "done" | "redo", comment = "") => {
    if (submitting.current) return;
    try {
      props.onReply(request, kind, comment);
    } catch (error) {
      announce(error instanceof Error ? error.message : "回答を保存できませんでした");
      return;
    }
    submitting.current = true;
    setFix(undefined);
    const finish = () => {
      submitting.current = false;
      setOut(undefined);
      setAnswered(true);
      announce(kind === "done" ? `${request.person}に OK を返しました` :
        `${request.person}に「直してほしい」を返しました`);
    };
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) finish();
    else {
      setOut({ request, sheet: inStepper });
      replyTimer.current = window.setTimeout(finish, 320);
    }
  };

  const locked = props.disabled || out != null;
  const answer = (request: NowRequest, full: boolean) => <button className={full ? "btn ok" : "btn main"} type="button" disabled={locked}
    onClick={() => request.structured ? openItem(request.itemId, full, "talk", "answer") : reply(request, "done")}>
    {request.structured ? "質問に答える" : "試した・OK"}
  </button>;
  const askFix = (request: NowRequest, full: boolean) => <button className="btn" type="button" disabled={locked}
    aria-expanded={fix?.key === request.key && fix.sheet === full}
    onClick={() => setFix(fix?.key === request.key && fix.sheet === full ? undefined : { key: request.key, text: "", sheet: full })}>直してほしい</button>;
  const fixLine = (request: NowRequest, full: boolean) => fix?.key === request.key && fix.sheet === full &&
    <form className="fix" onSubmit={(event) => {
      event.preventDefault();
      if (fix.text.trim()) reply(request, "redo", fix.text.trim());
    }}>
      <input aria-label="直してほしいところ" placeholder="どこを直す？" autoFocus value={fix.text}
        onChange={(event) => setFix({ ...fix, text: event.target.value })} />
      <button className="btn" disabled={locked || !fix.text.trim()}>送る</button>
    </form>;

  const run = async (update: () => Promise<string>, movedId?: number) => {
    if (busy || props.queueBusy) return;
    setBusy(true);
    try {
      announce(await update());
      setMenu(undefined);
      setPosition(undefined);
      setMoved(movedId);
    } catch (error) {
      announce(error instanceof Error ? error.message : "保存できませんでした");
    } finally {
      setBusy(false);
    }
  };
  const rankBusy = props.disabled || busy || props.queueBusy;
  const openWork = (target?: WorkFocus) => { setFocus(target); openSheet("working"); };
  const first = !inStepper ? shown : requests[0];
  const [heading, ...rest] = (shown?.body ?? "").trim().split(/\r?\n/).filter((line) => line.trim());

  return <div className="bp">
    <div className="view now-grid" data-in={intro} inert={Boolean(sheet)}>
      <div className="stack14 rail">
        <div className="stack14 mine">
        {first ? <section className="you" aria-label="あなたの番">
          <div className="you-head"><Num tag="b" value={Math.max(1, requests.length)} /><div><strong>あなたの番</strong><span>いちばん古いのは{props.oldest}</span></div></div>
          <div key={first.key} className={out && !out.sheet ? "ask out" : answered ? "ask next" : "ask"}>
            <button className="who" type="button" onClick={() => openItem(first.itemId)}>
              <Face name={first.person} src={props.portrait(first.person)} /><div><b>{first.title}</b><span>{first.person}・{first.ago}</span></div>
            </button>
            <p>{previewLines(first.body)}</p>
            <Attachments request={first} />
            <div className="acts">
              {answer(first, false)}{askFix(first, false)}
              {requests.length > 1 ?
                <button className="btn" type="button" onClick={() => { setStep(0); setFix(undefined); openSheet("waiting"); }}>続けて片付ける</button> :
                <button className="btn" type="button" onClick={() => openItem(first.itemId)}>大きく開く</button>}
            </div>
            {fixLine(first, false)}
          </div>
        </section> : <div className="calm"><b>0</b><div><strong>あなたの番はありません</strong><span>AI たちの動きを見守るだけで大丈夫</span></div></div>}
        {props.undo.map((op) => <p key={op.id} className="undo">「{op.title}」に OK を返しました
          <button type="button" onClick={() => props.onUndo(op.id)}>取り消す</button></p>)}
        </div>
        <div className="mini">
          <button type="button" onClick={() => openWork()}>作業中<Num tag="b" value={work.length} /><small>止まってる？{work.filter((row) => row.stalled).length}</small></button>
          <button type="button" onClick={props.openReports}>新しい報告<Num tag="b" value={props.unread} /></button>
        </div>
      </div>

      <div className="stack10" id="rel">
        <div className="sec">だれが何を<small>{columns.length}</small></div>
        {columns.length ? <div className="cols">
          {wide && <div className="cap" aria-hidden="true"><span>案件</span><span>主担当</span><span>任された人</span><span>レビューする人</span></div>}
          {columns.map((column) =>
          <div className="col" key={column.id} data-wait={column.waiting ? "" : undefined}
            data-stall={!column.waiting && column.stalled ? "" : undefined}>
            <button type="button" onClick={() => openItem(column.id)}><span>{column.title}</span>
              {column.waiting ? <em>確認待ち</em> : column.stalled && <em className="st">止まってる？</em>}
            </button>
            <div className="meta"><Progress value={column.progress} />
              <span>{!column.waiting && column.stalled ? `${column.ago.replace(/前$/, "")} 動きなし` : `最後の動き ${column.ago}`}</span></div>
            <CaseTree across={wide} column={column} portrait={props.portrait} onPerson={(name) => openWork({ name, itemId: column.id })} />
          </div>)}</div> : <p className="empty">いま動いている案件はありません</p>}
      </div>

      {/* 広い画面では「だれが何を」を横いっぱいに取り、その下に「次にやる」と「今日」を並べる。 */}
      <div className="stack10 next">
        <div className="sec">次にやる<Num tag="small" value={queue.length} /></div>
        {props.proposal && <div className="prop">
          <p>AI からの並べ替えの提案<small>「{props.proposal.title}」を{props.proposal.rank}番へ。{props.proposal.reason}</small></p>
          <div className="acts">
            <button className="btn ink" type="button" disabled={rankBusy} onClick={() => void run(() => props.onProposal(props.proposal!.id, true))}>そうする</button>
            <button className="btn" type="button" disabled={rankBusy} onClick={() => void run(() => props.onProposal(props.proposal!.id, false))}>今のままで</button>
          </div>
        </div>}
        <ol className="queue" ref={queueList}>{queue.map((row, at) => <li key={row.id} data-flip={row.id} className={moved === row.id ? "moved" : undefined}
          draggable={wide && !rankBusy && !row.locked}
          onDragStart={(event) => {
            if (!wide || rankBusy || row.locked) { event.preventDefault(); return; }
            event.dataTransfer.setData("text/plain", String(row.id));
            setDrag(row.id);
          }}
          onDragEnd={() => setDrag(undefined)}
          onDragOver={(event) => { if (wide && drag != null && drag !== row.id) event.preventDefault(); }}
          onDrop={(event) => {
            if (!wide || rankBusy || drag == null || drag === row.id) return;
            event.preventDefault();
            void run(() => props.onRank(drag, "drop", row.id), drag);
            setDrag(undefined);
          }}>
          <button className="row" type="button" onClick={() => openItem(row.id)}>
            <span className="rk">{row.rank}</span><Face name={row.person} src={props.portrait(row.person)} size="s" />
            <div><b>{row.title}</b><span>{row.person}{row.detail && `・${row.detail}`}</span>
              {(row.waiting || !row.locked || row.waitingReason) && (() => {
                const meter = row.waiting ? waitingGuiltMeter(row.waitingSince, new Date()) : null;
                return <em className={row.waiting ? "w" : undefined}
                  data-waiting-guilt-level={meter && meter.level > 0 ? meter.level : undefined}
                  title={meter && meter.level > 0 ? meter.label : undefined}>
                  {row.waitingReason ?? row.status}
                  {meter && meter.level > 0 && <>
                    <span aria-hidden="true"> {meter.showSadFace ? `🥺 ${meter.displayDays}日` : `${meter.displayDays}日`}</span>
                    <span className="sr-only">{meter.displayDays}日経過</span>
                  </>}
                </em>;
              })()}
              {row.locked && <em className="pin">あなたが先に</em>}</div>
          </button>
          <button className="more" type="button" aria-expanded={menu === row.id} aria-label={`「${row.title}」の順番`}
            onClick={() => { setMenu(menu === row.id ? undefined : row.id); setPosition(undefined); setConfirmDelete(undefined); }}>⋯</button>
          {menu === row.id && <div className="qacts">
            {row.locked ?
              <button className="btn" type="button" disabled={rankBusy} onClick={() => void run(() => props.onRank(row.id, "unlock"))}>「先に」を外す</button> :
              <>
                {at > 0 && <button className="btn" type="button" disabled={rankBusy} onClick={() => void run(() => props.onRank(row.id, "top"), row.id)}>いちばん先にやって</button>}
                {at < queue.length - 1 && <button className="btn" type="button" disabled={rankBusy} aria-label={`「${row.title}」を飛ばして末尾へ回す`} onClick={() => void run(() => props.onRank(row.id, "end"), row.id)}>飛ばす（末尾へ回す）</button>}
                {queue.length > 2 && <button className="btn" type="button" disabled={rankBusy} aria-expanded={position === row.id}
                  onClick={() => setPosition(position === row.id ? undefined : row.id)}>位置を選ぶ…</button>}
                <button className="btn" type="button" disabled={rankBusy || !row.removable}
                  onClick={() => props.onRemove(row.id)}>キューから外す</button>
              </>}
            <button className="btn" type="button" disabled={rankBusy} onClick={() => props.onExclude(row.id, true)}>保留</button>
            {props.onDelete && (confirmDelete === row.id ?
              <button className="btn" type="button" disabled={rankBusy} aria-label={`「${row.title}」の削除を確定する`}
                onClick={() => void run(() => props.onDelete!(row.id))}>本当に削除する（案件とサブタスクが消えます）</button> :
              <button className="btn" type="button" disabled={rankBusy} aria-label={`「${row.title}」を削除する`}
                onClick={() => setConfirmDelete(row.id)}>削除する</button>)}
            {position === row.id && <label>移動先
              <select defaultValue="" disabled={rankBusy} onChange={(event) => void run(() => props.onRank(row.id, "position", Number(event.target.value)), row.id)}>
                <option value="" disabled>順位を選ぶ</option>
                {queue.filter((target) => target.id !== row.id).map((target) => <option key={target.id} value={target.id}>{target.rank}番 {target.title}</option>)}
              </select>
            </label>}
          </div>}
        </li>)}
          {props.held.length > 0 && <li><details><summary><span>保留</span><span>{props.held.length}件</span></summary>
            {props.held.map((row) => <div className="hrow" key={row.id}><button type="button" onClick={() => openItem(row.id)}>{row.title}</button>
              <button className="btn" type="button" disabled={rankBusy} onClick={() => props.onExclude(row.id, false)}>キューに戻す</button></div>)}
          </details></li>}
          <li data-flip="pool"><details><summary><span>手が空いたら</span><span>{props.pool.length}件</span></summary>
            {props.pool.length > 0 && <p>{props.pool.map((row, at) => <Fragment key={row.key}>{at > 0 && "、"}
              <button type="button" onClick={() => openItem(row.itemId)}>{row.title}</button></Fragment>)}</p>}
            {props.poolError && <p><button type="button" onClick={props.onRetryPool}>読み込めませんでした。もう一度</button></p>}
          </details></li>
        </ol>
      </div>

      <div className="stack12 day"><div className="sec">今日</div>
        <TodayPanel hands={props.hands} hours={props.hours} nowHour={props.timeline?.nowHour ?? nowHour} onOpen={props.openToday} />
        {props.timeline && <BoardTimeline rows={props.timeline.rows} today={props.timeline.today} openItem={openItem} />}
      </div>
    </div>

    {inStepper && shown && <NowSheet label="あなたの番" close={close}
      heading={<><span>あなたの番</span><b>{index + 1}<small> / {Math.max(1, requests.length)}</small></b></>}>
      <div key={shown.key} className={out?.sheet ? "req ask out" : "req"}>
        <div className="who"><Face name={shown.person} src={props.portrait(shown.person)} size="l" /><div><b>{shown.person}</b><span>{shown.title}・{shown.ago}</span></div></div>
        <h3>{heading || shown.title}</h3>{rest.length > 0 && <p>{rest.join("\n")}</p>}<Attachments request={shown} />
      </div>
      <div className="big">
        {answer(shown, true)}{askFix(shown, true)}
        <button className="btn" type="button" onClick={() => {
          setFix(undefined);
          if (index + 1 < requests.length) setStep(index + 1);
          else { close(); announce("残りはあとで"); }
        }}>あとで</button>
      </div>
      {fixLine(shown, true)}
      <p className="links"><button type="button" onClick={() => openItem(shown.itemId, true)}>大きく開く</button>
        <button type="button" onClick={props.openWaitingList}>一覧とまとめてコピー</button></p>
    </NowSheet>}
    {sheet === "working" && <WorkingSheet rows={work} focus={focus}
      portrait={props.portrait} close={close} openItem={(id) => openItem(id, true)} onPoke={props.onPoke} />}
    <div className={toast ? "toast on" : "toast"} role="status">{toast}</div>
  </div>;
}

/* モックの liveSheet：今動いている人を、止まってる順に。顔から開いた時はその人の行を目立たせる。 */
export function WorkingSheet({ rows, focus, portrait, close, openItem, onPoke }: {
  rows: NowWork[];
  focus?: WorkFocus;
  portrait: Props["portrait"];
  close: () => void;
  openItem: (id: number) => void;
  onPoke: Props["onPoke"];
}) {
  const [message, announce] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const sheetRows = [...rows].sort((a, b) => Number(b.stalled) - Number(a.stalled) || a.at - b.at);
  const focused = (row: NowWork) => focus != null && row.name === focus.name && (focus.itemId == null || row.itemId === focus.itemId);
  useEffect(() => {
    list.current?.querySelector("[data-focus]")?.scrollIntoView?.({ block: "nearest" });
  }, []);
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => announce(""), 2200);
    return () => window.clearTimeout(timer);
  }, [message]);
  return <NowSheet label="作業中" close={close}
    heading={<><span>作業中</span><b className="ink">{sheetRows.length}<small> 人・件</small></b></>}>
    {sheetRows.length ? <ul className="live" ref={list}>{sheetRows.map((row) =>
      <li key={`${row.itemId}:${row.name}`} data-stall={row.stalled ? "" : undefined} data-focus={focused(row) ? "" : undefined}>
        <button className="lrow" type="button" onClick={() => openItem(row.itemId)}>
          <span className="ring"><Face name={row.name} src={portrait(row.name)} size="l" /></span>
          <div><b>{row.name}<small>{row.stalled ? "" : row.since}</small></b>
            <span title={row.summary}>{row.summary}</span>
            <span className="lc">{row.title}・{row.stalled ? `最後の動きは ${row.ago}` : `最後の動き ${row.ago}`}</span>
            <Progress value={row.progress} /></div>
        </button>
        {row.stalled && <div className="lacts"><button className="btn" type="button"
          onClick={() => void onPoke(row).then((copied) => announce(copied ? `${row.name}への声かけ文をコピーしました` : "声かけ文をコピーできませんでした"))}>声をかける</button></div>}
      </li>)}</ul> : <p className="empty">いま動いている人はいません</p>}
    <div className={message ? "toast on" : "toast"} role="status">{message}</div>
  </NowSheet>;
}
