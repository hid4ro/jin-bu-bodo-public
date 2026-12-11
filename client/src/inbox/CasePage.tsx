import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { LinkifiedText } from "./linkify";
import { useIntro, useLeave, usePill } from "./motion";
import "./bplus.css";

const caseTabs = [["act", "動き"], ["talk", "やりとり"], ["files", "ファイル"], ["log", "記録"]] as const;
export type CaseTab = typeof caseTabs[number][0];

/* 本文に出てくる手元の作業フォルダの道筋は畳んで見せる（spec §4）。 */
export function CaseText({ text }: { text: string }) {
  const paths = /(~\/workspace\/[^\s<>"'、。]+)/g;
  return <>{text.split(paths).map((part, index) => index % 2 === 0 ?
    <LinkifiedText key={index} text={part} /> :
    <details key={index} className="path"><summary>作業フォルダ</summary><code>{part}</code></details>)}</>;
}

/* モックの casePage()：戻る・題・一言・（あなたの番）・4つのタブ・中身。
   動きタブの下には、読んだ学び、今の「次」の一行、その他の操作が続く。 */
export function CasePage({ title, subtitle, backLabel, close, waiting, openRequest, next, editNext, initialTab = "act", inert, bare, menu, renderTab, readLessons = [], openLesson }: {
  title: string;
  subtitle?: string;
  backLabel: string;
  close: () => void;
  waiting?: number;
  openRequest?: () => void;
  next?: string;
  editNext?: () => void;
  initialTab?: CaseTab;
  inert?: boolean;
  /** 答えるシートだけを出す時は、ページ自体は描かない。 */
  bare?: boolean;
  menu?: ReactNode;
  renderTab: (tab: CaseTab) => ReactNode;
  readLessons?: { id: number; text: string }[];
  openLesson?: (id: number) => void;
}) {
  const [tab, setTab] = useState(initialTab);
  const back = useRef<HTMLButtonElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  usePill(tabs, "[aria-pressed=true]", tab);
  const [out, leave] = useLeave(close, 200);
  // 段（tab）を切り替えた時は、その中の行の入る動きをもう一度。
  const intro = useIntro(tab);
  useLayoutEffect(() => {
    const previous = document.activeElement;
    back.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, []);

  if (bare) return null;
  return <div className="bp" inert={inert}>
    <div className={out ? "shade out" : "shade"} onClick={leave} />
    <section className="page" data-out={out ? "" : undefined} data-in={intro} data-board-case role="dialog" aria-modal="true" aria-label={title}>
      <button ref={back} className="back" type="button" onClick={leave}>
        <svg width="10" height="16" viewBox="0 0 10 16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M8 2L2 8l6 6" />
        </svg>{backLabel}
      </button>
      <h2>{title}</h2>
      {subtitle && <p className="sub">{subtitle}</p>}
      {Boolean(waiting) && <button className="btn" type="button" onClick={openRequest ?? (() => setTab("talk"))}>
        この案件のあなたの番を開く
      </button>}
      <div ref={tabs} className="ptabs" role="group" aria-label="案件のタブ">{caseTabs.map(([key, label]) =>
        <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}</div>
      <div className="pbody" key={tab}>
        {renderTab(tab)}
        {tab === "act" && <>
          {readLessons.length > 0 && openLesson && <div className="reads">
            <span>始める前に読んだ学び</span>
            {readLessons.map(({ id, text }) => <button key={id} type="button" onClick={() => openLesson(id)}>{text}</button>)}
          </div>}
          {(next || editNext) && <div className="nextline">
            <span>次</span><p>{next || "まだ決まっていません"}</p>
            {editNext && <button className="btn" type="button" onClick={editNext}>次の一手を決める</button>}
          </div>}
          {menu}
        </>}
      </div>
    </section>
  </div>;
}
