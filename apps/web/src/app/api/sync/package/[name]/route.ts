import fs from "node:fs";
import { NextResponse } from "next/server";
import { packageCaller } from "@/lib/package/auth";
import { packagePath } from "@/lib/package/dir";

export const runtime = "nodejs";

/** Download a package file. */
export async function GET(req: Request, { params }: { params: Promise<{ name: string }> }) {
  if (!(await packageCaller(req))) return NextResponse.json({ error: "未登录" }, { status: 401 });
  const { name } = await params;
  let abs: string;
  try {
    abs = packagePath(name);
  } catch {
    return NextResponse.json({ error: "数据包文件名无效" }, { status: 400 });
  }
  if (!fs.existsSync(abs)) return NextResponse.json({ error: "数据包不存在" }, { status: 404 });
  return new NextResponse(fs.createReadStream(abs) as unknown as ReadableStream, {
    headers: { "content-type": "application/gzip", "content-length": String(fs.statSync(abs).size), "content-disposition": `attachment; filename="${name}"`, "cache-control": "private, no-store" },
  });
}
