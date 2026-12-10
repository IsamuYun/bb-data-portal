import { and, db, desc, eq, platforms, sql, syncRuns } from "@bb/db";
import { LATEST_SOURCES, updateLatest, type LatestSource } from "./batch";

/**
 * Scheduled "更新最新批次": with `LATEST_BATCH_EVERY_HOURS` set (e.g. 168 = weekly), the server runs the update of each
 * source whenever its last latest-batch run is older than that. Due-ness is read from `sync_runs`, so a restart neither
 * loses nor repeats a run, and a run started by hand pushes the next scheduled one back. Unset or 0 = off.
 */
export function latestEveryHours(): number | null {
  const n = Number(process.env.LATEST_BATCH_EVERY_HOURS ?? "");
  return Number.isFinite(n) && n >= 1 ? n : null;
}

const CHECK_MS = 30 * 60_000;
const FIRST_CHECK_MS = 2 * 60_000;

/** When the source's last latest-batch run started (any status: a failed run is retried after the interval, not at once). */
async function lastRunAt(source: LatestSource): Promise<Date | null> {
  const [r] = await db()
    .select({ startedAt: syncRuns.startedAt })
    .from(syncRuns)
    .innerJoin(platforms, eq(platforms.id, syncRuns.platformId))
    .where(and(eq(platforms.slug, source), sql`${syncRuns.options}->>'kind' = 'latest'`))
    .orderBy(desc(syncRuns.startedAt))
    .limit(1);
  return r?.startedAt ?? null;
}

/** Whether a run is due: never run, or the last one started at least `hours` ago. */
export const isDue = (last: Date | null, hours: number, now = new Date()) => !last || now.getTime() - last.getTime() >= hours * 3_600_000;

export async function runDueLatest(hours: number, log: (m: string) => void = console.log): Promise<void> {
  for (const source of LATEST_SOURCES) {
    try {
      const [p] = await db().select({ id: platforms.id }).from(platforms).where(eq(platforms.slug, source)).limit(1);
      if (!p || !isDue(await lastRunAt(source), hours)) continue;
      const r = await updateLatest(source, null);
      log(`[latest] ${source}: batch ${r.total}, new ${r.newQueued}, refresh ${r.refreshQueued}`);
    } catch (e) {
      log(`[latest] ${source} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

let started = false;
/** Start the timer once per server process; a no-op when the schedule is off. */
export function startLatestSchedule(): void {
  const hours = latestEveryHours();
  if (!hours || started) return;
  started = true;
  console.log(`[latest] scheduled every ${hours} h`);
  const tick = () => void runDueLatest(hours);
  setTimeout(tick, FIRST_CHECK_MS).unref();
  setInterval(tick, CHECK_MS).unref();
}
