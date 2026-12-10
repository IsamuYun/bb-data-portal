import { timingSafeEqual } from "node:crypto";
import { env } from "@/lib/env";
import { getSessionUser } from "@/lib/session";

/**
 * Who may use the package endpoints: a signed-in admin, or a caller that knows AUTH_SECRET (`x-internal-key`).
 * The second is for scripts/sync-data.sh, which calls from inside the web container (`docker compose exec`), where
 * the secret is in the environment; it never has to leave the machine.
 */
export async function packageCaller(req: Request): Promise<boolean> {
  const key = req.headers.get("x-internal-key");
  if (key) {
    const a = Buffer.from(key);
    const b = Buffer.from(env.AUTH_SECRET);
    return a.length === b.length && timingSafeEqual(a, b);
  }
  return !!(await getSessionUser());
}
