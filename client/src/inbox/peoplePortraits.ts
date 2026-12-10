// 「いま動いている人」のタイル肖像（見た目ラウンド第2段・段4）。
//
// 本人が承認した肖像だけを載せる。未承認・作り直し待ちの人の分は
// 載せず、PersonAvatar の頭文字サークル（従来どおり）に落とす。
// 勝手に別絵柄で代用しない（段4の実施条件）。
//
// 採用済み（2026-11-27 本人判定）：
// - はなちゃん・るぅちゃん・せっちゃん（「いい感じじゃん？もともと」）
// - くろにゃん take4（「おけ」。Claudeロゴ型チャーム付き）
// - すーちゃん・うーちゃん・ちーちゃん・ぱーちゃん・じゅーちゃん
//   （ブラウザ担当9人のうち採用5人）
// 採用済み（2026-11-28 本人判定✅）：
// - みゅーちゃん（デザイン基準 myuchan_design_ref の顔タイト切り抜き）
// - ぴーたん（顔基準 piitan_face_ref の顔タイト切り抜き）
// - ふーたん（デザイン確定 fuutan_design_ref_final の顔タイト切り抜き）
// - Codex先生（記事で使う先生版の絵 piitan_codex_self_v2 の顔タイト切り抜き）
// 採用済み（2026-11-30 本人指示、subtask 1977）：
// - あいすたん（旧名 AI Studio。当初は note記事の確定イラスト
//   の顔クロップだったが、subtask 2032 の追加分で本人が採用した
//   新デザイン aisutan_design_v1（ふーたん寄りの黒毛・先生風
//   デザイン）の顔クロップ board_people_aisutan_face.png に
//   差し替え）
// 採用済み（2026-12-04 本人判定✅、subtask 2281）：
// - くろこ先生（ぴーたんchat作 v4、瞳の白いハイライトだけを消した版の
//   顔クロップ board_people/kuroko_face_piitan_v4.png を 256px 化）
// 採用済み（2026-12-09 本人判定✅、subtask 2479）：
// - いーちゃん・あるちゃん・さんちゃん・りゅうちゃん・しーちゃん
//   （ブラウザ担当の残り5人。候補 browser_*_candidate.png を
//   既存採用5人と同じ全画面構図のまま 256px 化）
//   これでブラウザ担当10人全員の肖像がそろった。
// 採用済み（2026-12-09 本人回答、subtask 2483）：
// - サブエージェントの子12人（はなちゃん・るぅちゃん・せっちゃん・
//   ねっちゃん・たそちゃん・よそちゃん・いるちゃん・よどちゃん・
//   あほちゃん・よるちゃん・よはなちゃん・よるぅちゃん）を全員採用。
//   本人指示「みんなもっと顔に寄ってクロップしてね」を受け、全員分を
//   顔寄せクロップ版（原画 board_people/board_people_*_face.png、
//   1600px）から 256px 化して登録した。はなちゃん・るぅちゃん・
//   せっちゃんは従来の肖像からこの顔クロップ版へ差し替え。
// ひろむにはタイル肖像が存在しないため、同じく頭文字サークルになる。
// 採用済み（2026-12-09 本人回答、subtask 2492）：
// - サブエージェントの孫48人（子12人×4バリエーション）を全員採用。
//   顔寄せクロップ版（候補フォルダの ko-*_crop.png、1600px）から
//   256px 化して登録した。よはな・よるの孫は鼻なしの作り直し済み
//   （本人が作り直し後の絵を確認してOK）。
//
// 画像は client/src/assets/people/ に 256px へ縮小して置く
// （元は ~/workspace/your_files/board_people/ の 1600px 版）。
// Bun.build がバンドルへ取り込む（globals.d.ts の *.png 宣言）。
import aho from "../assets/people/aho.png";
import aistudio from "../assets/people/aistudio.png";
import aru from "../assets/people/aru.png";
import chi from "../assets/people/chi.png";
import codex from "../assets/people/codex.png";
import fuutan from "../assets/people/fuutan.png";
import hana from "../assets/people/hana.png";
import ii from "../assets/people/ii.png";
import iru from "../assets/people/iru.png";
import ju from "../assets/people/ju.png";
import koAho1 from "../assets/people/ko-aho-1.png";
import koAho2 from "../assets/people/ko-aho-2.png";
import koAho3 from "../assets/people/ko-aho-3.png";
import koAho4 from "../assets/people/ko-aho-4.png";
import koHana1 from "../assets/people/ko-hana-1.png";
import koHana2 from "../assets/people/ko-hana-2.png";
import koHana3 from "../assets/people/ko-hana-3.png";
import koHana4 from "../assets/people/ko-hana-4.png";
import koIru1 from "../assets/people/ko-iru-1.png";
import koIru2 from "../assets/people/ko-iru-2.png";
import koIru3 from "../assets/people/ko-iru-3.png";
import koIru4 from "../assets/people/ko-iru-4.png";
import koNe1 from "../assets/people/ko-ne-1.png";
import koNe2 from "../assets/people/ko-ne-2.png";
import koNe3 from "../assets/people/ko-ne-3.png";
import koNe4 from "../assets/people/ko-ne-4.png";
import koRuu1 from "../assets/people/ko-ruu-1.png";
import koRuu2 from "../assets/people/ko-ruu-2.png";
import koRuu3 from "../assets/people/ko-ruu-3.png";
import koRuu4 from "../assets/people/ko-ruu-4.png";
import koSe1 from "../assets/people/ko-se-1.png";
import koSe2 from "../assets/people/ko-se-2.png";
import koSe3 from "../assets/people/ko-se-3.png";
import koSe4 from "../assets/people/ko-se-4.png";
import koTaso1 from "../assets/people/ko-taso-1.png";
import koTaso2 from "../assets/people/ko-taso-2.png";
import koTaso3 from "../assets/people/ko-taso-3.png";
import koTaso4 from "../assets/people/ko-taso-4.png";
import koYodo1 from "../assets/people/ko-yodo-1.png";
import koYodo2 from "../assets/people/ko-yodo-2.png";
import koYodo3 from "../assets/people/ko-yodo-3.png";
import koYodo4 from "../assets/people/ko-yodo-4.png";
import koYohana1 from "../assets/people/ko-yohana-1.png";
import koYohana2 from "../assets/people/ko-yohana-2.png";
import koYohana3 from "../assets/people/ko-yohana-3.png";
import koYohana4 from "../assets/people/ko-yohana-4.png";
import koYoru1 from "../assets/people/ko-yoru-1.png";
import koYoru2 from "../assets/people/ko-yoru-2.png";
import koYoru3 from "../assets/people/ko-yoru-3.png";
import koYoru4 from "../assets/people/ko-yoru-4.png";
import koYoruu1 from "../assets/people/ko-yoruu-1.png";
import koYoruu2 from "../assets/people/ko-yoruu-2.png";
import koYoruu3 from "../assets/people/ko-yoruu-3.png";
import koYoruu4 from "../assets/people/ko-yoruu-4.png";
import koYoso1 from "../assets/people/ko-yoso-1.png";
import koYoso2 from "../assets/people/ko-yoso-2.png";
import koYoso3 from "../assets/people/ko-yoso-3.png";
import koYoso4 from "../assets/people/ko-yoso-4.png";
import kuroko from "../assets/people/kuroko.png";
import kuronyan from "../assets/people/kuronyan.png";
import myu from "../assets/people/myu.png";
import ne from "../assets/people/ne.png";
import pa from "../assets/people/pa.png";
import piitan from "../assets/people/piitan.png";
import ruu from "../assets/people/ruu.png";
import ryu from "../assets/people/ryu.png";
import san from "../assets/people/san.png";
import se from "../assets/people/se.png";
import shi from "../assets/people/shi.png";
import su from "../assets/people/su.png";
import taso from "../assets/people/taso.png";
import uu from "../assets/people/uu.png";
import yodo from "../assets/people/yodo.png";
import yohana from "../assets/people/yohana.png";
import yoru from "../assets/people/yoru.png";
import yoruu from "../assets/people/yoruu.png";
import yoso from "../assets/people/yoso.png";

