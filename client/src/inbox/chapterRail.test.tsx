// 下端バー（タブ集約T4・subtask 1861 → subtask 2000 で画面下端の
// 横並びバーへ作り替え）の回帰テスト。
// 受け入れ条件：
// - 5章と1対1対応し、固定順（いま／進行中／今日／報告／案件と検証）
// - ラベルは全幅で表示する。件数の知らせは要約帯に一本化し、
//   バーにドットは付けない（重複整理 subtask 2011）
// - 現在位置は中立な印（aria-current）で示し、色では示さない
// - タップ先が描画されていない章は先頭へ戻る扱い（null を返す）
// - バーの右端に「隠す」ボタンがある（subtask 1996。本人希望で
//   バー自体からいつでも隠せるようにする）
// - バー非表示の間は下端に再表示タブが出る（subtask 1998→2000。
//   戻す手段が最下部の切替だけでは遠すぎたため）
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  CHAPTER_RAIL_ITEMS,
  ChapterRail,
  ChapterRailShowTab,
  pickActiveChapter,
  readRailEnabled,
  resolveRailJump,
  updateVisibleChapterIds,
} from "./chapterRail";

describe("章レールの項目（タブ集約T4）", () => {
  test("5章と1対1対応し、固定順で並ぶ", () => {
    expect(CHAPTER_RAIL_ITEMS.map((item) => item.id)).toEqual([
      "chapter-now",
      "chapter-progress",
      "chapter-today",
      "chapter-reports",
      "chapter-items",
    ]);
    expect(CHAPTER_RAIL_ITEMS.map((item) => item.label)).toEqual([
      "いま",
      "進行中",
      "今日",
      "報告",
      "案件と検証",
    ]);
  });

  test("項目にドットの指定は無い（件数は要約帯に一本化）", () => {
    for (const item of CHAPTER_RAIL_ITEMS) {
      expect("dot" in item).toBe(false);
    }
  });
});

describe("pickActiveChapter（スクロールスパイの純粋部分）", () => {
  test("見えている章が無ければ null", () => {
    expect(pickActiveChapter([])).toBeNull();
  });

  test("最も上に近い章を現在位置とする", () => {
    expect(
      pickActiveChapter([
        { id: "chapter-progress", top: 120 },
        { id: "chapter-now", top: -40 },
        { id: "chapter-today", top: 400 },
      ]),
    ).toBe("chapter-now");
  });

  test("1件だけならそれが現在位置", () => {
    expect(pickActiveChapter([{ id: "chapter-reports", top: 10 }])).toBe(
      "chapter-reports",
    );
  });
});

