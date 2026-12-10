import { expect, test } from "bun:test";
import { attachmentVersionMismatch, oneLine, previewLines } from "./nowText";

test("本文の版と添付のドット付き・短縮された版を照合する", () => {
  expect(attachmentVersionMismatch(null, "v2.8.14 を確認", "app-v2813.apk")).toBe(true);
  expect(attachmentVersionMismatch(null, "v2.8.14 を確認", "app-v2814.apk")).toBe(false);
  expect(attachmentVersionMismatch("2.8.13", "v2.8.14 を確認", "app-v2.8.13.zip")).toBe(true);
  expect(attachmentVersionMismatch("2.8.14", "確認をお願いします", "app-v2.8.13.apk")).toBe(true);
  expect(attachmentVersionMismatch("2.8.14", "確認をお願いします", "画面.png")).toBe(false);
});

test("要約は改行を畳み、確認依頼のプレビューは先頭2行まで取る", () => {
  expect(oneLine("一行目\n二行目")).toBe("一行目 二行目");
  expect(oneLine("一二三四五", 4)).toBe("一二三…");
  expect(previewLines("一行目\n\n二行目\n三行目")).toBe("一行目 二行目");
});
