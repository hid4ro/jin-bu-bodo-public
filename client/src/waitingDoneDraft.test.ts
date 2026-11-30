// 「済」コメントの下書きストアのテスト（item 139 subtask
// 1818、2026-11-29）。やり直し側の下書きと同じ契約を固定する：
// - 通常環境：localStorage へ保存・読み出し・削除できる
// - revision が一致する下書きだけが消える（新しい編集を消さない）
// - ストレージ例外環境：メモリ保持に切り替わって読み出せる
//   （persisted=false）、破棄した revision は再表示しない
import { describe, expect, test } from "bun:test";
import {
  clearDoneDraft,
  readDoneDraft,
  saveDoneDraft,
} from "./waitingDoneDraft";

class MemoryStorage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
}

class ThrowingStorage {
  get length(): number {
    throw new Error("storage unavailable");
  }
  key(): string | null {
    throw new Error("storage unavailable");
  }
  getItem(): string | null {
    throw new Error("storage unavailable");
  }
  setItem(): void {
    throw new Error("storage unavailable");
  }
  removeItem(): void {
    throw new Error("storage unavailable");
  }
}

function installStorage(storage: unknown) {
  Object.defineProperty(globalThis, "localStorage", {
    value: storage,
    configurable: true,
    writable: true,
  });
}

describe("waitingDoneDraft", () => {
  test("通常環境では保存して読み出せる（案件×依頼で分離される）", () => {
    installStorage(new MemoryStorage());
    expect(
      saveDoneDraft(101, "req-a", { comment: "グローは出ませんでした", revision: "rev-1" }),
    ).toBe(true);
    const read = readDoneDraft(101, "req-a");
    expect(read.persisted).toBe(true);
    expect(read.draft?.comment).toBe("グローは出ませんでした");
    expect(read.draft?.revision).toBe("rev-1");
    // 別の依頼・別の案件では読めない。
    expect(readDoneDraft(101, "req-b").draft).toBeNull();
    expect(readDoneDraft(102, "req-a").draft).toBeNull();
  });

  test("revision が一致する下書きだけが消える", () => {
    installStorage(new MemoryStorage());
    saveDoneDraft(103, "req-a", { comment: "古い文", revision: "rev-old" });
    saveDoneDraft(103, "req-a", { comment: "新しい文", revision: "rev-new" });
    // 古い revision での削除は、新しい下書きを消さない。
    clearDoneDraft(103, "req-a", "rev-old");
    expect(readDoneDraft(103, "req-a").draft?.comment).toBe("新しい文");
    clearDoneDraft(103, "req-a", "rev-new");
    expect(readDoneDraft(103, "req-a").draft).toBeNull();
  });

  test("空コメントは下書きとして読めない", () => {
    installStorage(new MemoryStorage());
    saveDoneDraft(104, "req-a", { comment: "", revision: "rev-empty" });
    expect(readDoneDraft(104, "req-a").draft).toBeNull();
  });

  test("ストレージ例外環境ではメモリ保持で読み出せる", () => {
    installStorage(new ThrowingStorage());
    expect(
      saveDoneDraft(105, "req-a", { comment: "メモリの下書き", revision: "rev-mem" }),
    ).toBe(false);
    const read = readDoneDraft(105, "req-a");
    expect(read.persisted).toBe(false);
    expect(read.draft?.comment).toBe("メモリの下書き");
    // 破棄した revision は、同じページ内でも再表示しない。
    clearDoneDraft(105, "req-a", "rev-mem");
    expect(readDoneDraft(105, "req-a").draft).toBeNull();
  });
});
