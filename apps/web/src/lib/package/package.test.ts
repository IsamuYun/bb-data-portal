import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { planRecord, reasonsToSend, type Existing } from "./plan";
import { tarEntries, tarWriter } from "./tar";
import type { PackageMedia, PackageRecord } from "./types";

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "bb-pkg-"));
afterAll(() => fs.rm(tmp, { recursive: true, force: true }));

describe("tar", () => {
  it("round-trips entries of awkward sizes, in order, and lets a reader skip entries", async () => {
    const file = path.join(tmp, "a.tar.gz");
    const big = randomBytes(3 * 1024 * 1024 + 7);
    const entries: [string, Buffer][] = [["manifest.json", Buffer.from('{"ok":true}')], ["empty", Buffer.alloc(0)], ["exact", Buffer.alloc(512, 1)], ["media/" + "a".repeat(64), big], ["中文.jsonl", Buffer.from("行\n")]];
    const w = tarWriter(file);
    for (const [n, b] of entries) await w.add(n, b);
    await w.close();

    const seen: string[] = [];
    for await (const e of tarEntries(file)) {
      seen.push(e.name);
      const want = entries.find(([n]) => n === e.name)![1];
      expect(e.size).toBe(want.length);
      if (e.name !== "exact") expect((await e.read()).equals(want)).toBe(true); // "exact" is skipped unread
    }
    expect(seen).toEqual(entries.map(([n]) => n));
  });

  it("rejects a truncated package", async () => {
    const file = path.join(tmp, "b.tar.gz");
    const w = tarWriter(file);
    await w.add("x", randomBytes(200_000));
    await w.close();
    const cut = path.join(tmp, "cut.tar.gz");
    await fs.writeFile(cut, (await fs.readFile(file)).subarray(0, 50_000));
    await expect(async () => {
      for await (const e of tarEntries(cut)) await e.read();
    }).rejects.toThrow();
  });
});

const local = { capturedAt: "2026-12-10T00:00:00.000Z", sha: ["a", "b"], manualKeys: ["carriers"], looks: true, langs: ["zh"] };
describe("reasonsToSend", () => {
  it("sends a donor only when the receiver would gain something", () => {
    expect(reasonsToSend(local, undefined)).toEqual(["new"]);
    expect(reasonsToSend(local, { ...local })).toEqual([]);
    // the receiver collected it later and has more: nothing to send
    expect(reasonsToSend(local, { capturedAt: "2026-12-11T00:00:00.000Z", sha: ["a", "b", "c"], manualKeys: ["carriers"], looks: true, langs: ["zh"] })).toEqual([]);
    expect(reasonsToSend(local, { capturedAt: "2026-11-01T00:00:00.000Z", sha: ["a"], manualKeys: [], looks: false, langs: [] })).toEqual(["newer", "files", "manual", "looks", "translation"]);
  });
});

const m = (sha256: string, fieldKey: string, position = 0): PackageMedia => ({ sha256, kind: "photo", mime: "image/jpeg", size: 1, width: null, height: null, originalUrl: null, fieldKey, position, text: null, fileName: "x.jpg" });
const pkg = (over: Partial<PackageRecord> = {}): PackageRecord => ({
  slug: "fairfax",
  externalId: "5795",
  data: { height: "5'11\"" },
  manual: {},
  looks: null,
  delistedAt: null,
  sourceUrl: "u",
  capturedAt: "2026-12-10T00:00:00.000Z",
  listing: null,
  media: [],
  translations: [],
  ...over,
});
const here = (over: Partial<Existing> = {}): Existing => ({ capturedAt: "2026-11-06T00:00:00.000Z", manual: {}, looks: null, media: [], ...over });
const carriers = (kind: "none" | "carrier") => ({ carriers: { kind, items: [], panel: "", updatedAt: "2026-12-01" } }) as PackageRecord["manual"];
const stored = (id: string, sha256: string, fieldKey: string, position = 0) => ({ id, sha256, fieldKey, position, path: `p/${id}` });

describe("planRecord", () => {
  it("creates a record that does not exist, with everything in the package", () => {
    const p = planRecord(pkg({ media: [m("a", "adulthoodPhotos")], looks: 8, manual: carriers("none") }), null);
    expect(p).toMatchObject({ action: "create", looks: true, manualKeys: ["carriers"], translations: true });
    expect(p.addMedia).toHaveLength(1);
  });

  it("a newer collection replaces the data and the media fields it carries, and keeps the other fields", () => {
    const p = planRecord(
      pkg({ media: [m("new1", "adulthoodPhotos", 0), m("same", "adulthoodPhotos", 1)] }),
      here({ media: [stored("1", "old1", "adulthoodPhotos", 0), stored("2", "same", "adulthoodPhotos", 1), stored("3", "report", "gtsReport")] }),
    );
    expect(p.action).toBe("overwrite");
    expect(p.addMedia.map((x) => x.sha256)).toEqual(["new1"]);
    expect(p.dropMedia.map((x) => x.id)).toEqual(["1"]); // the hand-uploaded report (another field) stays
    expect(p.translations).toBe(true);
  });

  it("an older or equal collection never replaces data: it only fills empty media fields", () => {
    const p = planRecord(
      pkg({ capturedAt: "2026-11-01T00:00:00.000Z", media: [m("x", "adulthoodPhotos"), m("r", "medicalReport")] }),
      here({ media: [stored("1", "mine", "adulthoodPhotos")] }),
    );
    expect(p.action).toBe("fill");
    expect(p.addMedia.map((x) => x.sha256)).toEqual(["r"]);
    expect(p.dropMedia).toEqual([]);
    expect(p.translations).toBe(false);
    expect(planRecord(pkg({ capturedAt: "2026-11-01T00:00:00.000Z" }), here()).action).toBe("none");
  });

  it("never overwrites a hand edit or a looks score, even from a newer collection", () => {
    const mine = carriers("none");
    const p = planRecord(pkg({ looks: 9, manual: carriers("carrier") }), here({ looks: 6, manual: mine }));
    expect(p.action).toBe("overwrite");
    expect(p.manualKeys).toEqual([]);
    expect(p.looks).toBe(false);
    const q = planRecord(pkg({ capturedAt: "2026-11-01T00:00:00.000Z", looks: 9, manual: mine }), here());
    expect(q).toMatchObject({ action: "fill", manualKeys: ["carriers"], looks: true });
  });
});
