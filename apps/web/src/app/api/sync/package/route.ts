import { NextResponse } from "next/server";
import { packageCaller } from "@/lib/package/auth";
import { buildPackage, lastPackageAt } from "@/lib/package/build";
import { listPackages } from "@/lib/package/dir";
import type { RemoteState } from "@/lib/package/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 3600;

/** Packages in the folder, newest first. */
export async function GET(req: Request) {
  if (!(await packageCaller(req))) return NextResponse.json({ error: "未登录" }, { status: 401 });
  return NextResponse.json(await listPackages(), { headers: { "cache-control": "private, no-store" } });
}

/**
 * Build a package. Body (JSON, all optional): `remote` = the receiver's state (from its /state) → exactly what it
 * lacks; otherwise `since` = ISO time, "last" (since the newest package here, the default) or "all".
 */
export async function POST(req: Request) {
  if (!(await packageCaller(req))) return NextResponse.json({ error: "未登录" }, { status: 401 });
  try {
    const body = (await req.json().catch(() => ({}))) as { remote?: RemoteState; since?: string };
    const since = body.since === "all" ? null : !body.since || body.since === "last" ? await lastPackageAt() : new Date(body.since);
    if (since && Number.isNaN(since.getTime())) return NextResponse.json({ error: "since 不是有效的时间" }, { status: 400 });
    return NextResponse.json(await buildPackage(body.remote ? { remote: body.remote } : { since }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
