// 対応待ちカードの要約表示の決定（subtask 1055、レビュー指摘1）の
// 回帰テスト。受け入れ条件：
// - 構造化項目のある単独依頼は、案件文面（next_step / status_note）
//   より依頼内容が優先表示される。
// - 構造化項目のない従来依頼は、従来どおり案件文面を使う
//   （next_step 優先、無ければ status_note）。
// - 折りたたみ時の「表示中の本文」は、依頼表示では instruction、
//   従来表示では next_step / status_note と一致する。
import { describe, expect, test } from "bun:test";
import {
  answerScopeSubtaskIds,
  buildConfirmationInstructionText,
  splitGraphemesFallback,
  splitWaitingHeadline,
  waitingCardContent,
  waitingCardShownText,
  waitingDisplayScope,
  waitingRequestHasPayload,
  type WaitingCardItemFields,
  type WaitingCardRequestFields,
} from "./waitingCardContent";

const request = (
  overrides: Partial<WaitingCardRequestFields> = {},
): WaitingCardRequestFields => ({
  instruction: null,
  target_label: null,
  target_version: null,
  prerequisites: null,
  done_criteria: null,
  // 文面の生成元（subtask 1328）：既定は手書き。自動文面のテ
  // ストでは instruction_auto: true を明示する。
  instruction_auto: false,
  answer_mode: null,
  target_subtask_id: null,
  ...overrides,
});

const item = (
  overrides: Partial<WaitingCardItemFields> = {},
): WaitingCardItemFields => ({
  waiting_request: null,
  next_step: null,
  status_note: null,
  ...overrides,
});

type SubtaskFields = NonNullable<WaitingCardItemFields["subtasks"]>[number];

const confirmationSub = (
  overrides: Partial<SubtaskFields> = {},
): SubtaskFields => ({
  id: 1,
  title: "確認する",
  done: false,
  waiting_role: "confirmation",
  sort_order: 1,
  ...overrides,
});

