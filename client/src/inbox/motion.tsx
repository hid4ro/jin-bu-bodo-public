import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";

/* 動きを足す小さな部品。どれも「動きを減らす」設定では何も動かさず、最後の姿をそのまま出す。
   見た目の動き（入り方・押した時・線が引かれる所）は bplus.css の「動き」の区切りにある。 */

/** 動かしてよい時だけ false。動きを減らす設定の時と、動きの仕組みが無い所（テストの画面など）では動かさない。 */
export function calm(): boolean {
  if (typeof window === "undefined" || !window.matchMedia || typeof document.getAnimations !== "function") return true;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** 数字を入れる要素（b や small）。初めて出る時は 0 から数え上がり（count）、あとで変わった時は下から小さく入れ替わる。
    入れ子は増やさない：<Num tag="b" value={3} /> は <b>3</b> になる。 */
export function Num({ tag: Tag, value, count = false, children }: { tag: "b" | "small"; value: number; count?: boolean; children?: ReactNode }) {
  const [shown, setShown] = useState(() => count && !calm() ? 0 : value);
  const host = useRef<HTMLElement>(null);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      if (shown === value) return;
      const from = performance.now(), span = 700;
      let frame = requestAnimationFrame(function step(at) {
        const t = Math.min(1, (at - from) / span);
        setShown(Math.round(value * (1 - (1 - t) ** 3)));
        if (t < 1) frame = requestAnimationFrame(step);
      });
      return () => cancelAnimationFrame(frame);
    }
    setShown(value);
    if (!calm()) host.current?.animate?.(
      [{ opacity: 0, translate: "0 6px", filter: "blur(4px)" }, { opacity: 1, translate: "0 0", filter: "blur(0)" }],
      { duration: 300, easing: "cubic-bezier(.2,0,0,1)" });
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Tag ref={host}>{shown}{children}</Tag>;
}

/** 入る動きは、画面（や key が変わった時）の最初の一度だけ。返す値を data-in に置くと、その間だけ bplus.css の入る動きが付く。
    5秒ごとの読み直しで行や顔が作り直されても、入る動きはやり直さない（読み込み直したように見えるため）。 */
export function useIntro(key?: unknown, span = 1500): "" | undefined {
  const [on, setOn] = useState(true);
  const [seen, setSeen] = useState(key);
  if (seen !== key) { setSeen(key); setOn(true); }
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => setOn(false), span);
    return () => window.clearTimeout(timer);
  }, [on, key, span]);
  return on ? "" : undefined;
}

/** 選んだボタンの下を滑る印。箱に --px・--pw・--py・--ph を置き、測れた時だけ data-pill を付ける。 */
export function usePill(box: RefObject<HTMLElement | null>, selector: string, key: unknown) {
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const place = () => {
      const on = root.querySelector<HTMLElement>(selector);
      if (!on || !on.offsetWidth) { root.removeAttribute("data-pill"); return; }
      root.style.setProperty("--px", `${on.offsetLeft}px`);
      root.style.setProperty("--py", `${on.offsetTop}px`);
      root.style.setProperty("--pw", `${on.offsetWidth}px`);
      root.style.setProperty("--ph", `${on.offsetHeight}px`);
      root.setAttribute("data-pill", "");
    };
    place();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    watch?.observe(root);
    return () => watch?.disconnect();
  }, [box, selector, key]);
}

/** 並びが変わった時（key が変わった時）、行を前の場所から今の場所へ滑らせる（data-flip を持つ子が対象）。箱の高さも一緒に動かす。
    場所と高さは描くたびに覚え直す。動きの途中でまた並びが変わったら、いま見えている所から続ける。 */
export function useFlip(box: RefObject<HTMLElement | null>, key: unknown) {
  const tops = useRef(new Map<string, number>());
  const tall = useRef(0);
  const last = useRef(key);
  const live = useRef(new Map<string, Animation>());
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const move = !calm() && last.current !== key && typeof root.animate === "function";
    last.current = key;
    const timing = { duration: 450, easing: "cubic-bezier(.2,0,0,1)" };
    const running = (id: string) => {
      const run = live.current.get(id);
      return run?.playState === "running" ? run : undefined;
    };
    // 箱：動きの途中なら、いま見えている高さから。
    const box0 = running("");
    const shown = box0 ? root.getBoundingClientRect().height : tall.current;
    if (move) box0?.cancel();
    const height = root.offsetHeight;
    if (move && shown && Math.abs(shown - height) > 1) {
      live.current.set("", root.animate([{ height: `${shown}px` }, { height: `${height}px` }], timing));
    }
    tall.current = height;
    // 行：前の場所（動きの途中なら、そこから今ずれている分も足す）から、今の場所へ。
    const before = tops.current, after = new Map<string, number>();
    for (const row of Array.from(root.querySelectorAll<HTMLElement>("[data-flip]"))) {
      const id = row.dataset.flip!;
      const top = row.offsetTop;
      after.set(id, top);
      const was = before.get(id);
      if (!move || was == null) continue;
      const run = running(id);
      const drift = run ? new DOMMatrixReadOnly(getComputedStyle(row).transform).m42 : 0;
      run?.cancel();
      const from = was + drift - top;
      if (Math.abs(from) < 1) continue;
      live.current.set(id, row.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], timing));
    }
    tops.current = after;
  });
  // 字の読み込みや幅の変化で場所がずれた時も、覚えを合わせておく（動きの途中は触らない）。
  useEffect(() => {
    const root = box.current;
    if (!root || calm() || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => {
      if ([...live.current.values()].some((run) => run.playState === "running")) return;
      tall.current = root.offsetHeight;
      for (const row of Array.from(root.querySelectorAll<HTMLElement>("[data-flip]"))) tops.current.set(row.dataset.flip!, row.offsetTop);
    });
    watch.observe(root);
    return () => watch.disconnect();
  }, [box]);
}

/** 閉じる前に、出ていく動きの分だけ待つ。返す leave を「閉じる」の代わりに呼ぶ。 */
export function useLeave(close: () => void, span = 180): [boolean, () => void] {
  const [out, setOut] = useState(false);
  const latest = useRef(close);
  latest.current = close;
  const timer = useRef<number>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const leave = () => {
    if (timer.current != null) return;
    if (calm()) { latest.current(); return; }
    setOut(true);
    timer.current = window.setTimeout(() => latest.current(), span);
  };
  return [out, leave];
}
