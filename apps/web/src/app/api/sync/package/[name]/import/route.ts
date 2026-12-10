import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { applyPackage } from "@/lib/package/apply";
import { packageCaller } from "@/lib/package/auth";
import { describeImport } from "@/lib/package/plan";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 3600;

/** Import a package from the packages folder; `?dryRun=1` only reports what it would do. */
export async function POST(req: Request, { params }: { params: Promise<{ name: string }> }) {
  if (!(await packageCaller(req))) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const { name } = await params;
  const dryRun = new URL(req.url).searchParams.get("dryRun") === "1";
  try {
    const summary = await applyPackage(name, { dryRun });
    if (!dryRun) for (const p of ["/records", "/exports", "/"]) revalidatePath(p);
    return NextResponse.json({ summary, text: describeImport(summary) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
