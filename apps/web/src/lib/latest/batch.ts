import { and, db, eq, platforms, records, sql, syncRuns, type RecordListing, type SyncStats } from "@bb/db";
import { fetchCatalogue, idKey, SYNC_PRIORITY, vialsFromCatalogue, type CatalogueDonor } from "../cryobank/sync";
import { queueCollect } from "../jobs/queue";

/**
 * "最新批次": the donors each bank most recently released, compared with the records.
 *
 *   cryobank  the public catalogue flags them (`isNew`, one `firstReleasedDate` per batch)
 *   fairfax   the public "Meet our New Sperm Donors" page lists them, newest first
 *
 * `queryLatest` only reads (source + records). `updateLatest` then queues a collection for every donor of the batch:
 * a first collection for donors with no record, a re-collection (which overwrites the record) for the others.
 * The collections themselves are done by a paired browser extension, like every other job.
 */
export const LATEST_SOURCES = ["cryobank", "fairfax"] as const;
export type LatestSource = (typeof LATEST_SOURCES)[number];
export const isLatestSource = (s: string): s is LatestSource => (LATEST_SOURCES as readonly string[]).includes(s);
export const LATEST_NAME: Record<LatestSource, string> = { cryobank: "Cryobank", fairfax: "FairFax" };

const FAIRFAX_NEWEST = "https://fairfaxcryobank.com/meet-our-newest-donors";
const DETAIL: Record<LatestSource, (id: string) => string> = {
  cryobank: (id) => `https://www.cryobank.com/donor/${encodeURIComponent(id)}`,
  fairfax: (id) => `https://fairfaxcryobank.com/search/donorprofile.aspx?number=${encodeURIComponent(id)}`,
};
/** A run older than this is treated as crashed, so a new one may start. */
const STALE_MS = 10 * 60_000;

export type BatchDonor = { externalId: string; url: string; catalogue?: CatalogueDonor };
export type LatestBatch = { source: LatestSource; donors: BatchDonor[]; /** Release date of the batch (YYYY-MM-DD) when the source states one. */ releasedAt: string | null };

/** Donor numbers on FairFax's newest-donors page, in page order (newest first), de-duplicated. */
export function parseFairfaxNewest(html: string): string[] {
  const ids: string[] = [];
  for (const m of html.matchAll(/donorprofile\.aspx\?number=([0-9A-Za-z-]+)/gi)) if (!ids.includes(m[1])) ids.push(m[1]);
  return ids;
}

/** The catalogue's new donors; the batch date is the most common first-release date among them. */
export function cryobankLatest(individual: CatalogueDonor[]): LatestBatch {
  const fresh = individual.filter((d) => d.isNew);
  const dates = new Map<string, number>();
  for (const d of fresh) {
    const day = d.firstReleasedDate?.slice(0, 10);
    if (day) dates.set(day, (dates.get(day) ?? 0) + 1);
  }
  const releasedAt = [...dates].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] ?? null;
  return { source: "cryobank", releasedAt, donors: fresh.map((d) => ({ externalId: d.donorNo, url: DETAIL.cryobank(d.donorNo), catalogue: d })) };
}

