// 「次」の手順リストの描画（W2、item 69 subtask 1885）。
// 統合決定 waiting_clutter_integration_20261129.md の W2 行。
// 寸法はClaude案：番号幅20px・本文14px・行高1.6・
// 項目間10px。背景・理由は項目下の「補足」に畳む（開閉式）。
// Muse の作業手順はここには出さず、MuseWorkSteps（案件側）で出す。
// 【対応待ち詳細・subtask 2028、Claude処方①】waiting
// バリアントは対応待ち詳細専用：本文15px・行高1.6・項目間8px・
// 番号ぶら下げ（番号幅20pxは共通）、色は .vis-waiting-steps
// （ダークで #F2EDE8、ライトで通常の文字色。面が白いライトで
// #F2EDE8 を直置きすると読めなくなるためテーマで分ける）。
import { LinkifiedText } from "./linkify";
import {
  splitNextSteps,
  type NextStepBlock,
} from "../nextStepSteps";

/** 手順リスト1件分の本体（段落を含む）。補足があれば直下に
    「補足」の開閉を付ける。 */
function StepBody({
  block,
  linkify,
  waiting = false,
}: {
  block: NextStepBlock;
  linkify?: boolean;
  waiting?: boolean;
}) {
  return (
    <span
      className={`min-w-0 flex-1 break-words ${waiting ? "vis-waiting-steps text-[15px] leading-[1.6]" : "text-[14px] leading-[1.6]"}`}
    >
      <span className="block whitespace-pre-wrap">
        {linkify ? <LinkifiedText text={block.body} /> : block.body}
      </span>
      {block.supplements.length > 0 && (
        <details className="mt-1">
          <summary
            className="cursor-pointer text-xs font-bold"
            style={{ color: "var(--dim)" }}
          >
            補足
          </summary>
          {block.supplements.map((supplement, index) => (
            <span
              key={index}
              className="mt-0.5 block whitespace-pre-wrap text-xs leading-relaxed"
              style={{ color: "var(--dim)" }}
            >
              {linkify ? (
                <LinkifiedText text={supplement} />
              ) : (
                supplement
              )}
            </span>
          ))}
        </details>
      )}
    </span>
  );
}

/** 「次」の手順リスト。本人向けブロックだけを渡すこと
    （Muse 向けは splitNextSteps で分けて MuseWorkSteps へ）。
    variant="waiting" は対応待ち詳細専用（subtask 2028）。 */
export function NextStepList({
  blocks,
  linkify,
  variant,
}: {
  blocks: NextStepBlock[];
  linkify?: boolean;
  variant?: "waiting";
}) {
  const waiting = variant === "waiting";
  // 番号付き手順が1つでもあれば、全ブロックの本体を番号幅
  // （20px）分だけ右へ揃える。段落だけのときは左端から出す。
  const hasSteps = blocks.some((block) => block.type === "step");
  return (
    <ol
      className={`flex list-none flex-col p-0 ${waiting ? "gap-[8px]" : "gap-[10px]"}`}
    >
      {blocks.map((block, index) => (
        <li key={index} className="flex">
          {hasSteps && block.type === "step" ? (
            <span
              aria-hidden="true"
              className={`w-5 shrink-0 ${waiting ? "vis-waiting-steps text-[15px] leading-[1.6]" : "text-[14px] leading-[1.6]"}`}
              style={waiting ? undefined : { color: "var(--dim)" }}
            >
              {block.number}.
            </span>
          ) : hasSteps ? (
            <span aria-hidden="true" className="w-5 shrink-0" />
          ) : null}
          <StepBody block={block} linkify={linkify} waiting={waiting} />
        </li>
      ))}
    </ol>
  );
}

/** Muse の作業手順（案件側）。「次」から分離した Muse 向け
    ブロックだけを、案件の詳細側に出す。Muse 向けが無ければ
    何も出さない。 */
export function MuseWorkSteps({
  text,
  linkify,
}: {
  text: string;
  linkify?: boolean;
}) {
  const { muse } = splitNextSteps(text);
  if (muse.length === 0) return null;
  return (
    <div className="mt-2 border-t border-dashed border-[var(--border)] pt-2">
      {/* item 69 subtask 1905（D1）：「次」の下の小見出しとして
          14pxへ（セクション見出し16pxより一段小さく）。 */}
      <p className="text-sm font-bold" style={{ color: "var(--dim)" }}>
        Muse の作業手順
      </p>
      <div className="mt-1.5">
        <NextStepList blocks={muse} linkify={linkify} />
      </div>
    </div>
  );
}
