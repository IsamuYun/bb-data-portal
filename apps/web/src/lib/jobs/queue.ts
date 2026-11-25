import { and, db, desc, eq, inArray, isNotNull, jobs, recipes, records, sql } from "@bb/db";
import { detailUrlFor, type IdEntry } from "./by-id";

/** Priority of jobs queued by hand: ahead of imports, listing results and syncs. */
export const MANUAL_PRIORITY = 900;

export type QueueOptions = { priority?: number; seed?: Record<string, unknown> };

export type QueueResult = { error: string } | { created: number; requeued: number; busy: number; problems: string[] };

/**
 * Queue a collection for each donor ID of one platform: re-queue its latest job, or create a job when there is none
 * (URL given, from the record, or built from a sibling URL). Jobs a device is running are left alone (`busy`).
 */

export async function queueCollect(platformId: string, entries: IdEntry[], opts: QueueOptions = {}): Promise<QueueResult> {
  const priority = opts.priority ?? MANUAL_PRIORITY;
  const seed = opts.seed ?? { manual: true };
  const d = db();
  const [act] = await d.select({ json: recipes.json }).from(recipes).where(and(eq(recipes.platformId, platformId), eq(recipes.isActive, true))).limit(1);
  if (!act) return { error: "该数据源没有激活的 Recipe" };
  const match = new RegExp(act.json.match);
  const ids = entries.map((e) => e.externalId);

  const existingJobs = await d
    .select({ id: jobs.id, externalId: jobs.externalId, status: jobs.status })
    .from(jobs)
    .where(and(eq(jobs.platformId, platformId), inArray(jobs.externalId, ids), eq(jobs.dryRun, false)))
    .orderBy(desc(jobs.createdAt));
  const latestJob = new Map<string, (typeof existingJobs)[number]>();
  for (const j of existingJobs) if (j.externalId && !latestJob.has(j.externalId)) latestJob.set(j.externalId, j);
  const recs = await d
    .select({ externalId: records.externalId, sourceUrl: records.sourceUrl })
    .from(records)
    .where(and(eq(records.platformId, platformId), inArray(records.externalId, ids)));
  const recUrl = new Map(recs.map((r) => [r.externalId, r.sourceUrl]));
  // A known profile URL of this platform, to build the URL of an ID that was never collected.
  const [sample] = await d
    .select({ url: records.sourceUrl, externalId: records.externalId })
    .from(records)
    .where(eq(records.platformId, platformId))
    .orderBy(desc(records.capturedAt))
    .limit(1);
  const [jobSample] = sample
    ? [undefined]
    : await d
        .select({ url: jobs.url, externalId: jobs.externalId })
        .from(jobs)
        .where(and(eq(jobs.platformId, platformId), isNotNull(jobs.externalId)))
        .orderBy(desc(jobs.createdAt))
        .limit(1);
  const tpl = sample ?? (jobSample?.externalId ? { url: jobSample.url, externalId: jobSample.externalId } : undefined);

  const requeue: string[] = [];
  const create: { externalId: string; url: string }[] = [];
  const problems: string[] = [];
  let busy = 0;
  for (const e of entries) {
    const job = latestJob.get(e.externalId);
    if (job) {
      if (job.status === "leased" || job.status === "running") busy++;
      else requeue.push(job.id);
      continue;
    }
    const url = e.url ?? recUrl.get(e.externalId) ?? (tpl ? detailUrlFor(e.externalId, tpl) : null);
    if (!url) problems.push(`${e.externalId}：无法确定详情页地址，请粘贴完整 URL`);
    else if (!match.test(url)) problems.push(`${e.externalId}：URL 不匹配该数据源的 Recipe（${url}）`);
    else create.push({ externalId: e.externalId, url });
  }

  await d.transaction(async (tx) => {
    if (requeue.length)
      await tx
        .update(jobs)
        .set({
          status: "pending",
          attempts: 0,
          priority,
          lastError: null,
          leasedBy: null,
          leaseUntil: null,
          // A caller's seed (e.g. the sync that queued it) is merged in, so the job can be traced back.
          ...(opts.seed ? { seed: sql`coalesce(${jobs.seed}, '{}'::jsonb) || ${JSON.stringify(opts.seed)}::jsonb` } : {}),
        })
        .where(inArray(jobs.id, requeue));
    if (create.length)
      await tx.insert(jobs).values(create.map((c) => ({ platformId, url: c.url, externalId: c.externalId, priority, seed })));
  });
  return { created: create.length, requeued: requeue.length, busy, problems };
}
