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
//
// 【fix5 で追加】この土台を使うテストファイルが2つ以上あると、
// 先のファイルの afterAll（teardownHappyDomGlobals）がグローバ
// ルを外した後、モジュールはキャッシュ済みで再評価されず、後の
// ファイルでは document が undefined になる。2つ目以降のファイ
// ルは beforeAll で setupHappyDomGlobals() を呼び直し、新しい
// Window でグローバルを登録し直すこと（react／react-dom は最初
// のファイルの読み込みで初期化済みのものが使い回されるが、
// oninput 判定は初期化時に済んでおり、描画はコンテナの
// ownerDocument 基準で動くため、そのまま使える）。
import { Window } from "happy-dom";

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
let originalsCaptured = false;
let currentWindow: Window | null = null;

function assignGlobals(win: Window) {
  if (!originalsCaptured) {
    originalsCaptured = true;
    for (const key of GLOBAL_KEYS) {
      originalGlobals.set(key, globalRecord[key]);
    }
  }
  for (const key of GLOBAL_KEYS) {
    globalRecord[key] =
      key === "window"
        ? win
        : (win as unknown as Record<string, unknown>)[key];
  }
  globalRecord["getComputedStyle"] = win.getComputedStyle.bind(win);
  globalRecord["requestAnimationFrame"] =
    win.requestAnimationFrame.bind(win);
  globalRecord["cancelAnimationFrame"] =
    win.cancelAnimationFrame.bind(win);
  globalRecord["matchMedia"] = win.matchMedia.bind(win);
  // React 19 の input イベント対応判定（"oninput" in document）を
  // 通す。代入だけで in 演算子は真になる。
  (globalRecord["document"] as Document).oninput = null;
  globalRecord["IS_REACT_ACT_ENVIRONMENT"] = true;
}

// グローバルを新しい Window で登録する。import 時にも1回呼ぶ
// （従来形）が、teardown の後は beforeAll から呼び直すこと。
export function setupHappyDomGlobals(): Window {
  const win = new Window({ url: "http://localhost/" });
  currentWindow = win;
  assignGlobals(win);
  return win;
}

export const happyWindow = setupHappyDomGlobals();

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
  if (currentWindow != null) {
    await currentWindow.happyDOM.close();
    currentWindow = null;
  }
}
