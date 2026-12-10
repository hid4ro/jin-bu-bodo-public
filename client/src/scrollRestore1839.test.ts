// subtask 1839（2026-11-29）の回帰テスト。位置保持（段7-C-2、
// subtask 1814）が実質効いていなかった件の修正。
//
// 問題：当初実装はタブ別スクロール位置の記録・復元を
// window.scrollY／window.scrollTo で行っていたが、実際の
// スクロール主体はシェル側コンテナ（[data-generated-space-
// root]、position:fixed の overflow:auto）で、window.scrollY
// は常時0のため実機では復元が動いていなかった（subtask 1835
// の調査で判明・申し送り）。
//
// 修正（このテストで固定する）：
// - スクロール主体の解決ヘルパー（spaceScrollContainer／
//   readPageScrollTop／writePageScrollTop）を置き、記録・
//   復元はコンテナの scrollTop を対象にする。コンテナが無い
//   環境では window へフォールバックする。
// - コンテナの scroll イベントは window へバブルしないため、
//   記録リスナーはコンテナ自体へ付ける。
// - キューと一覧は同じ履歴付きの案件ページを使う。
//
// 第3ラウンド（同日）：概要タブへの帰還時、即時書き込みが
// 一度は届いても直後の再取得で高さが一時的に縮み、クラン
// プで scrollTop が 0 に戻される故障を実測で確定。再試行
// ループを「届かなかった時だけ」から常時開始に変え、目標
// に留まり高さが安定するまで書き直し続ける方式（安定カウ
// ンタ＋200フレーム上限）にした。計測用 DBG ログも除去。
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const appSource = readFileSync(join(import.meta.dir, "App.tsx"), "utf8");

function blockOf(source: string, startMarker: string, endMarker: string) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return source.slice(start, end);
}

const helperBlock = blockOf(
  appSource,
  "export function spaceScrollContainer()",
  "export function App()",
);
const retentionBlock = blockOf(
  appSource,
  "タブごとのスクロール位置の保持（段7-C-2",
  "スクロール中フラグ（subtask 1835",
);

describe("スクロール主体の解決ヘルパー（subtask 1839）", () => {
  test("コンテナは [data-generated-space-root] から解決する", () => {
    expect(helperBlock).toContain("[data-generated-space-root]");
    expect(helperBlock).toContain("export function readPageScrollTop()");
    expect(helperBlock).toContain("export function writePageScrollTop(");
  });

  test("読み書きともコンテナの scrollTop を対象にする", () => {
    expect(helperBlock).toContain("el.scrollTop");
    expect(helperBlock).toContain("el.scrollTop = y");
  });

  test("コンテナが無い環境では window へフォールバックする", () => {
    expect(helperBlock).toContain("window.scrollY");
    expect(helperBlock).toContain("window.scrollTo(0, y)");
  });
});

describe("タブ別位置保持の記録・復元（subtask 1839）", () => {
  test("記録はコンテナの scrollTop を読む", () => {
    expect(retentionBlock).toContain("readPageScrollTop()");
    // 旧実装の代入パターン（コメント内の言及は除く）。
    expect(retentionBlock).not.toContain("window.scrollY;");
  });

  test("記録リスナーはコンテナ自体へ付ける（バブルしないため）", () => {
    expect(retentionBlock).toContain(
      'container?.addEventListener("scroll", onScroll, { passive: true })',
    );
    expect(retentionBlock).toContain(
      'container?.removeEventListener("scroll", onScroll)',
    );
  });

  test("復元はコンテナの scrollTop へ書く", () => {
    expect(retentionBlock).toContain("writePageScrollTop(y)");
    expect(retentionBlock).toContain("writePageScrollTop(target)");
    expect(retentionBlock).not.toContain("window.scrollTo(0, y)");
    expect(retentionBlock).not.toContain("window.scrollTo(0, target)");
  });

  test("復元中は記録側が丸めノイズで保存位置を上書きしない", () => {
    // 切り替え直後は中身の高さが伸びきっておらず、復元の
    // 書き込みが最大値に丸められる。その丸めで出た scroll
    // イベントを記録すると保存位置が 0 になるため、復元中
    // （scrollRestoreRef）は目標と違う値を記録しない。
    expect(retentionBlock).toContain("scrollRestoreRef");
    expect(retentionBlock).toContain("restoring.tab === current");
    expect(retentionBlock).toContain(
      "scrollRestoreRef.current = { tab, y: target }",
    );
  });

  test("復元は目標へ届くまで再試行し、利用者の操作でやめる", () => {
    expect(retentionBlock).toContain("requestAnimationFrame(retry)");
    expect(retentionBlock).toContain(
      'container?.addEventListener("wheel", abort, { passive: true })',
    );
    expect(retentionBlock).toContain(
      'container?.addEventListener("touchstart", abort, { passive: true })',
    );
    expect(retentionBlock).toContain(
      'container?.addEventListener("pointerdown", abort, { passive: true })',
    );
  });

  test("再試行ループは即時書き込みの成否によらず常時開始する（第3ラウンド）", () => {
    // 第2ラウンドまでは「即時書き込みが届いたらループを開
    // 始しない」方式だったが、帰還直後に高さが一時的に縮む
    // と届いた書き込みがクランプで 0 に戻され、誰も書き直
    // さずに終わっていた。常時ループに変えたことを固定する。
    expect(retentionBlock).not.toContain("frames < 40");
    expect(retentionBlock).toContain("raf = requestAnimationFrame(retry);");
    // ずれたら毎フレーム書き直し、安定カウンタを戻す。
    expect(retentionBlock).toContain("stableFrames = 0");
    expect(retentionBlock).toContain("stableFrames += 1");
    // 高さ（scrollHeight）の変化でも安定カウンタを戻す。
    expect(retentionBlock).toContain("scrollHeight === lastScrollHeight");
    expect(retentionBlock).toContain("lastScrollHeight = scrollHeight");
  });

  test("終了条件は安定カウンタ併用と 200 フレーム上限（第3ラウンド）", () => {
    expect(retentionBlock).toContain(
      "(frames >= 20 && stableFrames >= 12) || frames >= 200",
    );
  });

  test("復元中はロックを保持し、終了・中止・掃除で解除する（第3ラウンド）", () => {
    expect(retentionBlock).toContain(
      "scrollRestoreRef.current = { tab, y: target }",
    );
    expect(retentionBlock).toContain(
      "if (scrollRestoreRef.current?.tab === tab)",
    );
    expect(retentionBlock).toContain("cancelAnimationFrame(raf)");
  });

  test("計測用 DBG ログは App.tsx に残っていない（第3ラウンド）", () => {
    expect(appSource).not.toContain("[DBG");
  });
});

describe("展開保持の維持（subtask 1839 の対象外）", () => {
  test("キューと一覧は履歴付きの案件ページを開く", () => {
    const nowSource = readFileSync(join(import.meta.dir, "inbox/NowTab.tsx"), "utf8");
    expect(nowSource).toContain("openItem(row.id)");
    expect(appSource).toContain("openItem={openItem}");
    expect(appSource).toContain("onClick={() => openItem(item.id)}");
  });
});
