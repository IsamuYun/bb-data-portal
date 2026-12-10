import { describe, expect, it } from "vitest";
import { isDue } from "./schedule";
import { cryobankLatest, describeLatest, parseFairfaxNewest, planLatest, type LatestBatch } from "./batch";

describe("latest batch", () => {
  it("reads donor numbers from FairFax's newest-donors page, in page order, once each", () => {
    const html = `
      <div class="ns-donor-new-num">Donor 8309</div>
      <a href="https://fairfaxcryobank.com/search/donorprofile.aspx?number=8309&s=1">Go to Donor 8309</a>
      <a href="https://fairfaxcryobank.com/search/donorprofile.aspx?number=8147&s=1">Go to Donor 8147</a>
      <a href="https://fairfaxcryobank.com/search/donorprofile.aspx?number=8309&s=1">again</a>`;
    expect(parseFairfaxNewest(html)).toEqual(["8309", "8147"]);
    expect(parseFairfaxNewest("<p>nothing</p>")).toEqual([]);
  });

  it("takes the catalogue's new donors and the date most of them share", () => {
    const b = cryobankLatest([
      { donorNo: "23064", isNew: true, firstReleasedDate: "2026-11-19T00:00:00" },
      { donorNo: "22650", isNew: true, firstReleasedDate: "2026-11-19T00:00:00" },
      { donorNo: "20030", isNew: true, firstReleasedDate: "2026-10-02T00:00:00" },
      { donorNo: "701", isNew: false, firstReleasedDate: "2019-01-01T00:00:00" },
    ]);
    expect(b.releasedAt).toBe("2026-11-19");
    expect(b.donors.map((d) => d.externalId)).toEqual(["23064", "22650", "20030"]);
    expect(b.donors[0].url).toBe("https://www.cryobank.com/donor/23064");
  });

  it("splits the batch into donors to collect and records to refresh, ignoring leading zeros", () => {
    const batch: LatestBatch = { source: "fairfax", releasedAt: null, donors: ["8309", "701", "7972"].map((externalId) => ({ externalId, url: `u/${externalId}` })) };
    const plan = planLatest(batch, [
      { id: "a", externalId: "8309", capturedAt: "2026-11-06T10:00:00Z" },
      { id: "b", externalId: "00701", capturedAt: null },
      { id: "c", externalId: "5795", capturedAt: null },
    ]);
    expect(plan.fresh.map((d) => d.externalId)).toEqual(["7972"]);
    expect(plan.known.map((k) => k.record.externalId)).toEqual(["8309", "00701"]);
  });

  it("words the query result", () => {
    expect(
      describeLatest({ source: "fairfax", releasedAt: null, total: 3, newIds: ["7972"], known: [{ externalId: "8309", capturedAt: "2026-11-06" }, { externalId: "00701", capturedAt: null }] }),
    ).toBe("FairFax 最新批次 3 人：尚未采集 1 人（7972）；已有记录 2 人（最早的一条采集于 2026-11-06）。");
  });

  it("is due when never run or when the last run is older than the interval", () => {
    const now = new Date("2026-12-10T12:00:00Z");
    expect(isDue(null, 168, now)).toBe(true);
    expect(isDue(new Date("2026-12-03T11:59:00Z"), 168, now)).toBe(true);
    expect(isDue(new Date("2026-12-09T12:00:00Z"), 168, now)).toBe(false);
  });
});
