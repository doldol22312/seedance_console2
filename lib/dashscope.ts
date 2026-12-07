import { getProviderConfig, getSettings } from "./settings";
import { ArkError, normalizeStatus } from "./ark";
import type { GenerateRequest, Provider } from "./types";
import { resolveMediaUrl } from "./media";

// Wan 3.0 & HappyWan video generation on Alibaba Cloud Model Studio / QwenCloud (DashScope API).
// Wan 3.0 docs:  https://www.alibabacloud.com/help/en/model-studio/wan3-video-generation-api-reference
// HappyWan docs: https://www.alibabacloud.com/help/en/model-studio/happywan-video-generation-api-reference

const CREATE_PATH = "/api/v1/services/aigc/video-generation/video-synthesis";
const TASKS_PATH = "/api/v1/tasks";

type DashScopeProvider = "dashscope" | "happywan";

export function isHappyWanModel(model?: string) {
  return /happywan/i.test((model || "").trim());
}

export const WAN_LIMITS = {
  referenceImages: 10,
  referenceVideos: 5,
  referenceAudios: 5,
  files: 1,
  links: 1,
  maxSeed: 2147483647,
  maxInputVideoSeconds: 15,
};

export const HAPPYWAN_LIMITS = {
  referenceImages: 50,
  referenceVideos: 10,
  referenceAudios: 10,
  maxTotalMedia: 70,
  minDuration: 2,
  maxDuration: 45,
  maxInputVideoSeconds: 45,
  maxInputAudioSeconds: 45,
};

type WanMedia = { type: string; url: string };

function extractError(payload: unknown, fallback: string) {
  if (!payload || typeof payload !== "object") return fallback;
  const record = payload as Record<string, unknown>;
  if (typeof record.message === "string") {
    const code = typeof record.code === "string" ? record.code : "";
    return code ? `${code}: ${record.message}` : record.message;
  }
  const output = record.output;
  if (output && typeof output === "object") {
    const inner = output as Record<string, unknown>;
    if (typeof inner.message === "string") {
      const code = typeof inner.code === "string" ? inner.code : "";
      return code ? `${code}: ${inner.message}` : inner.message;
    }
  }
  return fallback;
}

// Wan cites media as "Image 1" / "Video 1". Seedance users often type
// "@Image1" instead; Wan ignores that form, so the model can miss which asset
// to edit and fall back to using the still as the first frame. Translate it.
export function normalizeWanPrompt(prompt: string) {
  return prompt.replace(
    /@(image|video|audio|file|link)[\s_-]*(\d+)/gi,
    (_match, kind: string, index: string) => {
      const label = kind.charAt(0).toUpperCase() + kind.slice(1).toLowerCase();
      return `${label} ${index}`;
    },
  );
}

function resolveDashScopeProvider(provider?: Provider): DashScopeProvider {
  if (provider === "happywan" || provider === "dashscope") return provider;
  return getSettings().provider === "happywan" ? "happywan" : "dashscope";
}

async function dashscopeFetch(pathname: string, init?: RequestInit, provider?: Provider) {
  const slot = resolveDashScopeProvider(provider);
  const config = getProviderConfig(slot);
  if (!config.apiKey) {
    throw new ArkError(
      slot === "happywan"
        ? "Add your HappyWan (Alibaba Cloud Model Studio / QwenCloud) API key in Settings."
        : "Add your Alibaba Cloud Model Studio (DashScope) API key in Settings.",
      401,
    );
  }

  const url = `${config.baseUrl}${pathname.startsWith("/") ? pathname : `/${pathname}`}`;
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });

  const text = await response.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!response.ok) {
    throw new ArkError(extractError(data, `DashScope request failed (${response.status})`), response.status, data);
  }
  return data;
}

function lockedRatio(mode: GenerateRequest["mode"]) {
  return mode === "frames" || mode === "edit" || mode === "extend";
}

function happyWanTaskType(mode: GenerateRequest["mode"]) {
  if (mode === "refs") return "reference";
  if (mode === "edit") return "edit";
  if (mode === "extend") return "extend";
  return "auto";
}

