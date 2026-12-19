import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
const navigation = readFileSync(new URL("./inbox/boardNavigation.ts", import.meta.url), "utf8");
const now = readFileSync(new URL("./inbox/NowTab.tsx", import.meta.url), "utf8");

test("確認依頼は先頭カードに1件、シートにも1件ずつ出す", () => {
  expect(now).toContain("const current = requests[index]");
  expect(now).toContain('openSheet("waiting")');
  expect(now).toContain('label="あなたの番"');
  expect(now).toContain("setStep(index + 1)");
});

test("シートから確認依頼の一覧・まとめてコピーに進める", () => {
  expect(now).toContain("onClick={props.openWaitingList}>一覧とまとめてコピー");
  expect(app).toContain('openWaitingList={() => openSheet("waiting-list")}');
  expect(app).toContain("<WaitingBulkActions");
  expect(app).toContain("onDisplayed={displayNowRequest}");
  expect(app).toContain("onReply={replyNow}");
});

test("Escape と閉じるは履歴を一段戻す", () => {
  // シートに「戻る」の字は置かない（外を押す・Escape・ブラウザの戻るで閉じる）。
  // キーボードの人のために、フォーカスした時だけ見える「閉じる」を残す。
  expect(now).toContain('event.key === "Escape"');
  expect(now).toContain('<button className="shut" type="button" onClick={close}>閉じる</button>');
  expect(now).not.toContain(">戻る<");
  expect(navigation).toContain("window.history.back()");
  expect(navigation).toContain('addEventListener("popstate"');
});