export async function fetchLatestBatch(source: LatestSource): Promise<LatestBatch> {
  if (source === "cryobank") return cryobankLatest((await fetchCatalogue()).individual);
  const res = await fetch(FAIRFAX_NEWEST, {
    headers: { accept: "text/html", "user-agent": "Mozilla/5.0 (compatible; bb-data-portal sync)" },
    signal: AbortSignal.timeout(60_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`FairFax 新捐献者页面返回 HTTP ${res.status}`);
  const ids = parseFairfaxNewest(await res.text());
  if (!ids.length) throw new Error("FairFax 新捐献者页面里没有找到捐献者编号，页面结构可能已变化");
  return { source: "fairfax", releasedAt: null, donors: ids.map((id) => ({ externalId: id, url: DETAIL.fairfax(id) })) };
}

export type ExistingLatest = { id: string; externalId: string; capturedAt: Date | string | null };
export type LatestPlan = {
  /** Batch donors with no record: collect. */
  fresh: BatchDonor[];
  /** Batch donors that have a record: re-collect to bring it up to date. */
  known: { donor: BatchDonor; record: ExistingLatest }[];
};

/** Split the batch by whether a record exists; IDs are compared without leading zeros. Batch order is kept. */
export function planLatest(batch: LatestBatch, existing: ExistingLatest[]): LatestPlan {
  const byKey = new Map(existing.map((r) => [idKey(r.externalId), r]));
  const plan: LatestPlan = { fresh: [], known: [] };
  for (const donor of batch.donors) {
    const record = byKey.get(idKey(donor.externalId));
    if (record) plan.known.push({ donor, record });
    else plan.fresh.push(donor);
  }
  return plan;
}

export type LatestQuery = {
  source: LatestSource;
  releasedAt: string | null;
  total: number;
  /** Not in the records yet. */
  newIds: string[];
  /** Already in the records, with the date of their last collection (YYYY-MM-DD). */
  known: { externalId: string; capturedAt: string | null }[];
};

async function load(source: LatestSource) {
  const d = db();
  const [p] = await d.select({ id: platforms.id }).from(platforms).where(eq(platforms.slug, source)).limit(1);
  if (!p) throw new Error(`没有 ${source} 数据源`);
  const batch = await fetchLatestBatch(source);
  const existing = await d.select({ id: records.id, externalId: records.externalId, capturedAt: records.capturedAt }).from(records).where(eq(records.platformId, p.id));
  return { d, platformId: p.id, batch, plan: planLatest(batch, existing) };
}

const day = (v: Date | string | null) => (v ? new Date(v).toISOString().slice(0, 10) : null);

/** Read-only: the latest batch and which of its donors the records already hold. */
export async function queryLatest(source: LatestSource): Promise<LatestQuery> {
  const { batch, plan } = await load(source);
  return {
    source,
    releasedAt: batch.releasedAt,
    total: batch.donors.length,
    newIds: plan.fresh.map((x) => x.externalId),
    known: plan.known.map((k) => ({ externalId: k.record.externalId, capturedAt: day(k.record.capturedAt) })),
  };
}

export type LatestUpdate = LatestQuery & { runId: string; newQueued: number; refreshQueued: number; problems: string[] };

/** Queue a collection for every donor of the latest batch; recorded as a sync run (`options.kind = "latest"`). */
export async function updateLatest(source: LatestSource, userId: string | null): Promise<LatestUpdate> {
  const { d, platformId, batch, plan } = await load(source);
  const [busy] = await d
    .select({ id: syncRuns.id })
    .from(syncRuns)
    .where(and(eq(syncRuns.platformId, platformId), eq(syncRuns.status, "running"), sql`${syncRuns.startedAt} > now() - ${`${STALE_MS / 1000} seconds`}::interval`))
    .limit(1);
  if (busy) throw new Error("该数据源已有一次同步正在进行，请稍后再试");
  const [run] = await d.insert(syncRuns).values({ platformId, options: { kind: "latest" }, createdBy: userId }).returning({ id: syncRuns.id });
  try {
    // The catalogue's stock is current: write it now, the re-collection refreshes the rest of the profile later.
    const syncedAt = new Date().toISOString();
    for (const { donor, record } of plan.known) {
      const c = donor.catalogue;
      if (!c) continue;
      const listing: RecordListing = { status: "listed", syncId: run.id, syncedAt, distributionType: c.distributionType, vialQuantity: c.vialQuantity, isNew: c.isNew, firstReleasedDate: c.firstReleasedDate };
      await d
        .update(records)
        .set({ data: sql`${records.data} || ${JSON.stringify(vialsFromCatalogue(c))}::jsonb`, listing, delistedAt: null })
        .where(eq(records.id, record.id));
    }
    const none = { created: 0, requeued: 0, busy: 0, problems: [] as string[] };
    const seed = { syncId: run.id };
    const created = plan.fresh.length
      ? await queueCollect(platformId, plan.fresh.map((x) => ({ externalId: x.externalId, url: x.url })), { priority: SYNC_PRIORITY, seed: { ...seed, sync: "new" } })
      : none;
    if ("error" in created) throw new Error(created.error);
    const refreshed = plan.known.length
      ? await queueCollect(platformId, plan.known.map((k) => ({ externalId: k.record.externalId, url: k.donor.url })), { priority: SYNC_PRIORITY, seed: { ...seed, sync: "refresh" } })
      : none;
    if ("error" in refreshed) throw new Error(refreshed.error);

    const newQueued = created.created + created.requeued + created.busy;
    const refreshQueued = refreshed.created + refreshed.requeued + refreshed.busy;
    const problems = [...created.problems, ...refreshed.problems];
    const stats: SyncStats = {
      listed: batch.donors.length,
      batch: 0,
      newFound: plan.fresh.length,
      newQueued,
      missingFound: 0,
      missingQueued: 0,
      missingKnown: 0,
      stockUpdated: plan.known.filter((k) => k.donor.catalogue).length,
      newIds: plan.fresh.map((x) => x.externalId),
      missingIds: [],
      refreshQueued,
      refreshIds: plan.known.map((k) => k.record.externalId),
      releasedAt: batch.releasedAt,
    };
    await d.update(syncRuns).set({ status: "done", stats, error: problems.length ? problems.join("\n") : null, finishedAt: new Date() }).where(eq(syncRuns.id, run.id));
    return {
      source,
      releasedAt: batch.releasedAt,
      total: batch.donors.length,
      newIds: stats.newIds,
      known: plan.known.map((k) => ({ externalId: k.record.externalId, capturedAt: day(k.record.capturedAt) })),
      runId: run.id,
      newQueued,
      refreshQueued,
      problems,
    };
  } catch (e) {
    await d.update(syncRuns).set({ status: "failed", error: e instanceof Error ? e.message : String(e), finishedAt: new Date() }).where(eq(syncRuns.id, run.id));
    throw e;
  }
}

/** One line for the UI: "最新批次 63 人（2026-11-19 发布）：尚未采集 3 人（…）；已有记录 60 人。" */
export function describeLatest(q: LatestQuery): string {
  const ids = (xs: string[]) => (xs.length > 12 ? `${xs.slice(0, 12).join("、")} 等` : xs.join("、"));
  const oldest = q.known.map((k) => k.capturedAt).filter(Boolean).sort()[0];
  return (
    `${LATEST_NAME[q.source]} 最新批次 ${q.total} 人${q.releasedAt ? `（${q.releasedAt} 发布）` : ""}：` +
    `尚未采集 ${q.newIds.length} 人${q.newIds.length ? `（${ids(q.newIds)}）` : ""}；` +
    `已有记录 ${q.known.length} 人${oldest ? `（最早的一条采集于 ${oldest}）` : ""}。`
  );
}