export function buildWanPayload(input: GenerateRequest, provider?: Provider) {
  const slot = resolveDashScopeProvider(provider);
  const config = getProviderConfig(slot);
  const happywan = slot === "happywan" || isHappyWanModel(config.model);
  const media: WanMedia[] = [];

  const push = (ref: GenerateRequest["firstFrame"], type: string, label: string, allowData = true) => {
    const url = resolveMediaUrl(ref);
    if (!url) return;
    if (!/^(https?|oss):\/\//i.test(url) && !(allowData && url.startsWith("data:"))) {
      throw new ArkError(`${label} must be a public HTTPS or OSS URL.`, 400);
    }
    media.push({ type, url });
  };

  if (input.mode === "frames") {
    push(input.firstFrame, "first_frame", "First frame");
    push(input.lastFrame, "last_frame", "Last frame");
  } else if (input.mode !== "script") {
    for (const image of input.images || []) push(image, "reference_image", `Reference image ${image.name}`);
    for (const video of input.videos || []) push(video, "reference_video", `Reference video ${video.name}`);
    for (const audio of input.audios || []) push(audio, "reference_audio", `Reference audio ${audio.name}`);
    if (!happywan) {
      for (const file of input.files || []) push(file, "file", `File ${file.name}`, false);
      for (const link of input.links || []) push(link, "link", `Web link ${link.name}`, false);
    }
  }

  const inputBody: Record<string, unknown> = {};
  if (input.prompt.trim()) inputBody.prompt = normalizeWanPrompt(input.prompt.trim());
  if (media.length) inputBody.media = media;

  if (happywan) {
    return {
      model: config.model,
      input: inputBody,
      parameters: {
        reference_task_type: happyWanTaskType(input.mode),
        resolution: String(input.resolution).toUpperCase(),
        ratio: lockedRatio(input.mode) ? "adaptive" : input.ratio,
        duration: input.mode === "edit" ? -1 : input.duration,
        audio: input.generateAudio,
        return_last_frame: Boolean(input.returnLastFrame),
        output_format: input.outputFormat || "mp4",
        watermark: input.watermark,
      },
    };
  }

  const payload: Record<string, unknown> = {
    model: config.model,
    input: inputBody,
    parameters: {
      resolution: String(input.resolution).toUpperCase(),
      ratio: lockedRatio(input.mode) ? "adaptive" : input.ratio === "21:9" ? "16:9" : input.ratio,
      duration: input.duration,
      audio: input.generateAudio,
      prompt_extend: input.promptExtend ?? true,
      watermark: input.watermark,
    },
  };
  if (typeof input.seed === "number" && input.seed >= 0) {
    (payload.parameters as Record<string, unknown>).seed = input.seed;
  }
  return payload;
}

