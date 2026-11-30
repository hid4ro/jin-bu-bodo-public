// 段5（subtask 1799）のボタン様式・操作シートの回帰テスト。
// 受け入れ条件：
// - 操作シートは開いた時だけ描かれ、ヘッダー・× ボタン・行が出る。
// - シート行は、使える時は補足（何をするか）、使えない時は理由が
//   出て、行そのものは消えない（§8.3）。
// - ⋯ 入口は文字グリフではなく SVG で描かれる（§8.2）。
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ActionSheet,
  ChevronUpIcon,
  GripIcon,
  IconButton,
  MoreIcon,
  SheetRow,
} from "./ActionSheet";

describe("ActionSheet（段5・操作シート）", () => {
  test("閉じている時は何も描かない", () => {
    const html = renderToStaticMarkup(
      <ActionSheet open={false} onClose={() => {}} ariaLabel="操作" header={<span>見出し</span>}>
        <span>行</span>
      </ActionSheet>,
    );
    expect(html).toBe("");
  });

  test("開くとヘッダー・閉じるボタン・行が出る", () => {
    const html = renderToStaticMarkup(
      <ActionSheet
        open
        onClose={() => {}}
        ariaLabel="「案件A」の操作"
        header={<span>案件A</span>}
      >
        <SheetRow
          icon={<ChevronUpIcon size={20} />}
          label="前へ"
          note="順位を1つ前に動かします"
          onClick={() => {}}
        />
      </ActionSheet>,
    );
    expect(html).toContain("案件A");
    expect(html).toContain('aria-label="閉じる"');
    expect(html).toContain("前へ");
    expect(html).toContain("順位を1つ前に動かします");
    expect(html).toContain('role="dialog"');
  });

  test("使えない行は消えず、理由が出て disabled になる", () => {
    const html = renderToStaticMarkup(
      <SheetRow
        icon={<ChevronUpIcon size={20} />}
        label="前へ"
        note="順位を1つ前に動かします"
        disabled
        disabledReason="固定された行は越えられません"
        onClick={() => {}}
      />,
    );
    expect(html).toContain("前へ");
    expect(html).toContain("固定された行は越えられません");
    expect(html).not.toContain("順位を1つ前に動かします");
    expect(html).toContain("disabled");
  });

  test("⋯ 入口とグリップは SVG で描かれ、文字グリフを使わない", () => {
    const html = renderToStaticMarkup(
      <IconButton label="操作を開く" expanded={false} onClick={() => {}}>
        <MoreIcon size={20} />
      </IconButton>,
    );
    expect(html).toContain("<svg");
    expect(html).not.toContain("⋯");
    const grip = renderToStaticMarkup(<GripIcon size={20} />);
    expect(grip).toContain("<svg");
    expect(grip).not.toContain("⠿");
  });
});