describe("updateVisibleChapterIds（スクロールスパイの状態集計）", () => {
  // AI Studioレビュー・高②（subtask 1984→再レビュー→1990）：
  // IntersectionObserver のコールバックに来るのは変化したエントリ
  // だけ。見えている章 id の集合だけをため、座標はコールバックの
  // たびに各章の現在位置を取り直す。座標を集合と一緒に保持すると、
  // 帯の中に居続ける章の top が古いまま残り、大小比較が実位置と
  // 逆転する（下の逆転ケース1・2）。

  // Home.tsx のコールバックと同じ流れを再現するヘルパー：集合を
  // 更新し、見えている章の現在位置（currentTops）から pick する。
  function makeSpy() {
    let ids: ReadonlySet<string> = new Set();
    const currentTops = new Map<string, number>();
    return {
      step(
        entries: { id: string; isIntersecting: boolean }[],
        tops: Record<string, number>,
      ): string | null {
        for (const [id, top] of Object.entries(tops)) {
          currentTops.set(id, top);
        }
        ids = updateVisibleChapterIds(ids, entries);
        const visible = [...ids].flatMap((id) => {
          const top = currentTops.get(id);
          return top === undefined ? [] : [{ id, top }];
        });
        return pickActiveChapter(visible);
      },
    };
  }

  test("変化しなかった章も集合に残る", () => {
    expect(
      updateVisibleChapterIds(new Set(["chapter-now", "chapter-progress"]), [
        { id: "chapter-today", isIntersecting: true },
      ]),
    ).toEqual(new Set(["chapter-now", "chapter-progress", "chapter-today"]));
  });

  test("抜けた章だけが来た回は空にならない（張り付きの回帰）", () => {
    // 「いま」が帯から抜けただけの回。「進行中」は見えたままだが
    // 変化がないため entries には来ない。entries だけ見ると空に
    // なって null になり、現在位置が「いま」に張り付いたままになる。
    expect(
      updateVisibleChapterIds(new Set(["chapter-now", "chapter-progress"]), [
        { id: "chapter-now", isIntersecting: false },
      ]),
    ).toEqual(new Set(["chapter-progress"]));
  });

  test("全て抜けたら空になる", () => {
    expect(
      updateVisibleChapterIds(new Set(["chapter-now"]), [
        { id: "chapter-now", isIntersecting: false },
      ]),
    ).toEqual(new Set());
  });

  test("前回の集合は書き換えない", () => {
    const prev = new Set(["chapter-now"]);
    updateVisibleChapterIds(prev, [
      { id: "chapter-today", isIntersecting: true },
    ]);
    expect(prev).toEqual(new Set(["chapter-now"]));
  });

  test("逆転ケース1（上スクロール）：居座る章の古い top では誤判定になる並び", () => {
    // 背の高い「進行中」が top=-740 で帯に入り直し、そのまま居座る。
    // 上へスクロールし続けて「いま」が top=-240 で入ってきた時点で、
    // 「進行中」の実位置は -100 まで下がっている。古い top（-740）を
    // 使い回すと -740 < -240 で「進行中」に張り付いてしまうが、
    // 現在位置を取り直せば「いま」（-240 < -100）が上になる。
    const spy = makeSpy();
    expect(
      spy.step([{ id: "chapter-progress", isIntersecting: true }], {
        "chapter-progress": -740,
      }),
    ).toBe("chapter-progress");
    expect(
      spy.step([{ id: "chapter-now", isIntersecting: true }], {
        "chapter-now": -240,
        "chapter-progress": -100,
      }),
    ).toBe("chapter-now");
  });

  test("逆転ケース2（下スクロールの速度差）：入り直さない章の top 変化を拾う", () => {
    // 「いま」が top=559 で入った後、スクロールで top=200 へ上がって
    // も交差状態は変わらないため entries は来ない。次に「進行中」が
    // top=480 で入ってくると、古い top（559）との比較では 480 < 559
    // で「進行中」へ早飛びしてしまうが、現在位置（200 < 480）では
    // 「いま」が上。
    const spy = makeSpy();
    expect(
      spy.step([{ id: "chapter-now", isIntersecting: true }], {
        "chapter-now": 559,
      }),
    ).toBe("chapter-now");
    expect(
      spy.step([{ id: "chapter-progress", isIntersecting: true }], {
        "chapter-now": 200,
        "chapter-progress": 480,
      }),
    ).toBe("chapter-now");
  });

  test("スクロールの一連の流れで現在位置が正しく追従する", () => {
    // 下へスクロールしていく流れを、変化したエントリ＋各時点の
    // 現在位置で再現する。帯は画面の20%〜70%。
    const spy = makeSpy();
    // 最初は「いま」「進行中」が見えている（初期観察で両方来る）。
    expect(
      spy.step(
        [
          { id: "chapter-now", isIntersecting: true },
          { id: "chapter-progress", isIntersecting: true },
        ],
        { "chapter-now": 100, "chapter-progress": 400 },
      ),
    ).toBe("chapter-now");
    // 「今日」が入ってくる。「いま」「進行中」は変化なし。
    expect(
      spy.step([{ id: "chapter-today", isIntersecting: true }], {
        "chapter-now": -50,
        "chapter-progress": 250,
        "chapter-today": 560,
      }),
    ).toBe("chapter-now");
    // 「いま」が抜けるだけの回。「進行中」が現在位置になる。
    expect(
      spy.step([{ id: "chapter-now", isIntersecting: false }], {
        "chapter-progress": 100,
        "chapter-today": 410,
      }),
    ).toBe("chapter-progress");
    // 「報告」が入ってくる。「進行中」「今日」は変化なし。
    expect(
      spy.step([{ id: "chapter-reports", isIntersecting: true }], {
        "chapter-progress": -60,
        "chapter-today": 250,
        "chapter-reports": 560,
      }),
    ).toBe("chapter-progress");
    // 「進行中」が抜けるだけの回。「今日」が現在位置になる。
    expect(
      spy.step([{ id: "chapter-progress", isIntersecting: false }], {
        "chapter-today": 90,
        "chapter-reports": 400,
      }),
    ).toBe("chapter-today");
    // 「今日」が抜けるだけの回。「報告」が現在位置になる。
    expect(
      spy.step([{ id: "chapter-today", isIntersecting: false }], {
        "chapter-reports": 240,
      }),
    ).toBe("chapter-reports");
  });
});

