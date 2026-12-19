import { useRef, useState, type ReactNode } from "react";
import { usePill } from "./motion";
import { boardClock } from "./BoardProgress";
import { boardTabs, type BoardView } from "./boardNavigation";
import "./bplus.css";

const icons: Record<typeof boardTabs[number][0], ReactNode> = {
  now: <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>,
  today: <><rect x="4" y="5" width="16" height="15" rx="3" /><path d="M4 10h16M9 3v4M15 3v4" /></>,
  "past/cases": <path d="M4 6h16M4 12h16M4 18h10" />,
};

/* モックの .bar（見出し・上のタブ・時計）と、下に固定の .tabs。上と下は同じ3つで、
   幅 1100px を境に bplus.css がどちらか片方だけを出す。 */
export function BoardHeader({ view, now, waiting, onNavigate }: {
  view: BoardView;
  now: Date;
  waiting: number;
  onNavigate: (view: BoardView) => void;
}) {
  const [hidden, setHidden] = useState(false);
  const top = useRef<HTMLElement>(null), bottom = useRef<HTMLElement>(null);
  const active = view.startsWith("past/") ? "past/cases" : view;
  const title = boardTabs.find(([target]) => target === active)?.[1];
  const buttons = boardTabs.map(([target, label]) =>
    <button key={target} type="button" onClick={() => onNavigate(target)}
      aria-current={active === target ? "page" : undefined}>
      <svg viewBox="0 0 24 24" aria-hidden="true">{icons[target]}</svg>{label}
      {target === "now" && waiting > 0 && <i key={waiting} className="badge" aria-label={`返事待ち ${waiting}件`}>{waiting}</i>}
    </button>);
  usePill(top, "[aria-current=page]", `${active}${hidden}${waiting}`);
  usePill(bottom, "[aria-current=page]", `${active}${hidden}`);
  return <div className="bp">
    <header className="bar">
      <h1>{title}</h1>
      <nav ref={top} className="tabs-top" aria-label="画面" hidden={hidden}>{buttons}</nav>
      <time dateTime={now.toISOString()}>{boardClock(now)}</time>
      <button className="hide" type="button" aria-controls="board-tabs" aria-expanded={!hidden}
        onClick={() => setHidden(!hidden)}>{hidden ? "表示" : "隠す"}</button>
    </header>
    <nav ref={bottom} id="board-tabs" className="tabs" aria-label="画面" hidden={hidden}>{buttons}</nav>
  </div>;
}