describe("waitingCardContent", () => {
  test("構造化項目のある依頼は案件文面より優先される", () => {
    const req = request({
      instruction: "反映済みの版で区境破線を確認する",
      target_label: "スポット地図",
      target_version: "v60",
      done_criteria: "破線が見えれば済み",
    });
    const content = waitingCardContent(
      item({
        waiting_request: req,
        next_step: "元案件の作業メモ",
        status_note: "元案件の状態メモ",
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.request.instruction).toBe(
        "反映済みの版で区境破線を確認する",
      );
      expect(content.request.target_version).toBe("v60");
    }
  });

  test("項目が1つだけの依頼でも優先表示になる", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({ target_version: "v3.9.22" }),
        next_step: "元案件の作業メモ",
      }),
    );
    expect(content.kind).toBe("request");
  });

  test("構造化項目のない従来依頼は next_step を使う", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request(),
        next_step: "次にやること",
        status_note: "状態メモ",
      }),
    );
    expect(content).toEqual({ kind: "next_step", text: "次にやること" });
  });

  test("従来依頼で next_step が無ければ status_note を使う", () => {
    const content = waitingCardContent(
      item({ waiting_request: request(), status_note: "状態メモ" }),
    );
    expect(content).toEqual({ kind: "status_note", text: "状態メモ" });
  });

  test("依頼も文面も無ければ none", () => {
    expect(waitingCardContent(item()).kind).toBe("none");
    expect(
      waitingCardContent(item({ waiting_request: request() })).kind,
    ).toBe("none");
  });

  test("自動文面（単独確認のタイトル）と一致する instruction では next_step の確認手順が supplement として残る（subtask 1319 の中4、1324 の中2で判定を変更、1328 で生成元フラグへ）", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "畳んだカードにボタンが出るか確認する",
          instruction_auto: true,
        }),
        next_step: "1. 対応待ちタブを開く\n2. カードを展開せずにボタンを探す",
        subtasks: [
          confirmationSub({ title: "畳んだカードにボタンが出るか確認する" }),
        ],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBe(
        "1. 対応待ちタブを開く\n2. カードを展開せずにボタンを探す",
      );
    }
  });

  test("複数確認の自動文面が60字を超えても supplement は付く（subtask 1324、中2：文字数で判定しない）", () => {
    const titleA = "ダウンロードボタンが畳んだカードに出るか確認する";
    const titleB = "作業中バッジの色が変わるか確認する";
    const autoText = `確認が2件あります（「済み」は全件まとめての回答になります）：${titleA}／${titleB}`;
    expect(autoText.length).toBeGreaterThan(60);
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: autoText,
          instruction_auto: true,
        }),
        next_step: "1. 対応待ちタブを開く\n2. 両方のカードを見る",
        subtasks: [
          confirmationSub({ id: 1, title: titleA, sort_order: 1 }),
          confirmationSub({ id: 2, title: titleB, sort_order: 2 }),
        ],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBe(
        "1. 対応待ちタブを開く\n2. 両方のカードを見る",
      );
    }
  });

  test("手順が status_note にだけある場合も supplement として付く（subtask 1324、中2）", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "確認する",
          instruction_auto: true,
        }),
        status_note: "手順は状態メモ側に書いてある",
        subtasks: [confirmationSub({ title: "確認する" })],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBe("手順は状態メモ側に書いてある");
    }
  });

  test("手で書かれた instruction（自動文面と一致しない）では supplement を付けない", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "1. 対応待ちタブを開く\n2. ボタンを確認する",
        }),
        next_step: "元案件の作業メモ",
        subtasks: [confirmationSub({ title: "確認する" })],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });

  test("instruction が長文でも自動文面と一致しなければ supplement を付けない", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "あ".repeat(61),
        }),
        next_step: "元案件の作業メモ",
        subtasks: [confirmationSub({ title: "確認する" })],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });

  test("instruction が空の単独依頼では supplement を付けない（対象版だけの設定。元案件の作業文面を出さない）", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({ target_version: "v3.9.22" }),
        next_step: "元案件の作業メモ",
        subtasks: [confirmationSub({ title: "確認する" })],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });

  test("完了済み・確認以外のサブタスクは自動文面のタイトル列に入らない", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "確認する",
          instruction_auto: true,
        }),
        next_step: "手順メモ",
        subtasks: [
          confirmationSub({ id: 1, title: "確認する", sort_order: 2 }),
          confirmationSub({
            id: 2,
            title: "終わった確認",
            done: true,
            sort_order: 1,
          }),
          confirmationSub({
            id: 3,
            title: "並行作業",
            waiting_role: "parallel",
            sort_order: 3,
          }),
        ],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBe("手順メモ");
    }
  });

  test("next_step が instruction と同じ文の場合は supplement を付けない", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "確認する",
          instruction_auto: true,
        }),
        next_step: "確認する",
        subtasks: [confirmationSub({ title: "確認する" })],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });

  test("waitingRequestHasPayload は全 null の依頼を false とする", () => {
    expect(waitingRequestHasPayload(null)).toBe(false);
    expect(waitingRequestHasPayload(request())).toBe(false);
    expect(
      waitingRequestHasPayload(request({ prerequisites: "APK" })),
    ).toBe(true);
  });
});