describe("resolveRailJump（タップ先の解決）", () => {
  test("描画されている章へはその章の id を返す", () => {
    const existing = new Set(["chapter-now", "chapter-progress"]);
    expect(resolveRailJump("chapter-now", existing)).toBe("chapter-now");
  });

  test("描画されていない章は null（呼び出し側は先頭へ戻る）", () => {
    const existing = new Set(["chapter-progress"]);
    expect(resolveRailJump("chapter-now", existing)).toBeNull();
  });
});

describe("ChapterRail の描画", () => {
  function renderRail(opts: {
    visible?: boolean;
    activeId?: string | null;
  }): string {
    return renderToStaticMarkup(
      <ChapterRail
        visible={opts.visible ?? true}
        activeId={opts.activeId ?? null}
        onJump={() => {}}
        onHide={() => {}}
      />,
    );
  }

  test("5章すべてのラベルが出る", () => {
    const html = renderRail({});
    for (const label of ["いま", "進行中", "今日", "報告", "案件と検証"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain('aria-label="章へ移動"');
  });

  test("visible が false なら何も描画しない", () => {
    expect(renderRail({ visible: false })).toBe("");
  });

  test("ドットは出ない（件数の知らせは要約帯の数字に一本化）", () => {
    const html = renderRail({});
    expect(html).not.toContain("var(--waiting)");
    expect(html).not.toContain("var(--unread-report)");
  });

  test("現在位置の章だけに aria-current が付く", () => {
    const html = renderRail({ activeId: "chapter-today" });
    expect(html).toContain('aria-current="true"');
    // aria-current は1件だけ。
    expect(html.split('aria-current="true"').length - 1).toBe(1);
    expect(html).toContain("「今日」の章へ移動");
  });

  test("現在位置が未確定なら aria-current は付かない", () => {
    expect(renderRail({ activeId: null })).not.toContain("aria-current");
  });

  // subtask 2000（下端バー化）：右側フローティング縦型から画面下端
  // の横並びバーへ作り替えた。ラベルは全幅で表示する。当初は
  // 下部タブバーの上に積むため --tabbar-height 分持ち上げていた
  // が、タブバーの廃止（重複整理 subtask 2011、E案2）で持ち上げ
  // は解除し、画面下端（bottom-0）に直接置く。
  test("全幅でバーを出す（nav に hidden が無い）", () => {
    const html = renderRail({});
    const navClass = html.match(/<nav[^>]*class="([^"]*)"/)?.[1] ?? "";
    expect(navClass.split(" ")).not.toContain("hidden");
    expect(navClass.split(" ")).toContain("fixed");
    expect(navClass.split(" ")).toContain("bottom-0");
    expect(navClass.split(" ")).toContain("inset-x-0");
    // 地は下端に付けたまま、ボタン列だけを12px／safe-area分
    // 持ち上げる（paddingBottom に safe-area-inset-bottom を使う）。
    expect(html).toContain("safe-area-inset-bottom");
    expect(html).not.toContain("var(--tabbar-height)");
    // 縦型時代の右端配置は残っていない。
    expect(navClass.split(" ")).not.toContain("right-2");
    expect(navClass.split(" ")).not.toContain("top-1/2");
  });

  test("ラベルは全幅で表示する（span に hidden が無い）", () => {
    const html = renderRail({});
    for (const label of ["いま", "進行中", "今日", "報告", "案件と検証"]) {
      const spanClass =
        html.match(
          new RegExp(`<span class="([^"]*)">${label}</span>`),
        )?.[1] ?? "";
      expect(spanClass.split(" ")).not.toContain("hidden");
    }
  });

  test("バーは高さ52pxで、章ボタンは44px以上のタップ領域を持つ", () => {
    const html = renderRail({});
    expect(html).toContain("h-[52px]");
    // 幅44px以上の下限は li（flex-1 でボタンが中を満たす）が持つ。
    const itemClass = html.match(/<li[^>]*class="([^"]*)"/)?.[1] ?? "";
    expect(itemClass.split(" ")).toContain("min-w-11");
  });

  // subtask 1996（item 277 の実機確認での本人希望）：隠す操作を
  // ホーム最下部の切替だけでなくバー自体からもできるようにする。
  test("バーの右端に「隠す」ボタンがある", () => {
    const html = renderRail({});
    expect(html).toContain('aria-label="章レールを隠す"');
    expect(html).toContain("隠す");
    // 右端：最後の章ボタン（案件と検証）より後に出る。
    expect(html.indexOf("「案件と検証」の章へ移動")).toBeLessThan(
      html.indexOf('aria-label="章レールを隠す"'),
    );
    // 章ボタンの数（5）＋隠すボタン（1）＝6個。
    expect(html.split("<button").length - 1).toBe(6);
  });

  test("「隠す」のラベルも全幅で表示する", () => {
    const html = renderRail({});
    const spanClass =
      html.match(/<span class="([^"]*)">隠す<\/span>/)?.[1] ?? "";
    expect(spanClass.split(" ")).not.toContain("hidden");
  });

  test("visible が false なら「隠す」ボタンも描画しない", () => {
    expect(renderRail({ visible: false })).not.toContain("章レールを隠す");
  });
});