/** 本人承認済みのタイル肖像がある人の名前 → 画像URL。 */
const ADOPTED_PORTRAITS: Readonly<Record<string, string>> = {
  みゅーちゃん: myu,
  ぴーたん: piitan,
  ふーたん: fuutan,
  Codex先生: codex,
  はなちゃん: hana,
  るぅちゃん: ruu,
  せっちゃん: se,
  くろにゃん: kuronyan,
  くろこ先生: kuroko,
  すーちゃん: su,
  うーちゃん: uu,
  ちーちゃん: chi,
  ぱーちゃん: pa,
  じゅーちゃん: ju,
  いーちゃん: ii,
  あるちゃん: aru,
  さんちゃん: san,
  りゅうちゃん: ryu,
  しーちゃん: shi,
  // サブエージェントの子（2026-12-09 採用、subtask 2483）。
  // はなちゃん・るぅちゃん・せっちゃんは上の既存キーが顔クロップ版の
  // 画像を指すよう差し替え済み。残り9人がここで新規登録。
  ねっちゃん: ne,
  たそちゃん: taso,
  よそちゃん: yoso,
  いるちゃん: iru,
  よどちゃん: yodo,
  あほちゃん: aho,
  よるちゃん: yoru,
  よはなちゃん: yohana,
  よるぅちゃん: yoruu,
  // サブエージェントの孫48人（2026-12-09 採用、subtask 2492）。
  // 命名は guide44 の規則（こ＋親の名前の語幹＋○号）どおり。
  こあほ1号: koAho1,
  こあほ2号: koAho2,
  こあほ3号: koAho3,
  こあほ4号: koAho4,
  こはな1号: koHana1,
  こはな2号: koHana2,
  こはな3号: koHana3,
  こはな4号: koHana4,
  こいる1号: koIru1,
  こいる2号: koIru2,
  こいる3号: koIru3,
  こいる4号: koIru4,
  こねっ1号: koNe1,
  こねっ2号: koNe2,
  こねっ3号: koNe3,
  こねっ4号: koNe4,
  こるぅ1号: koRuu1,
  こるぅ2号: koRuu2,
  こるぅ3号: koRuu3,
  こるぅ4号: koRuu4,
  こせっ1号: koSe1,
  こせっ2号: koSe2,
  こせっ3号: koSe3,
  こせっ4号: koSe4,
  こたそ1号: koTaso1,
  こたそ2号: koTaso2,
  こたそ3号: koTaso3,
  こたそ4号: koTaso4,
  こよど1号: koYodo1,
  こよど2号: koYodo2,
  こよど3号: koYodo3,
  こよど4号: koYodo4,
  こよはな1号: koYohana1,
  こよはな2号: koYohana2,
  こよはな3号: koYohana3,
  こよはな4号: koYohana4,
  こよる1号: koYoru1,
  こよる2号: koYoru2,
  こよる3号: koYoru3,
  こよる4号: koYoru4,
  こよるぅ1号: koYoruu1,
  こよるぅ2号: koYoruu2,
  こよるぅ3号: koYoruu3,
  こよるぅ4号: koYoruu4,
  こよそ1号: koYoso1,
  こよそ2号: koYoso2,
  こよそ3号: koYoso3,
  こよそ4号: koYoso4,
  // 表示名の正は「あいすたん」（2026-11-30 本人命名、subtask 2032
  // で名簿統合）。旧名2つは別名キーとして残し、過去のサブタスク・
  // 活動文に旧名が残っていても同じ肖像を引けるようにする
  // （完全一致検索のため、別名もキーとして持つ。subtask 2031）。
  あいすたん: aistudio,
  "AI Studio": aistudio,
  "AI Studioのエージェント": aistudio,
};

/** その人のタイル肖像の画像URL。未承認・肖像なしの人は undefined。 */
export function personPortrait(name: string): string | undefined {
  return ADOPTED_PORTRAITS[name];
}