describe("waitingCardShownText", () => {
  test("依頼表示では instruction が表示中の本文になる", () => {
    const fields = item({
      waiting_request: request({
        instruction:
          "依頼文はこちらです\n内容を確認して問題なければ済みにしてください https://example.com",
      }),
      next_step: "元案件の次ステップ",
    });
    expect(waitingCardShownText(fields)).toBe(
      "依頼文はこちらです\n内容を確認して問題なければ済みにしてください https://example.com",
    );
  });

  test("自動文面の instruction で supplement が併記される場合、表示中の本文は両方を含む（subtask 1319 の中4、1324 の中2）", () => {
    const fields = item({
      waiting_request: request({
        instruction: "ボタンを確認する",
        instruction_auto: true,
      }),
      next_step: "手順はこちら https://example.com/steps",
      subtasks: [confirmationSub({ title: "ボタンを確認する" })],
    });
    expect(waitingCardShownText(fields)).toBe(
      "ボタンを確認する\n手順はこちら https://example.com/steps",
    );
  });

  test("従来表示では next_step / status_note が表示中の本文になる", () => {
    expect(
      waitingCardShownText(item({ next_step: "次", status_note: "状態" })),
    ).toBe("次");
    expect(waitingCardShownText(item({ status_note: "状態" }))).toBe("状態");
    expect(waitingCardShownText(item())).toBe("");
  });
});

describe("waitingCardSupplement の生成元判定（subtask 1328、指摘4）", () => {
  test("手書き文面が唯一の確認タイトルと偶然一致しても supplement は付かない（文字列一致で誤判定しない）", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "確認する",
          instruction_auto: false,
        }),
        next_step: "元案件の作業メモ",
        subtasks: [confirmationSub({ title: "確認する" })],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });

  test("単独依頼では、別の確認が残っていても案件の next_step は supplement にしない（subtask 1330、中3で仕様変更）", () => {
    // ラウンド3までは単独依頼でも案件の手順を supplement とし
    // て併記していたが、実作業と単独の確認が同居する案件では
    // 案件全体の作業メモ（例：「Museが本番へ反映する」）ま
    // でが本人向けの確認手順に混ざるため、再々々レビューで見
    // 直された。単独依頼の手順は依頼側の明示項目（instruction
    // や prerequisites、done_criteria）から出し、案件の文面は
    // 併記しない。
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "確認A",
          instruction_auto: true,
          answer_mode: "standalone",
          target_subtask_id: 1,
        }),
        next_step: "Museが本番へ反映する",
        subtasks: [
          confirmationSub({ id: 1, title: "確認A", sort_order: 1 }),
          confirmationSub({ id: 2, title: "確認B", sort_order: 2 }),
        ],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });

  test("保存済み自動文面のタイトル順が現在の並びとずれていても、生成元が自動なら supplement は付く", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction:
            "確認が2件あります（「済み」は全件まとめての回答になります）：確認B／確認A",
          instruction_auto: true,
        }),
        next_step: "手順メモ",
        subtasks: [
          confirmationSub({ id: 1, title: "確認A", sort_order: 1 }),
          confirmationSub({ id: 2, title: "確認B", sort_order: 2 }),
        ],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBe("手順メモ");
    }
  });
});

describe("answerScopeSubtaskIds（応答が完了させる対象集合、subtask 1328）", () => {
  test("未完了の確認の ID を昇順で返す（完了済み・別役割は含めない）", () => {
    const ids = answerScopeSubtaskIds(
      item({
        subtasks: [
          confirmationSub({ id: 5, title: "確認B", sort_order: 2 }),
          confirmationSub({ id: 3, title: "確認A", sort_order: 1 }),
          confirmationSub({ id: 7, title: "終わった確認", done: true }),
          confirmationSub({
            id: 9,
            title: "並行作業",
            waiting_role: "parallel",
          }),
        ],
      }),
    );
    expect(ids).toEqual([3, 5]);
  });

  test("役割が全て未設定の旧データでは、タイトル判定の対象が集合になる", () => {
    const ids = answerScopeSubtaskIds(
      item({
        subtasks: [
          confirmationSub({
            id: 2,
            title: "表示を確認する",
            waiting_role: null,
          }),
          confirmationSub({
            id: 4,
            title: "普通の作業",
            waiting_role: null,
          }),
          confirmationSub({
            id: 6,
            title: "対応待ちの解消をお願い",
            waiting_role: null,
          }),
        ],
      }),
    );
    expect(ids).toEqual([2, 6]);
  });

  test("役割つきのサブタスクがあるのに未完了の確認が無い場合は空集合", () => {
    const ids = answerScopeSubtaskIds(
      item({
        subtasks: [
          confirmationSub({
            id: 2,
            title: "終わった確認",
            done: true,
          }),
          confirmationSub({
            id: 4,
            title: "表示を確認する",
            waiting_role: "parallel",
          }),
        ],
      }),
    );
    expect(ids).toEqual([]);
  });
});

