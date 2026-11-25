import { and, db, eq, inArray, jobs, platforms, records, sql, syncRuns, type RecordListing, type SyncOptions, type SyncStats } from "@bb/db";
import { queueCollect } from "../jobs/queue";
import type { PurchaseVial, VialStock } from "./vials";

/**
 * Cryobank catalogue sync. The site's public search API returns every donor on sale in one response (the same data
 * the donor-search page filters client-side), so the server reads it directly: no extension job, no paging.
 *
 *   Individual  donors with vials for sale (each has `vials`)
 *   Batch       batch-only donors (no individual vials); collected only with `includeBatch`
 *
 * The catalogue is then compared with the records (see `planSync`).
 */
const API = "https://www.cryobank.com/api/donorSearchPublic?distributionType=";
const DETAIL = (id: string) => `https://www.cryobank.com/donor/${encodeURIComponent(id)}`;
/** Below hand-queued jobs (900), above imports (0): new donors are collected before the bulk queue. */
export const SYNC_PRIORITY = 800;
/** A run older than this is treated as crashed, so a new one may start. */
const STALE_MS = 10 * 60_000;

export type CatalogueVial = { description?: string; quantity?: number; unitPrice?: number };
export type CatalogueDonor = {
  donorNo: string;
  distributionType?: string;
  vials?: CatalogueVial[];
  vialQuantity?: number;
  isNew?: boolean;
  firstReleasedDate?: string | null;
};
export type Catalogue = { individual: CatalogueDonor[]; batch: CatalogueDonor[] };

/** Leading zeros differ between sources ("00701" vs "701"), so IDs are compared without them. */
export const idKey = (id: string) => id.trim().replace(/^0+(?=\d)/, "");

export function vialsFromCatalogue(d: CatalogueDonor): { purchaseVials: PurchaseVial[]; vialStock: VialStock } {
  const purchaseVials = (d.vials ?? []).map((v) => ({
    type: v.description?.trim() || "?",
    price: typeof v.unitPrice === "number" ? `$${v.unitPrice.toLocaleString("en-US")} per vial` : null,
    available: String(v.quantity ?? 0),
  }));
  const total = (d.vials ?? []).reduce((s, v) => s + (v.quantity ?? 0), 0);
  return { purchaseVials, vialStock: total > 0 ? "in_stock" : "sold_out" };
}

export type ExistingRecord = { id: string; externalId: string; availability: string };
export type SyncPlan = {
  /** Catalogue donors with no record: collect. */
  create: CatalogueDonor[];
  /** Records still listed for individual sale: write their stock. */
  stock: { record: ExistingRecord; donor: CatalogueDonor }[];
  /** Records no longer listed for individual sale and not yet marked unavailable: re-collect to decide. */
  recheck: ExistingRecord[];
  /** Records no longer listed that are already sold out / delisted: nothing to do. */
  known: ExistingRecord[];
};

