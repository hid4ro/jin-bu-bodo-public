// Privileged host handlers for the progress board.
//
// The board's host capabilities are file access inside the space
// directory, next to app.db:
// - Writing the priority snapshot file (priority-snapshot.json). A
//   token-free external watcher script polls that file every ~30
//   seconds and wakes the agent only when a rank/priority changed, so
//   the snapshot must live on the host filesystem, outside the action
//   sandbox. Action code builds the JSON contents; this handler owns
//   the actual write (temp file + rename, so a polling reader never
//   sees a half-written file).
// - Two read-only helpers for the recheck auto-publication resolver
//   (subtask 1046): this space's own identity (space.json's name /
//   slug) and the served client's build-id stamp (client/dist/
//   build-id.txt). Action code must not import host modules, so the
//   reads live here and the resolver reaches them through
//   ctx.executePrivileged with ctx.spaceDir.

import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import {
definePrivilegedContracts,
definePrivilegedHandlers,
z,
} from "@hatch/space-sdk";

export const privileged = definePrivilegedContracts({
  writePrioritySnapshot: {
    request: z.object({
      space_dir: z.string().min(1),
      contents: z.string(),
    }),
    response: z.object({ ok: z.literal(true) }),
    capabilities: ["fs.write"],
    timeoutMs: 15_000,
  },
  readRecheckSpaceIdentity: {
    request: z.object({
      space_dir: z.string().min(1),
    }),
    response: z.object({
      name: z.string().nullable(),
      slug: z.string().nullable(),
    }),
    capabilities: ["fs.read"],
    timeoutMs: 15_000,
  },
  readRecheckClientBuildId: {
    request: z.object({
      space_dir: z.string().min(1),
    }),
    response: z.object({ text: z.string().nullable() }),
    capabilities: ["fs.read"],
    timeoutMs: 15_000,
  },
});

export const privilegedHandlers = definePrivilegedHandlers(privileged, {
  async writePrioritySnapshot(args) {
    const target = join(args.space_dir, "priority-snapshot.json");
    // Stale-write guard (2026-11-22 freeze incident): the live file was
    // once replaced by a snapshot generated from a stale working copy —
    // the file's mtime advanced while its contents (updated_at, counts)
    // stayed a day behind the live DB. Two checks keep that from
    // recurring through this writer:
    // 1. The contents must be valid snapshot JSON carrying a parseable
    //    `updated_at`; anything else is rejected instead of written.
    // 2. Monotonicity: if the file already on disk carries a NEWER
    //    `updated_at` than the incoming snapshot, the write is skipped
    //    (reported as success — the fresher file stays authoritative),
    //    so a delayed writer holding an older snapshot can never roll
    //    the published file back.
    let incomingAt = Number.NaN;
    try {
      const parsed: unknown = JSON.parse(args.contents);
      if (
        parsed != null &&
        typeof parsed === "object" &&
        "updated_at" in parsed &&
        typeof (parsed as { updated_at: unknown }).updated_at === "string"
      ) {
        incomingAt = Date.parse((parsed as { updated_at: string }).updated_at);
      }
    } catch {
      incomingAt = Number.NaN;
    }
    if (Number.isNaN(incomingAt)) {
      throw new Error(
        "priority-snapshot: contents are not valid snapshot JSON with an updated_at",
      );
    }
    let existingAt = Number.NaN;
    try {
      const existing: unknown = JSON.parse(await readFile(target, "utf8"));
      if (
        existing != null &&
        typeof existing === "object" &&
        "updated_at" in existing &&
        typeof (existing as { updated_at: unknown }).updated_at === "string"
      ) {
        existingAt = Date.parse((existing as { updated_at: string }).updated_at);
      }
    } catch {
      // No readable existing snapshot: proceed and (re)create it.
      existingAt = Number.NaN;
    }
    if (!Number.isNaN(existingAt) && existingAt > incomingAt) {
      return { ok: true as const };
    }
    const tmp = join(args.space_dir, `priority-snapshot.json.${crypto.randomUUID()}.tmp`);
    try {
      await writeFile(tmp, args.contents, "utf8");
      await rename(tmp, target);
    } catch (error) {
      await rm(tmp, { force: true }).catch(() => undefined);
      throw error;
    }
    return { ok: true as const };
  },

  // This space's own identity for the recheck resolver: space.json's
  // name / slug, read host-side. Any failure (missing file, invalid
  // JSON, non-string fields) degrades to nulls — the resolver then
  // relies on explicitly registered labels only (safe side).
  async readRecheckSpaceIdentity(args) {
    try {
      const parsed: unknown = JSON.parse(
        await readFile(join(args.space_dir, "space.json"), "utf8"),
      );
      if (parsed != null && typeof parsed === "object") {
        const rec = parsed as Record<string, unknown>;
        const pick = (key: string): string | null => {
          const v = rec[key];
          return typeof v === "string" && v.length > 0 ? v : null;
        };
        return { name: pick("name"), slug: pick("slug") };
      }
    } catch {
      // Unreadable space.json: no identity from this route.
    }
    return { name: null, slug: null };
  },

  // The served client's build-id stamp (client/dist/build-id.txt),
  // read host-side for the recheck resolver. A missing or unreadable
  // stamp returns null text — the resolver treats that as
  // unresolvable and holds publication (safe side).
  async readRecheckClientBuildId(args) {
    try {
      const text = await readFile(
        join(args.space_dir, "client", "dist", "build-id.txt"),
        "utf8",
      );
      return { text };
    } catch {
      return { text: null };
    }
  },
});