describe("補足手順の所属（item 139 subtask 1330、中3）", () => {
  test("単独依頼の手順は依頼側の明示項目から出すため、prerequisites / done_criteria があっても案件文面は supplement にしない", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "確認A",
          instruction_auto: true,
          answer_mode: "standalone",
          target_subtask_id: 1,
          prerequisites: "対象の APK を入れる",
          done_criteria: "表示が変われば済み",
        }),
        next_step: "Museが本番へ反映する",
        status_note: "案件の状態メモ",
        subtasks: [confirmationSub({ id: 1, title: "確認A", sort_order: 1 })],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });

  test("従来方式（legacy）の自動文面では、案件の確認手順が従来どおり supplement になる", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction:
            "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
          instruction_auto: true,
          answer_mode: "legacy",
          target_subtask_id: null,
        }),
        next_step: "1. 両方のカードを見る\n2. 問題なければ済みにする",
        subtasks: [
          confirmationSub({ id: 1, title: "確認A", sort_order: 1 }),
          confirmationSub({ id: 2, title: "確認B", sort_order: 2 }),
        ],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBe(
        "1. 両方のカードを見る\n2. 問題なければ済みにする",
      );
    }
  });

  test("answer_mode が未記録でも、対象を持つ依頼は単独依頼として扱い supplement にしない", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          instruction: "確認A",
          instruction_auto: true,
          answer_mode: null,
          target_subtask_id: 1,
        }),
        next_step: "Museが本番へ反映する",
        subtasks: [confirmationSub({ id: 1, title: "確認A", sort_order: 1 })],
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });
});