export async function createWanTask(input: GenerateRequest, provider?: Provider) {
  const slot = resolveDashScopeProvider(provider);
  const config = getProviderConfig(slot);
  const happywan = slot === "happywan" || isHappyWanModel(config.model);
  const modelLabel = happywan ? "HappyWan" : "Wan 3.0";

  const imageCount = input.images?.length || 0;
  const videoCount = input.videos?.length || 0;
  const audioCount = input.audios?.length || 0;
  const fileCount = input.files?.length || 0;
  const linkCount = input.links?.length || 0;
  const mediaCount = imageCount + videoCount + audioCount + (happywan ? 0 : fileCount + linkCount);

  if (!input.prompt.trim() && mediaCount === 0 && !input.firstFrame && !input.lastFrame) {
    throw new ArkError(`${modelLabel} needs a prompt or at least one media asset.`, 400);
  }
  if (input.mode === "frames") {
    if (happywan ? !input.firstFrame && !input.lastFrame : !input.firstFrame) {
      throw new ArkError(
        happywan
          ? "Frames mode needs a first frame, a last frame, or both."
          : "First-frame mode needs a still for the opening image.",
        400,
      );
    }
  }
  if ((input.mode === "edit" || input.mode === "extend") && !videoCount) {
    throw new ArkError("Edit and extend need a source clip as Video 1.", 400);
  }

  if (happywan) {
    if (fileCount > 0 || linkCount > 0) {
      throw new ArkError("HappyWan does not support file or web link inputs.", 400);
    }
    if (input.mode === "refs" && mediaCount === 0) {
      throw new ArkError("Reference mode needs at least one image, video, or audio asset.", 400);
    }
    if (imageCount > HAPPYWAN_LIMITS.referenceImages) {
      throw new ArkError(`HappyWan allows ${HAPPYWAN_LIMITS.referenceImages} reference images per request.`, 400);
    }
    if (videoCount > HAPPYWAN_LIMITS.referenceVideos) {
      throw new ArkError(
        `HappyWan allows ${HAPPYWAN_LIMITS.referenceVideos} reference videos (${HAPPYWAN_LIMITS.maxInputVideoSeconds}s total) per request.`,
        400,
      );
    }
    if (audioCount > HAPPYWAN_LIMITS.referenceAudios) {
      throw new ArkError(
        `HappyWan allows ${HAPPYWAN_LIMITS.referenceAudios} reference audio clips (${HAPPYWAN_LIMITS.maxInputAudioSeconds}s total) per request.`,
        400,
      );
    }
    if (mediaCount > HAPPYWAN_LIMITS.maxTotalMedia) {
      throw new ArkError(`HappyWan allows up to ${HAPPYWAN_LIMITS.maxTotalMedia} reference inputs per request.`, 400);
    }
    if (
      input.mode !== "edit" &&
      input.duration !== -1 &&
      (input.duration < HAPPYWAN_LIMITS.minDuration || input.duration > HAPPYWAN_LIMITS.maxDuration)
    ) {
      throw new ArkError(
        `HappyWan duration must be between ${HAPPYWAN_LIMITS.minDuration} and ${HAPPYWAN_LIMITS.maxDuration} seconds (or -1 for auto).`,
        400,
      );
    }
  } else {
    if (input.mode === "refs") {
      if (mediaCount === 0) {
        throw new ArkError("Reference mode needs at least one image, video, audio, file, or link.", 400);
      }
      if (imageCount > WAN_LIMITS.referenceImages) {
        throw new ArkError(`Wan 3.0 allows ${WAN_LIMITS.referenceImages} reference images per request.`, 400);
      }
      if (videoCount > WAN_LIMITS.referenceVideos) {
        throw new ArkError(`Wan 3.0 allows ${WAN_LIMITS.referenceVideos} reference videos (15s total) per request.`, 400);
      }
      if (audioCount > WAN_LIMITS.referenceAudios) {
        throw new ArkError(`Wan 3.0 allows ${WAN_LIMITS.referenceAudios} reference audio clips per request.`, 400);
      }
      if (fileCount > WAN_LIMITS.files) {
        throw new ArkError("Wan 3.0 allows one file per request.", 400);
      }
      if (linkCount > WAN_LIMITS.links) {
        throw new ArkError("Wan 3.0 allows one web link per request.", 400);
      }
      if (fileCount > 0 && linkCount > 0) {
        throw new ArkError("Wan 3.0 cannot combine a file and a web link in the same request.", 400);
      }
    }
    if (typeof input.seed === "number" && (input.seed < 0 || input.seed > WAN_LIMITS.maxSeed)) {
      throw new ArkError(`Seed must be between 0 and ${WAN_LIMITS.maxSeed}.`, 400);
    }
  }

  const payload = buildWanPayload(input, slot);
  const data = (await dashscopeFetch(
    CREATE_PATH,
    {
      method: "POST",
      headers: { "X-DashScope-Async": "enable" },
      body: JSON.stringify(payload),
    },
    slot,
  )) as Record<string, unknown>;

  const output = (data.output && typeof data.output === "object" ? data.output : {}) as Record<string, unknown>;
  const taskId = String(output.task_id || "");
  if (!taskId) {
    throw new ArkError("DashScope accepted the request but did not return a task id.", 502, data);
  }
  return { arkId: taskId, raw: data, model: config.model };
}

export function parseWanTask(data: Record<string, unknown>) {
  const output = (data.output && typeof data.output === "object" ? data.output : {}) as Record<string, unknown>;
  const status = normalizeStatus(output.task_status);
  const failed = output.task_status === "FAILED";
  return {
    arkId: String(output.task_id || ""),
    status,
    videoUrl: typeof output.video_url === "string" ? output.video_url : undefined,
    lastFrameUrl: typeof output.last_frame_url === "string" ? output.last_frame_url : undefined,
    error: failed ? extractError(output, "Generation failed") : undefined,
    usage: data.usage,
    seed: undefined,
    model: typeof data.model === "string" ? data.model : undefined,
    raw: data,
  };
}

export async function getWanTask(taskId: string, provider?: Provider) {
  const data = (await dashscopeFetch(
    `${TASKS_PATH}/${encodeURIComponent(taskId)}`,
    undefined,
    provider,
  )) as Record<string, unknown>;
  return parseWanTask(data);
}

export async function cancelWanTask(taskId: string, provider?: Provider) {
  return dashscopeFetch(`${TASKS_PATH}/${encodeURIComponent(taskId)}/cancel`, { method: "POST" }, provider);
}
