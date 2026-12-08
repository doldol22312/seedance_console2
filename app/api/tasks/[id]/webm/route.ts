import fs from "node:fs/promises";
import { NextResponse } from "next/server";
import { jsonError } from "@/lib/http";
import { getJob } from "@/lib/jobs";
import { ensureWebm } from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 600;

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const job = getJob(id);
    if (!job || !job.localVideo) {
      return NextResponse.json({ error: "No local archive to convert yet." }, { status: 404 });
    }

    const { target, filename } = await ensureWebm(job.arkId);
    const data = await fs.readFile(target);

    return new Response(data, {
      headers: {
        "Content-Type": "video/webm",
        "Content-Length": String(data.byteLength),
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