/** Compare the catalogue with the records; `limit` caps each list (trial runs). Order: catalogue order / ID order. */
export function planSync(cat: Catalogue, existing: ExistingRecord[], opts: SyncOptions = {}): SyncPlan {
  const cap = <T,>(xs: T[]) => (opts.limit != null ? xs.slice(0, opts.limit) : xs);
  const byKey = new Map(existing.map((r) => [idKey(r.externalId), r]));
  const listed = new Map(cat.individual.map((d) => [idKey(d.donorNo), d]));
  const candidates = [...cat.individual, ...(opts.includeBatch ? cat.batch : [])];
  const seen = new Set<string>();
  const create = candidates.filter((d) => {
    const k = idKey(d.donorNo);
    if (byKey.has(k) || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const stock: SyncPlan["stock"] = [];
  const recheck: ExistingRecord[] = [];
  const known: ExistingRecord[] = [];
  for (const r of [...existing].sort((a, b) => a.externalId.localeCompare(b.externalId))) {
    const d = listed.get(idKey(r.externalId));
    if (d) stock.push({ record: r, donor: d });
    else if (r.availability === "sold_out" || r.availability === "delisted") known.push(r);
    else recheck.push(r);
  }
  return { create: cap(create), stock: cap(stock), recheck: cap(recheck), known };
}

async function fetchList(type: "Individual" | "Batch"): Promise<CatalogueDonor[]> {
  const res = await fetch(API + type, {
    headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (compatible; bb-data-portal sync)" },
    signal: AbortSignal.timeout(90_000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Cryobank 目录接口 ${type} 返回 HTTP ${res.status}`);
  const body = (await res.json()) as { ok?: boolean; data?: { donors?: CatalogueDonor[] } };
  const donors = body.data?.donors;
  if (!Array.isArray(donors)) throw new Error(`Cryobank 目录接口 ${type} 返回格式异常（没有 data.donors）`);
  return donors
    .filter((d) => d && d.donorNo != null && String(d.donorNo).trim() !== "")
    .map((d) => ({
      donorNo: String(d.donorNo).trim(),
      distributionType: d.distributionType,
      vials: d.vials,
      vialQuantity: d.vialQuantity,
      isNew: d.isNew,
      firstReleasedDate: d.firstReleasedDate ?? null,
    }));
}

export async function fetchCatalogue(): Promise<Catalogue> {
  const [individual, batch] = await Promise.all([fetchList("Individual"), fetchList("Batch")]);
  // An empty catalogue would mark every record "missing": refuse rather than queue hundreds of re-collections.
  if (individual.length < 50) throw new Error(`Cryobank 目录只返回了 ${individual.length} 个捐献者，疑似接口异常，已中止`);
  return { individual, batch };
}

/** Run a sync for the cryobank platform. Returns the finished sync_runs row id and its stats. */
export async function runCryobankSync(opts: SyncOptions, userId: string | null, catalogue?: Catalogue): Promise<{ id: string; stats: SyncStats }> {
  const d = db();
  const [p] = await d.select({ id: platforms.id }).from(platforms).where(eq(platforms.slug, "cryobank")).limit(1);
  if (!p) throw new Error("没有 cryobank 数据源");
  const [busy] = await d
    .select({ id: syncRuns.id })
    .from(syncRuns)
    .where(and(eq(syncRuns.platformId, p.id), eq(syncRuns.status, "running"), sql`${syncRuns.startedAt} > now() - ${`${STALE_MS / 1000} seconds`}::interval`))
    .limit(1);
  if (busy) throw new Error("已有一次同步正在进行，请稍后再试");

  const [run] = await d.insert(syncRuns).values({ platformId: p.id, options: opts, createdBy: userId }).returning({ id: syncRuns.id, startedAt: syncRuns.startedAt });
  try {
    const cat = catalogue ?? (await fetchCatalogue());
    const existing = await d
      .select({ id: records.id, externalId: records.externalId, availability: records.availability })
      .from(records)
      .where(eq(records.platformId, p.id));
    const plan = planSync(cat, existing, opts);
    const syncedAt = new Date().toISOString();
    const listing = (status: RecordListing["status"], dn?: CatalogueDonor): RecordListing => ({
      status,
      syncId: run.id,
      syncedAt,
      ...(dn ? { distributionType: dn.distributionType, vialQuantity: dn.vialQuantity, isNew: dn.isNew, firstReleasedDate: dn.firstReleasedDate } : {}),
    });

    // Listed donors: the catalogue's vial stock is current, so write it (a later re-collection overwrites it with the
    // profile page's). Being listed also proves the page exists: clear a delisted mark.
    for (const { record, donor } of plan.stock) {
      await d
        .update(records)
        .set({
          data: sql`${records.data} || ${JSON.stringify(vialsFromCatalogue(donor))}::jsonb`,
          listing: listing("listed", donor),
          delistedAt: null,
        })
        .where(eq(records.id, record.id));
    }
    if (plan.recheck.length) {
      const missing = listing("missing");
      await d.update(records).set({ listing: missing }).where(inArray(records.id, plan.recheck.map((r) => r.id)));
    }

    const seed = { syncId: run.id };
    const created = plan.create.length
      ? await queueCollect(p.id, plan.create.map((dn) => ({ externalId: dn.donorNo, url: DETAIL(dn.donorNo) })), { priority: SYNC_PRIORITY, seed: { ...seed, sync: "new" } })
      : { created: 0, requeued: 0, busy: 0, problems: [] };
    if ("error" in created) throw new Error(created.error);
    const rechecked = plan.recheck.length
      ? await queueCollect(p.id, plan.recheck.map((r) => ({ externalId: r.externalId })), { priority: SYNC_PRIORITY, seed: { ...seed, sync: "recheck" } })
      : { created: 0, requeued: 0, busy: 0, problems: [] };
    if ("error" in rechecked) throw new Error(rechecked.error);

    const stats: SyncStats = {
      listed: cat.individual.length,
      batch: cat.batch.length,
      newFound: planSync(cat, existing, { ...opts, limit: null }).create.length,
      newQueued: created.created + created.requeued + created.busy,
      missingFound: existing.length - planSync(cat, existing, { limit: null }).stock.length,
      missingQueued: rechecked.created + rechecked.requeued + rechecked.busy,
      missingKnown: plan.known.length,
      stockUpdated: plan.stock.length,
      newIds: plan.create.map((dn) => dn.donorNo),
      missingIds: plan.recheck.map((r) => r.externalId),
    };
    const problems = [...created.problems, ...rechecked.problems];
    await d
      .update(syncRuns)
      .set({ status: "done", stats, error: problems.length ? problems.join("\n") : null, finishedAt: new Date() })
      .where(eq(syncRuns.id, run.id));
    return { id: run.id, stats };
  } catch (e) {
    await d
      .update(syncRuns)
      .set({ status: "failed", error: e instanceof Error ? e.message : String(e), finishedAt: new Date() })
      .where(eq(syncRuns.id, run.id));
    throw e;
  }
}

/** Jobs queued by a sync that are not finished yet (for the summary card). */
export async function syncJobsOpen(syncId: string): Promise<number> {
  const [r] = await db()
    .select({ n: sql<number>`count(*)::int` })
    .from(jobs)
    .where(and(sql`${jobs.seed}->>'syncId' = ${syncId}`, inArray(jobs.status, ["pending", "leased", "running"])));
  return r?.n ?? 0;
}
