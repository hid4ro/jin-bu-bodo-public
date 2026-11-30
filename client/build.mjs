// Client bundle for the space.
//
// Bundling is owned by the SDK so every space produces an identical
// production-mode React bundle. See @hatch/space-sdk/build for the
// canonical Bun.build() configuration (entrypoint, outdir, NODE_ENV
// define, asset naming, tailwind plugin).

import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { buildClient } from "@hatch/space-sdk/build";

await buildClient();

// 配信中クライアントの版識別子の刻印（subtask 1167、2026-11-23）：
// 再確認の自動掲載（subtask 1046）で、サーバーが「今配信されて
// いるクライアントの版」を配信物そのものから読めるように、ビ
// ルドのたびに App.tsx の CLIENT_BUILD_ID 定数を、配信資産の
// 2か所へ刻む：
// - client/dist/build-id.txt（同じスペースのサーバーが読む）
// - client/dist/index.html の <meta name="client-build-id">
//   （外部から URL で取得して読む場合の目印）
// 定数が見つからない・刻めない場合は、古い版識別子が残って誤
// った掲載につながらないよう、ビルド自体を失敗させる。
const clientDir = dirname(fileURLToPath(import.meta.url));
const appSource = await readFile(join(clientDir, "src", "App.tsx"), "utf8");
const buildIdMatch = /const CLIENT_BUILD_ID = "([^"]+)"/.exec(appSource);
if (!buildIdMatch) {
  throw new Error(
    "build.mjs: CLIENT_BUILD_ID constant not found in client/src/App.tsx; cannot stamp the client build id",
  );
}
const clientBuildId = buildIdMatch[1];
const distDir = join(clientDir, "dist");
await writeFile(join(distDir, "build-id.txt"), `${clientBuildId}\n`, "utf8");
const indexPath = join(distDir, "index.html");
const indexHtml = await readFile(indexPath, "utf8");
if (!indexHtml.includes('name="client-build-id"')) {
  const meta = `<meta name="client-build-id" content="${clientBuildId}">`;
  if (!indexHtml.includes("<head>")) {
    throw new Error(
      "build.mjs: client/dist/index.html has no <head>; cannot stamp the client build id meta tag",
    );
  }
  await writeFile(indexPath, indexHtml.replace("<head>", `<head>${meta}`), "utf8");
}