describe("表示と照合値の一致（item 139 subtask 1330、高1）", () => {
  test("buildConfirmationInstructionText はサーバーと同じ書式で組み立てる", () => {
    expect(buildConfirmationInstructionText([])).toBeNull();
    expect(buildConfirmationInstructionText(["確認A"])).toBe("確認A");
    expect(buildConfirmationInstructionText(["確認A", "確認B"])).toBe(
      "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
    );
  });

  test("従来方式：表示中の自動文面が導出される対象集合と一致すれば consistent", () => {
    const scope = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction:
            "確認が2件あります（「済み」は全件まとめての回答になります）：確認A／確認B",
          instruction_auto: true,
          answer_mode: "legacy",
        }),
        subtasks: [
          confirmationSub({ id: 1, title: "確認A", sort_order: 1 }),
          confirmationSub({ id: 2, title: "確認B", sort_order: 2 }),
        ],
      }),
      "対応待ち",
    );
    expect(scope?.mode).toBe("legacy");
    expect(scope?.confirmationIds).toEqual([1, 2]);
    expect(scope?.confirmationTitles).toEqual(["確認A", "確認B"]);
    expect(scope?.consistent).toBe(true);
  });

  test("従来方式：文面が古い集合のまま対象集合だけ増えている表示は inconsistent（表示が揃うまで確定を止める）", () => {
    const scope = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction: "確認A",
          instruction_auto: true,
          answer_mode: "legacy",
        }),
        subtasks: [
          confirmationSub({ id: 1, title: "確認A", sort_order: 1 }),
          confirmationSub({ id: 2, title: "確認B", sort_order: 2 }),
        ],
      }),
      "対応待ち",
    );
    expect(scope?.confirmationIds).toEqual([1, 2]);
    expect(scope?.consistent).toBe(false);
  });

  test("単独依頼：自動文面が対象のタイトルと一致すれば consistent、旧対象のタイトルのままでは inconsistent", () => {
    const subs = [
      confirmationSub({ id: 1, title: "確認A", sort_order: 1 }),
      confirmationSub({ id: 2, title: "確認B", sort_order: 2 }),
    ];
    const aligned = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction: "確認B",
          instruction_auto: true,
          answer_mode: "standalone",
          target_subtask_id: 2,
        }),
        subtasks: subs,
      }),
      null,
    );
    expect(aligned?.mode).toBe("standalone");
    expect(aligned?.targetSubtaskId).toBe(2);
    expect(aligned?.targetTitle).toBe("確認B");
    expect(aligned?.consistent).toBe(true);
    const mixed = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction: "確認A",
          instruction_auto: true,
          answer_mode: "standalone",
          target_subtask_id: 2,
        }),
        subtasks: subs,
      }),
      null,
    );
    expect(mixed?.consistent).toBe(false);
  });

  test("手書き文面は組み立て規則の対象外（consistent）で、文面が空の依頼も止めない", () => {
    const handwritten = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction: "確認Aだけ見て",
          instruction_auto: false,
          answer_mode: "standalone",
          target_subtask_id: 2,
        }),
        subtasks: [
          confirmationSub({ id: 1, title: "確認A", sort_order: 1 }),
          confirmationSub({ id: 2, title: "確認B", sort_order: 2 }),
        ],
      }),
      null,
    );
    expect(handwritten?.consistent).toBe(true);
    const empty = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction: null,
          instruction_auto: true,
          answer_mode: "legacy",
        }),
        subtasks: [confirmationSub({ id: 1, title: "確認A", sort_order: 1 })],
      }),
      "対応待ち",
    );
    expect(empty?.consistent).toBe(true);
  });
});

describe("表示と送信の単一導出（item 139 subtask 1332、高1）", () => {
  test("役割が全て未設定の旧データでは、タイトル判定の対象がタイトル列にも入る（「なし」表示で完了する食い違いを作らない）", () => {
    const scope = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction: "動作確認",
          instruction_auto: true,
          answer_mode: "legacy",
        }),
        subtasks: [
          {
            id: 7,
            title: "動作確認",
            done: false,
            waiting_role: null,
            sort_order: 1,
          },
          {
            id: 8,
            title: "実作業",
            done: false,
            waiting_role: null,
            sort_order: 2,
          },
        ],
      }),
      "対応待ち",
    );
    // 送信用のID集合と表示用のタイトル列は、同じ対象行から作る。
    expect(scope?.confirmationIds).toEqual([7]);
    expect(scope?.confirmationTitles).toEqual(["動作確認"]);
    expect(scope?.consistent).toBe(true);
  });

  test("単独依頼で対象が完了済みの場合は、対象タイトルを表示しない（サーバーと同じ完了資格）", () => {
    const scope = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction: "確認する",
          instruction_auto: true,
          answer_mode: "standalone",
          target_subtask_id: 5,
        }),
        subtasks: [
          confirmationSub({ id: 5, title: "確認する", done: true, sort_order: 1 }),
        ],
      }),
      null,
    );
    expect(scope?.targetSubtaskId).toBe(5);
    expect(scope?.targetTitle).toBeNull();
    // 自動文面が残っていても、資格のない対象は表示範囲に入ら
    // ないため、表示は揃っていないものとして確定を止める。
    expect(scope?.consistent).toBe(false);
  });

  test("従来方式のタイトル列は表示順（sort_order）で、ID集合は昇順（導出の分離を固定する回帰）", () => {
    const scope = waitingDisplayScope(
      item({
        waiting_request: request({
          instruction:
            "確認が2件あります（「済み」は全件まとめての回答になります）：確認B／確認A",
          instruction_auto: true,
          answer_mode: "legacy",
        }),
        subtasks: [
          confirmationSub({ id: 3, title: "確認B", sort_order: 1 }),
          confirmationSub({ id: 2, title: "確認A", sort_order: 2 }),
        ],
      }),
      "対応待ち",
    );
    expect(scope?.confirmationIds).toEqual([2, 3]);
    expect(scope?.confirmationTitles).toEqual(["確認B", "確認A"]);
    expect(scope?.consistent).toBe(true);
  });
});

