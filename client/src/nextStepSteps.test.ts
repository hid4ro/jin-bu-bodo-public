// W2（item 69 subtask 1885）：「次」の手順の行分け・役割分けの
// 単体テスト。分類はヒューリスティックのため、境界の振る舞い
// （迷ったら本人向け、情報は捨てない）をここで固定する。
import { describe, expect, test } from "bun:test";
import {
  classifyNextStepLine,
  extractOkDoneLine,
  firstUserLine,
  hasMuseSteps,
  parseNextSteps,
  splitNextSteps,
  splitWaitingProcedure,
} from "./nextStepSteps";

describe("parseNextSteps（行分け）", () => {
  test("番号付きの手順を番号と本文に分ける", () => {
    const blocks = parseNextSteps(
      "1. 対応待ちタブを開く\n2. カードを展開せずにボタンを探す",
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      type: "step",
      role: "user",
      number: "1",
      body: "対応待ちタブを開く",
    });
    expect(blocks[1]).toMatchObject({
      type: "step",
      role: "user",
      number: "2",
      body: "カードを展開せずにボタンを探す",
    });
  });

  test("全角の句点・読点の番号も手順になる", () => {
    const blocks = parseNextSteps("1．タブを開く\n2、カードを見る");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ number: "1", body: "タブを開く" });
    expect(blocks[1]).toMatchObject({ number: "2", body: "カードを見る" });
  });

  test("番号なしの文は段落になり、連続する行は1つの段落にまとまる", () => {
    const blocks = parseNextSteps("手順はこちら\nhttps://example.com/steps");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      type: "para",
      role: "user",
      body: "手順はこちら\nhttps://example.com/steps",
    });
  });

  test("手順の直後の番号なし行は、その手順の続きになる（捨てない）", () => {
    const blocks = parseNextSteps("1. タブを開く\n2行目も同じ手順の説明");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({
      type: "step",
      body: "タブを開く\n2行目も同じ手順の説明",
    });
  });

  test("空行は段落の区切りで、手順の間では無視される", () => {
    const blocks = parseNextSteps("1. Aを確認する\n\n2. Bを確認する");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({ number: "1" });
    expect(blocks[1]).toMatchObject({ number: "2" });
  });

  test("空のテキストはブロックなし", () => {
    expect(parseNextSteps("")).toEqual([]);
    expect(parseNextSteps("  \n  ")).toEqual([]);
  });
});

describe("parseNextSteps（補足の畳み込み）", () => {
  test("※行は直前の手順の補足になる", () => {
    const blocks = parseNextSteps(
      "1. タブを開く\n※ 旧版のタブは対象外\n2. カードを見る",
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0]!.supplements).toEqual(["※ 旧版のタブは対象外"]);
    expect(blocks[1]!.supplements).toEqual([]);
  });

  test("行全体の括弧と「理由：」ではじまる行は補足になる", () => {
    const blocks = parseNextSteps(
      "1. タブを開く\n（この確認は新タブだけが対象）\n2. カードを見る\n理由：旧版は別案件で扱う",
    );
    expect(blocks[0]!.supplements).toEqual([
      "（この確認は新タブだけが対象）",
    ]);
    expect(blocks[1]!.supplements).toEqual(["理由：旧版は別案件で扱う"]);
  });

  test("「注意：」と「なお、」は補足に畳まない（判断を左右しうるため）", () => {
    const blocks = parseNextSteps(
      "1. タブを開く\n注意：旧版のタブは開かないこと\nなお、確認は1回だけ",
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.supplements).toEqual([]);
    expect(blocks[0]!.body).toContain("注意：旧版のタブは開かないこと");
    expect(blocks[0]!.body).toContain("なお、確認は1回だけ");
  });

  test("先頭の補足行は付ける先が無いので段落として残る", () => {
    const blocks = parseNextSteps("※ 先に読んでほしい注意\n1. タブを開く");
    expect(blocks).toHaveLength(2);
    expect(blocks[0]).toMatchObject({
      type: "para",
      body: "※ 先に読んでほしい注意",
    });
    expect(blocks[0]!.supplements).toEqual([]);
  });
});

describe("classifyNextStepLine（役割分け）", () => {
  test("Muse の作業は Muse 向け", () => {
    expect(classifyNextStepLine("Museが本番へ反映する")).toBe("muse");
    expect(classifyNextStepLine("テストを通す")).toBe("muse");
    expect(classifyNextStepLine("sub 1992 の移植をする")).toBe("muse");
    expect(classifyNextStepLine("Codex先生にレビューを回す")).toBe("muse");
  });

  test("本人動詞があれば、エージェント名や作業語が混ざっても本人向け", () => {
    expect(classifyNextStepLine("Codex先生のレビュー結果を確認する")).toBe(
      "user",
    );
    expect(classifyNextStepLine("Museが修正した版を確認してください")).toBe(
      "user",
    );
    expect(classifyNextStepLine("修正版を本番で確認する")).toBe("user");
  });

  test("ふつうの確認手順は本人向け", () => {
    expect(classifyNextStepLine("対応待ちタブを開く")).toBe("user");
    expect(classifyNextStepLine("カードを展開せずにボタンを探す")).toBe("user");
    expect(classifyNextStepLine("問題なければ済みにする")).toBe("user");
    expect(classifyNextStepLine("手順はこちら")).toBe("user");
  });

  test("迷う行は本人向けに倒す", () => {
    expect(classifyNextStepLine("元案件の作業メモ")).toBe("user");
    expect(classifyNextStepLine("次にやること")).toBe("user");
  });
});

