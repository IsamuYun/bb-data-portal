import { NextResponse } from "next/server";
import { isLatestSource, queryLatest } from "@/lib/latest/batch";
import { getSessionUser } from "@/lib/session";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** `GET /api/sync/latest?source=cryobank|fairfax`: the source's latest batch of donors against the records. Read-only. */
export async function GET(req: Request) {
  if (!(await getSessionUser())) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const source = new URL(req.url).searchParams.get("source") ?? "";
  if (!isLatestSource(source)) return NextResponse.json({ error: "source 应为 cryobank 或 fairfax" }, { status: 400 });
  try {
    return NextResponse.json(await queryLatest(source), { headers: { "cache-control": "private, no-store" } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 502 });
  }
}
