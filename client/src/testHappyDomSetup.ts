// happy-dom＋act で App を対話描画するための土台（テスト専用）。
//
// happy-dom には GlobalRegistrator が無く（v21 で廃止）、かつ
// document に oninput が無いため、React 19 は input イベント非対応
// と判断して IE 用のフォールバック経路（attachEvent／
// onpropertychange 依存）に入り、textarea の onChange が発火しない。
// そのため、このモジュールで Window を作ってグローバルへ割り当て、
// document.oninput を生やしておく。
//
// 【実測で判明した注意】このファイルをテストファイルの最初の静的
// import にするだけでは足りない。Bun では静的 import の評価順だけ
// では react-dom の読み込みがこのモジュールより先になり、結局
// onChange が発火しない（probe2fix4 で再現）。react／react-dom／
// App は、このモジュールの静的 import の後で動的 import すること
// （waitingEditing2045fix4.test.tsx がその形。probe3fix4 で発火を
// 確認済み）。
import { Window } from "happy-dom";

export const happyWindow = new Window({ url: "http://localhost/" });

const globalRecord = globalThis as unknown as Record<string, unknown>;

const GLOBAL_KEYS = [
  "window",
  "document",
  "navigator",
  "location",
  "history",
  "localStorage",
  "sessionStorage",
  "HTMLElement",
  "HTMLDivElement",
  "HTMLTextAreaElement",
  "HTMLButtonElement",
  "HTMLInputElement",
  "Element",
  "Node",
  "Text",
  "DocumentFragment",
  "Event",
  "CustomEvent",
  "MouseEvent",
  "KeyboardEvent",
  "FocusEvent",
  "InputEvent",
  "MutationObserver",
  "ResizeObserver",
] as const;

const originalGlobals = new Map<string, unknown>();

for (const key of GLOBAL_KEYS) {
  originalGlobals.set(key, globalRecord[key]);
  globalRecord[key] =
    key === "window"
      ? happyWindow
      : (happyWindow as unknown as Record<string, unknown>)[key];
}
globalRecord["getComputedStyle"] = happyWindow.getComputedStyle.bind(
  happyWindow,
);
globalRecord["requestAnimationFrame"] =
  happyWindow.requestAnimationFrame.bind(happyWindow);
globalRecord["cancelAnimationFrame"] =
  happyWindow.cancelAnimationFrame.bind(happyWindow);
globalRecord["matchMedia"] = happyWindow.matchMedia.bind(happyWindow);
// React 19 の input イベント対応判定（"oninput" in document）を
// 通す。代入だけで in 演算子は真になる。
(globalRecord["document"] as Document).oninput = null;
globalRecord["IS_REACT_ACT_ENVIRONMENT"] = true;

// 他のテストファイルへグローバルを漏らさないための後始末。
export async function teardownHappyDomGlobals(): Promise<void> {
  for (const key of GLOBAL_KEYS) {
    const original = originalGlobals.get(key);
    if (original === undefined) delete globalRecord[key];
    else globalRecord[key] = original;
  }
  for (const key of [
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
    "matchMedia",
    "IS_REACT_ACT_ENVIRONMENT",
  ]) {
    delete globalRecord[key];
  }
  await happyWindow.happyDOM.close();
}