describe("空欄の単独依頼の表示分岐（item 139 subtask 1332、中2）", () => {
  test("対象IDだけを持つ単独依頼は、明示文面が空でも依頼表示を維持し、案件メモを要約本文に出さない", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({
          answer_mode: "standalone",
          target_subtask_id: 9,
        }),
        next_step: "Museが本番へ反映する",
        status_note: "元案件の状態メモ",
      }),
    );
    expect(content.kind).toBe("request");
    if (content.kind === "request") {
      expect(content.supplement).toBeNull();
    }
  });

  test("方式が未記録でも、対象を持つ依頼は単独依頼として依頼表示を維持する", () => {
    const content = waitingCardContent(
      item({
        waiting_request: request({ target_subtask_id: 9 }),
        next_step: "元案件の作業メモ",
      }),
    );
    expect(content.kind).toBe("request");
  });
});

describe("splitWaitingHeadline（段3fix1：グラフェム単位とURL境界）", () => {
  test("第一文が40字以内ならそのまま見出しにし、残りを rest にする", () => {
    const r = splitWaitingHeadline("確認してください。残りの説明です");
    expect(r.headline).toBe("確認してください。");
    expect(r.rest).toBe("残りの説明です");
  });

  test("40字境界の絵文字は分断されない（低11）", () => {
    // 39字の直後に絵文字：40字で切ると絵文字が割れるケース。
    const head = "あ".repeat(39);
    const r = splitWaitingHeadline(`${head}🐱の確認をお願いします`);
    expect(r.headline).toBe(`${head}🐱…`);
    expect(r.rest).toBe("の確認をお願いします");
  });

  test("URL が境界をまたぐ場合は URL 全体が rest へ送られる（中2）", () => {
    const url = "https://example.com/very/long/path";
    const prefix = "資料はこちら ";
    const r = splitWaitingHeadline(`${prefix}${url} を見てください`);
    expect(r.headline).toBe("資料はこちら…");
    expect(r.rest).toBe(`${url} を見てください`);
  });

  test("文頭の URL が境界をまたぐ場合は見出しを空にし全文を rest へ回す（中2）", () => {
    const text = "https://example.com/very/long/path/to/page を開いてください";
    const r = splitWaitingHeadline(text);
    expect(r.headline).toBe("");
    expect(r.rest).toBe(text);
  });

  test("短い URL が見出し内に収まる場合は見出しに残る（中2）", () => {
    const r = splitWaitingHeadline("https://example.com を開く。次に進む");
    expect(r.headline).toBe("https://example.com を開く。");
    expect(r.rest).toBe("次に進む");
  });
});