describe("splitNextSteps / hasMuseSteps / firstUserLine", () => {
  const mixed =
    "1. 対応待ちタブを開く\n2. Museが本番へ反映する\n3. カードを見る";

  test("本人向けと Muse 向けに分け、順序は保つ", () => {
    const { user, muse } = splitNextSteps(mixed);
    expect(user).toHaveLength(2);
    expect(user[0]!).toMatchObject({ number: "1" });
    expect(user[1]!).toMatchObject({ number: "3" });
    expect(muse).toHaveLength(1);
    expect(muse[0]!).toMatchObject({ number: "2", role: "muse" });
  });

  test("Muse 向けの補足は Muse 側に付いていく", () => {
    const { muse } = splitNextSteps(
      "1. Museが本番へ反映する\n※ 反映は深夜に行う\n2. カードを見る",
    );
    expect(muse).toHaveLength(1);
    expect(muse[0]!.supplements).toEqual(["※ 反映は深夜に行う"]);
  });

  test("hasMuseSteps は Muse 向けがあるときだけ真", () => {
    expect(hasMuseSteps(mixed)).toBe(true);
    expect(hasMuseSteps("1. タブを開く\n2. カードを見る")).toBe(false);
  });

  test("firstUserLine は先頭の Muse 手順を飛ばす", () => {
    expect(
      firstUserLine("Museが本番へ反映する\n1. タブを開く\n2. カードを見る"),
    ).toBe("タブを開く");
    expect(firstUserLine("Museが本番へ反映する")).toBeNull();
  });
});

describe("extractOkDoneLine（subtask 2028、処方①）", () => {
  test("末尾の「OKなら済」の一文だけを抜く", () => {
    const { user } = splitNextSteps(
      "1. タブを開く\n2. カードを見る\nOKなら「済」を押してください",
    );
    const { blocks, okLine } = extractOkDoneLine(user);
    expect(okLine).toBe("OKなら「済」を押してください");
    expect(blocks).toHaveLength(2);
    expect(blocks[1]!.body).toBe("カードを見る");
  });

  test("手順の続きに繋がった末尾行も抜き、手順の本文は残す", () => {
    const { user } = splitNextSteps(
      "1. タブを開く\n2. カードを見る\nOKなら「済」で教えて",
    );
    const { blocks, okLine } = extractOkDoneLine(user);
    expect(okLine).toBe("OKなら「済」で教えて");
    expect(blocks).toHaveLength(2);
    expect(blocks[1]!.body).toBe("カードを見る");
  });

  test("該当なしのときはそのまま返す", () => {
    const { user } = splitNextSteps("1. タブを開く\n2. カードを見る");
    const { blocks, okLine } = extractOkDoneLine(user);
    expect(okLine).toBeNull();
    expect(blocks).toHaveLength(2);
  });

  test("途中の「OKなら済」は抜かない（末尾だけが対象）", () => {
    const { user } = splitNextSteps(
      "1. OKなら「済」を押してください\n2. カードを見る",
    );
    const { blocks, okLine } = extractOkDoneLine(user);
    expect(okLine).toBeNull();
    expect(blocks).toHaveLength(2);
  });

  test("「OKなら」が無く「済」だけの行は抜かない", () => {
    // 「済みを確認する」は手順1の続きとして本文へ繋がるため、
    // ブロックは1件のまま、OK 行も無い。
    const { user } = splitNextSteps("1. タブを開く\n済みを確認する");
    const { blocks, okLine } = extractOkDoneLine(user);
    expect(okLine).toBeNull();
    expect(blocks).toHaveLength(1);
    expect(blocks[0]!.body).toBe("タブを開く\n済みを確認する");
  });

  test("splitWaitingProcedure は本人向けだけを渡し OK 行を抜く", () => {
    const { blocks, okLine } = splitWaitingProcedure(
      "1. タブを開く\n2. Museが本番へ反映する\n3. カードを見る\nOKなら「済」を押してください",
    );
    expect(okLine).toBe("OKなら「済」を押してください");
    expect(blocks).toHaveLength(2);
    expect(blocks.map((b) => b.type)).toEqual(["step", "step"]);
  });
});
