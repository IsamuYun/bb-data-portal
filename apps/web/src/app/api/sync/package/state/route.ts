import { NextResponse } from "next/server";
import { packageCaller } from "@/lib/package/auth";
import { localState } from "@/lib/package/build";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** What this installation holds (per donor: collection time, file hashes, …) for another one to diff against. */
export async function GET(req: Request) {
  if (!(await packageCaller(req))) return NextResponse.json({ error: "未登录" }, { status: 401 });
  return NextResponse.json(await localState(), { headers: { "cache-control": "private, no-store" } });
}