describe("splitWaitingHeadline（段3fix2：クエリURL・CRLF・フォールバック）", () => {
  test("クエリ付き URL が40字境界をまたぐ場合は URL 全体が rest へ送られる（高2）", () => {
    // URL の範囲判定が ? の手前で切れていた頃は、境界がクエリの
    // 途中（?token=…）に来ると見出しに URL の断片が残っていた。
    const url = "https://example.com/doc?token=abc&v=2";
    const prefix = "あ".repeat(10);
    const r = splitWaitingHeadline(`${prefix}${url} を見てください`);
    expect(r.headline).toBe(`${prefix}…`);
    expect(r.rest).toBe(`${url} を見てください`);
  });

  test("クエリ付き URL が見出し内に収まる場合は見出しに残る（高2）", () => {
    const r = splitWaitingHeadline(
      "https://example.com/d?t=1 を開く。次に進む",
    );
    expect(r.headline).toBe("https://example.com/d?t=1 を開く。");
    expect(r.rest).toBe("次に進む");
  });

  test("CRLF 改行でも第一文は改行の手前で終わる（低(a)）", () => {
    const r = splitWaitingHeadline("一行目の依頼です\r\n二行目の補足です");
    expect(r.headline).toBe("一行目の依頼です");
    expect(r.rest).toBe("二行目の補足です");
  });

  test("単独の CR 改行でも第一文は改行の手前で終わる（低(a)）", () => {
    const r = splitWaitingHeadline("一行目です\r二行目です");
    expect(r.headline).toBe("一行目です");
    expect(r.rest).toBe("二行目です");
  });

  test("フォールバック分割は ZWJ 連結＋肌色修飾の絵文字を分断しない（低(b)）", () => {
    expect(splitGraphemesFallback("👩🏽‍💻")).toEqual(["👩🏽‍💻"]);
    expect(splitGraphemesFallback("👨‍👩‍👧")).toEqual(["👨‍👩‍👧"]);
  });

  test("フォールバック分割は結合文字・国旗・CRLF を1クラスタにまとめる（低(b)）", () => {
    expect(splitGraphemesFallback("が")).toEqual(["が"]);
    expect(splitGraphemesFallback("🇯🇵🇺🇸")).toEqual(["🇯🇵", "🇺🇸"]);
    expect(splitGraphemesFallback("a\r\nb")).toEqual(["a", "\r\n", "b"]);
    expect(splitGraphemesFallback("あいう")).toEqual(["あ", "い", "う"]);
  });

  test("Segmenter が無い環境でも境界上の絵文字は分断されない（低(b)）", () => {
    const intl = Intl as { Segmenter?: unknown };
    const original = intl.Segmenter;
    intl.Segmenter = undefined;
    try {
      const head = "あ".repeat(39);
      const r = splitWaitingHeadline(`${head}👩🏽‍💻の確認をお願いします`);
      expect(r.headline).toBe(`${head}👩🏽‍💻…`);
      expect(r.rest).toBe("の確認をお願いします");
    } finally {
      intl.Segmenter = original;
    }
  });
});

describe("splitGraphemesFallback（段3fix3：低・CRLF直後の結合文字）", () => {
  test("CRLF の直後の結合文字は改行と同じクラスタに入らない", () => {
    // 「第一行\r\n\u0301第二行」の \u0301（結合文字）は次の行の先頭
    // の文字に付くもの。改行と同じクラスタに入れると、見出しに
    // 二行目まで含まれてしまう。
    expect(splitGraphemesFallback("第一行\r\n\u0301第二行")).toEqual([
      "第",
      "一",
      "行",
      "\r\n",
      "\u0301",
      "第",
      "二",
      "行",
    ]);
    expect(splitGraphemesFallback("a\r\n\u0301b")).toEqual([
      "a",
      "\r\n",
      "\u0301",
      "b",
    ]);
  });

  test("改行の直後でない結合文字は従来どおり前の文字に付く", () => {
    expect(splitGraphemesFallback("が")).toEqual(["が"]);
    expect(splitGraphemesFallback("a\u0301b")).toEqual(["a\u0301", "b"]);
  });

  test("Segmenter が無い環境でも CRLF直後の結合文字は見出しに入らない", () => {
    const intl = Intl as { Segmenter?: unknown };
    const original = intl.Segmenter;
    intl.Segmenter = undefined;
    try {
      const r = splitWaitingHeadline("第一行\r\n\u0301第二行");
      expect(r.headline).toBe("第一行");
      expect(r.rest).toBe("\u0301第二行");
    } finally {
      intl.Segmenter = original;
    }
  });
});
