// ワイド骨格を使うタブ（純粋関数。bun test で検証）。
// 2026-11-24、抜本改修 stage 2（subtask 451）：stage 1 のワイド骨格
// （コンテンツ列 max-w-3xl → lg:max-w-6xl、下部タブバーも列に合わせて
// 広げる）を、いまタブに加えて対応待ち（確認）・ガント（タイムライン）・
// 検証タブへ移し替えた。報告・一覧タブは stage 2 の対象外で、従来の
// max-w-3xl のまま。スマホ幅では全タブ従来どおり max-w-3xl。
// 2026-11-27、INBOX化ステージ1（subtask 449）：タブキーを INBOX の
// 4枠へ再編（いま→概要、タイムライン→予定）。確認・一覧・検証は
// 下部バーには出ない内部ビューとして残り、中身は現行のまま。
// 概要・確認・予定・検証がワイド骨格、報告・一覧・成果物は
// max-w-3xl のまま（成果物は一覧と同じ単純なリストのため）。

export function isWideLayoutTab(tab: string): boolean {
  return (
    tab === "概要" ||
    tab === "確認" ||
    tab === "予定" ||
    tab === "検証" ||
    // B+（2026-12-10）：これまでの報告・一覧・成果物も同じ幅にして、
    // タブを移っても見出しの位置が動かないようにする。中身の幅は bplus.css の .past で絞る。
    tab === "報告" ||
    tab === "一覧" ||
    tab === "成果物"
  );
}

// 本体と下部タブバーのコンテナ幅クラス（純粋関数）。ワイド対象タブは
// lg（Tailwind の lg ブレークポイント＝1024px）以上で max-w-6xl、
// それ以外とスマホ幅は max-w-3xl。App.tsx の本体と下部バーの両方で
// 同じ関数を使うことで、幅の食い違いを防ぐ（レビュー第1回（subtask
// 451）指摘5の対応：幅の一致と1024px境界を単体テストで守る）。
export function wideLayoutContainerClass(tab: string): string {
  return isWideLayoutTab(tab) ? "max-w-3xl lg:max-w-6xl" : "max-w-3xl";
}
