import { NextResponse } from "next/server";
import { jsonError } from "@/lib/http";
import { createTask } from "@/lib/ark";
import { createWanTask, isHappyWanModel } from "@/lib/dashscope";
import { getSettings } from "@/lib/settings";
import { upsertJob } from "@/lib/jobs";
import type { GenerateRequest, Job } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  try {
    const input = (await request.json()) as GenerateRequest;
    const settings = getSettings();
    const provider = settings.provider;
    const isDash = provider === "dashscope" || provider === "happywan";
    const isHappy = provider === "happywan" || isHappyWanModel(settings.model);
    const created = isDash ? await createWanTask(input, provider) : await createTask(input);
    const now = Date.now();
    const job: Job = {
      id: created.arkId,
      arkId: created.arkId,
      status: "queued",
      mode: input.mode,
      prompt: input.prompt.trim(),
      provider,
      params: {
        duration: (provider === "ark" || isHappy) && input.mode === "edit" ? -1 : input.duration,
        ratio: input.ratio,
        resolution: input.resolution,
        generateAudio: input.generateAudio,
        watermark: input.watermark,
        outputFormat: provider === "dashscope" && !isHappy ? "mp4" : input.outputFormat,
        returnLastFrame: provider === "dashscope" && !isHappy ? false : input.returnLastFrame,
        webSearch: isDash ? false : input.webSearch,
        promptExtend: provider === "dashscope" && !isHappy ? input.promptExtend : undefined,
        seed: isHappy ? undefined : input.seed,
      },
      createdAt: now,
      updatedAt: now,
      model: created.model,
    };
    upsertJob(job);
    return NextResponse.json(job);
  } catch (error) {
    return jsonError(error);
  }
}