describe("レールの検証用フラグ", () => {
  test("初期値は表示する（実機で使うかどうかを観察するため）", () => {
    // bun のテスト環境には window が無いため、既定値が返る。
    expect(readRailEnabled()).toBe(true);
  });
});

// subtask 1998→2000：バーを隠した後の戻し方がホーム最下部の切替
// だけでは遠すぎるため、非表示の間は画面下端に細い再表示タブを出す。
describe("ChapterRailShowTab（再表示タブ・subtask 1998→2000）", () => {
  test("visible なら下端に持ち上げた丸タブが出る", () => {
    const html = renderToStaticMarkup(
      <ChapterRailShowTab visible={true} onShow={() => {}} />,
    );
    expect(html).toContain('aria-label="章レールを表示する"');
    expect(html).toContain("章レールを表示");
    const buttonClass = html.match(/<button[^>]*class="([^"]*)"/)?.[1] ?? "";
    // 画面下端・中央に固定するが、本体と同じ持ち上げ量
    // （12px／safe-area分）で浮かせた丸タブにするため、
    // bottom-0 の張り付きではなく style の bottom で持ち上げる。
    expect(buttonClass.split(" ")).toContain("fixed");
    expect(buttonClass.split(" ")).not.toContain("bottom-0");
    expect(buttonClass.split(" ")).toContain("rounded-full");
    expect(buttonClass.split(" ")).not.toContain("rounded-t-xl");
    expect(buttonClass.split(" ")).not.toContain("border-b-0");
    expect(html).toContain("safe-area-inset-bottom");
    expect(html).not.toContain("var(--tabbar-height)");
    expect(buttonClass.split(" ")).toContain("left-1/2");
    expect(buttonClass.split(" ")).toContain("-translate-x-1/2");
    // 右端縦型時代の配置は残っていない。
    expect(buttonClass.split(" ")).not.toContain("right-0");
    expect(buttonClass.split(" ")).not.toContain("top-1/2");
    expect(buttonClass.split(" ")).not.toContain("w-8");
    // バー本体（章ナビ）は出ない。
    expect(html).not.toContain('aria-label="章へ移動"');
  });

  test("visible が false なら何も描画しない", () => {
    expect(
      renderToStaticMarkup(
        <ChapterRailShowTab visible={false} onShow={() => {}} />,
      ),
    ).toBe("");
  });

  test("タップで再表示ハンドラ（onShow）が呼ばれる", () => {
    // DOM の無いテスト環境のため、コンポーネントが返す要素の
    // onClick を直接呼んで配線を確認する。
    let calls = 0;
    const el = ChapterRailShowTab({
      visible: true,
      onShow: () => {
        calls += 1;
      },
    }) as unknown as {
      props: { onClick: () => void; "aria-label": string };
    } | null;
    expect(el).not.toBeNull();
    expect(el!.props["aria-label"]).toBe("章レールを表示する");
    el!.props.onClick();
    expect(calls).toBe(1);
  });

  test("Home への配線：フラグ OFF の間だけタブを出し、onShow は showRail", () => {
    const home = readFileSync(join(import.meta.dir, "Home.tsx"), "utf8");
    expect(home).toContain("ChapterRailShowTab");
    expect(home).toContain("visible={railShowTabVisible}");
    expect(home).toContain("onShow={showRail}");
    // 表示条件は「フラグ OFF かつ重なり表示なし」。レール表示中は
    // タブを出さない。
    expect(home).toContain(
      "const railShowTabVisible = !railEnabled && !overlayOpen;",
    );
    // showRail はフラグを ON にする処理（最下部の切替は重複整理で
    // 廃止し、戻し方はこのタブに一本化した）。
    expect(home).toContain("setRailEnabled(true);");
    expect(home).toContain("writeRailEnabled(true);");
  });
});
