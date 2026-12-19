// 人のタイルに出す肖像。公開用コピーでは肖像の画像を載せていないので、
// どの人も頭文字の丸（PersonAvatar の既定の表示）になる。
const ADOPTED_PORTRAITS: Readonly<Record<string, string>> = {};
export function personPortrait(name: string): string | undefined {
  return ADOPTED_PORTRAITS[name];
}
