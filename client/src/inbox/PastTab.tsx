import { useRef, type ReactNode } from "react";
import { useIntro, usePill } from "./motion";
import { pastTabs, type BoardView } from "./boardNavigation";

export function PastTab({ view, onNavigate, query, onSearch, children }: {
  view: BoardView;
  onNavigate: (view: BoardView) => void;
  query: string;
  onSearch: (value: string) => void;
  children?: ReactNode;
}) {
  const seg = useRef<HTMLDivElement>(null);
  usePill(seg, "[aria-pressed=true]", view);
  // 種類を切り替えた時は、その中身の入る動きをもう一度。
  const intro = useIntro(view);
  return <div className="bp">
    <div className="view past" data-pseg={view.slice(5)} data-in={intro}>
      <div ref={seg} className="seg" role="group" aria-label="種類">{pastTabs.map(([target, label]) =>
        <button key={target} type="button" aria-pressed={view === target} onClick={() => onNavigate(target)}>{label}</button>)}</div>
      <label className="search">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></svg>
        <input id="q" type="search" placeholder="さがす" aria-label="さがす" value={query} onChange={(event) => onSearch(event.target.value)} />
      </label>
      <div id="segBody">{children}</div>
    </div>
  </div>;
}

export function matchesPastQuery(query: string, ...fields: (string | null | undefined)[]) {
  const needle = query.trim().toLowerCase();
  return !needle || fields.some((field) => field?.toLowerCase().includes(needle));
}
