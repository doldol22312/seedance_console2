"use client";

import { FormEvent, memo, RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  GenerateRequest,
  Job,
  MediaKind,
  MediaRef,
  OutputFormat,
  Provider,
  PublicSettings,
  Ratio,
  Resolution,
  StudioMode,
} from "@/lib/types";
import { estimatePrice, formatPriceRange } from "@/lib/pricing";

const MODES: {
  id: StudioMode;
  label: string;
  hint: string;
  wanHint: string;
  happywanHint: string;
}[] = [
  {
    id: "script",
    label: "Text",
    hint: "Describe the scene, motion, camera, and sound. Up to 30s.",
    wanHint: "Describe the scene, motion, camera, and sound. Up to 30s.",
    happywanHint: "Describe the scene, motion, camera, and sound. Up to 45s.",
  },
  {
    id: "frames",
    label: "Frames",
    hint: "Set a first frame and optional last frame.",
    wanHint: "Animate between a first frame and optional last frame.",
    happywanHint: "Set a first frame, last frame, or both.",
  },
  {
    id: "refs",
    label: "Refs",
    hint: "Attach images, videos, or audio and reference them as @Image1, @Video1, @Audio1.",
    wanHint: "Attach images, videos, audio, a file, or link and cite them as Image 1, Video 1, Audio 1.",
    happywanHint: "Attach images, videos, or audio and reference them as Image 1, Video 1, Audio 1.",
  },
  {
    id: "edit",
    label: "Edit",
    hint: "Load a source clip as @Video1 and describe what to change.",
    wanHint: "Load a source clip as Video 1 and describe what to change.",
    happywanHint: "Load a source clip as Video 1 and describe what to change.",
  },
  {
    id: "extend",
    label: "Extend",
    hint: "Load a clip as @Video1 and describe how it continues.",
    wanHint: "Load a clip as Video 1 and describe how it continues.",
    happywanHint: "Load a clip as Video 1 and describe how it continues.",
  },
];

const RATIOS: Ratio[] = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"];
const PROVIDER_ORDER: Provider[] = ["ark", "dashscope", "happywan"];

const PROVIDERS: Record<
  Provider,
  {
    label: string;
    ratios: Ratio[];
    minDuration: number;
    maxDuration: number;
    maxImages: number;
    maxVideos: number;
    maxAudios: number;
    defaultBaseUrl: string;
    defaultModel: string;
    baseUrlPresets?: { label: string; value: string }[];
    modelPresets?: string[];
    features: { outputFormat: boolean; returnLastFrame: boolean; webSearch: boolean; promptExtend: boolean };
    keyPlaceholder: string;
    sheetCopy: string;
  }
> = {
  ark: {
    label: "Seedance",
    ratios: RATIOS,
    minDuration: 4,
    maxDuration: 30,
    maxImages: 30,
    maxVideos: 10,
    maxAudios: 10,
    defaultBaseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    defaultModel: "doubao-seedance-2-5-260628",
    features: { outputFormat: true, returnLastFrame: true, webSearch: true, promptExtend: false },
    keyPlaceholder: "ARK_API_KEY",
    sheetCopy: "Volcano Engine Ark API key. Stored locally in data/settings.json.",
  },
  dashscope: {
    label: "Wan",
    ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "adaptive"],
    minDuration: 2,
    maxDuration: 30,
    maxImages: 10,
    maxVideos: 5,
    maxAudios: 5,
    defaultBaseUrl: "https://dashscope-intl.aliyuncs.com",
    defaultModel: "wan3.0-video",
    baseUrlPresets: [
      { label: "Global", value: "https://dashscope-intl.aliyuncs.com" },
      { label: "China", value: "https://dashscope.aliyuncs.com" },
    ],
    modelPresets: ["wan3.0-video", "wan3.0-video-prime"],
    features: { outputFormat: false, returnLastFrame: false, webSearch: false, promptExtend: true },
    keyPlaceholder: "DASHSCOPE_API_KEY",
    sheetCopy: "Alibaba Model Studio key. Key, host, and model must belong to the same region.",
  },
  happywan: {
    label: "HappyWan",
    ratios: RATIOS,
    minDuration: 2,
    maxDuration: 45,
    maxImages: 50,
    maxVideos: 10,
    maxAudios: 10,
    defaultBaseUrl: "https://dashscope-intl.aliyuncs.com",
    defaultModel: "happywan",
    baseUrlPresets: [
      { label: "Global", value: "https://dashscope-intl.aliyuncs.com" },
      { label: "China", value: "https://dashscope.aliyuncs.com" },
      { label: "QwenCloud", value: "https://ap-southeast-1.maas.qwencloudapi.com" },
    ],
    modelPresets: ["happywan", "happywan-prime"],
    features: { outputFormat: true, returnLastFrame: true, webSearch: false, promptExtend: false },
    keyPlaceholder: "DASHSCOPE_API_KEY",
    sheetCopy: "Alibaba Model Studio (Global / China) or QwenCloud key. Stored locally in data/settings.json.",
  },
};

const TAKES_PER_PAGE = 12;
type FilterKind = "all" | "active" | "succeeded";

function liveStatuses(status: Job["status"]) {
  return status === "queued" || status === "running" || status === "unknown";
}

function videoSrc(job?: Job | null) {
  return job?.localVideo || job?.videoUrl;
}

function formatClock(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function sameJobData(a: Job, b: Job) {
  return (
    a.status === b.status &&
    a.videoUrl === b.videoUrl &&
    a.localVideo === b.localVideo &&
    a.lastFrameUrl === b.lastFrameUrl &&
    a.localLastFrame === b.localLastFrame &&
    a.error === b.error &&
    a.model === b.model
  );
}

const ElapsedTimer = memo(function ElapsedTimer({ createdAt }: { createdAt: number }) {
  const [sec, setSec] = useState(() => Math.max(0, Math.floor((Date.now() - createdAt) / 1000)));
  useEffect(() => {
    setSec(Math.max(0, Math.floor((Date.now() - createdAt) / 1000)));
    const id = window.setInterval(() => {
      setSec(Math.max(0, Math.floor((Date.now() - createdAt) / 1000)));
    }, 1000);
    return () => window.clearInterval(id);
  }, [createdAt]);
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return (
    <>
      {mins}:{String(rem).padStart(2, "0")}
    </>
  );
});

function probeVideoDuration(src: string, timeoutMs = 12_000): Promise<number | undefined> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    let timer = 0;
    let settled = false;
    const finish = (duration?: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      resolve(duration);
    };
    timer = window.setTimeout(() => finish(undefined), timeoutMs);
    video.preload = "metadata";
    video.onloadedmetadata = () =>
      finish(Number.isFinite(video.duration) && video.duration > 0 ? video.duration : undefined);
    video.onerror = () => finish(undefined);
    video.src = src;
  });
}

async function readJson<T>(response: Response): Promise<T> {
  const data = await response.json();
  if (!response.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${response.status})`);
  }
  return data as T;
}

const AssetRow = memo(function AssetRow({
  item,
  citation,
  onRemove,
}: {
  item: MediaRef;
  citation: string;
  onRemove: () => void;
}) {
  const preview = item.id ? `/api/media/uploads/${item.id}` : item.url;
  return (
    <div className="asset">
      {item.kind === "image" && preview ? (
        <img src={preview} alt="" loading="lazy" decoding="async" />
      ) : (
        <div className="asset-placeholder">{item.kind}</div>
      )}
      <div className="asset-meta">
        <b>{item.name}</b>
        <small>
          {citation}
          {item.duration ? ` · ${Math.round(item.duration)}s` : ""}
        </small>
      </div>
      <button className="btn-subtle" type="button" onClick={onRemove} aria-label="Remove">
        ×
      </button>
    </div>
  );
});

const PreviewPanel = memo(function PreviewPanel({
  active,
  webmBusy,
  playerRef,
  onCancel,
  onWebm,
  onExtend,
  onLastFrame,
  onReusePrompt,
}: {
  active?: Job;
  webmBusy: boolean;
  playerRef: RefObject<HTMLVideoElement | null>;
  onCancel: () => void;
  onWebm: (job: Job) => void;
  onExtend: () => void;
  onLastFrame: () => void;
  onReusePrompt: (text: string) => void;
}) {
  const src = videoSrc(active);
  const isGenerating = Boolean(active && liveStatuses(active.status) && !src);

  return (
    <section className="panel">
      <div className="stage">
        {isGenerating && active ? (
          <div className="stage-loading">
            <div className="spinner" />
            <div className="loading-text">
              Generating · <ElapsedTimer createdAt={active.createdAt} />
            </div>
          </div>
        ) : src ? (
          <video key={active?.id} ref={playerRef} src={src} controls preload="metadata" playsInline />
        ) : (
          <div className="stage-empty">
            <span>Your generated video will appear here</span>
          </div>
        )}
      </div>

      {active ? (
        <div className="preview-meta">
          <div className="preview-head">
            <span className="status-line">
              <i className={`dot ${active.status}`} />
              {active.status}
            </span>
            <span className="meta-sub">
              {[
                active.model,
                active.params.resolution,
                active.params.duration > 0 ? `${active.params.duration}s` : "auto",
                formatClock(active.createdAt),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </div>

          <p className="preview-prompt">{active.prompt}</p>
          {active.error ? <p className="preview-error">{active.error}</p> : null}

          <div className="actions">
            {liveStatuses(active.status) ? (
              <button className="btn btn-danger" type="button" onClick={onCancel}>
                Cancel
              </button>
            ) : null}
            {active.status === "succeeded" ? (
              <>
                <a className="btn btn-primary" href={src} download>
                  Download
                </a>
                {active.localVideo ? (
                  <button
                    className="btn"
                    type="button"
                    disabled={webmBusy}
                    onClick={() => onWebm(active)}
                  >
                    {webmBusy ? "Encoding…" : "WebM"}
                  </button>
                ) : null}
                <button className="btn" type="button" onClick={onExtend}>
                  Extend
                </button>
                {active.provider !== "dashscope" || active.localLastFrame || active.lastFrameUrl ? (
                  <button className="btn" type="button" onClick={onLastFrame}>
                    From last frame
                  </button>
                ) : null}
              </>
            ) : null}
            <button className="btn" type="button" onClick={() => onReusePrompt(active.prompt)}>
              Reuse prompt
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
});

const HistorySection = memo(function HistorySection({
  jobs,
  activeId,
  onSelect,
}: {
  jobs: Job[];
  activeId?: string;
  onSelect: (job: Job) => void;
}) {
  const [filter, setFilter] = useState<FilterKind>("all");
  const [page, setPage] = useState(0);

  const filteredJobs = useMemo(() => {
    if (filter === "active") return jobs.filter((j) => liveStatuses(j.status));
    if (filter === "succeeded") return jobs.filter((j) => j.status === "succeeded");
    return jobs;
  }, [jobs, filter]);

  const pageCount = Math.max(1, Math.ceil(filteredJobs.length / TAKES_PER_PAGE));
  const safePage = Math.min(Math.max(0, page), pageCount - 1);
  const pageJobs = useMemo(
    () => filteredJobs.slice(safePage * TAKES_PER_PAGE, (safePage + 1) * TAKES_PER_PAGE),
    [filteredJobs, safePage],
  );

  return (
    <section className="history">
      <div className="history-head">
        <div className="history-left">
          <h2>History</h2>
          <div className="segmented" role="tablist" aria-label="Filter">
            {(
              [
                { id: "all", label: "All" },
                { id: "succeeded", label: "Done" },
                { id: "active", label: "Running" },
              ] as { id: FilterKind; label: string }[]
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={filter === item.id}
                className={`seg-btn ${filter === item.id ? "active" : ""}`}
                onClick={() => {
                  setFilter(item.id);
                  setPage(0);
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {pageCount > 1 ? (
          <div className="pager">
            <button
              className="btn-subtle"
              type="button"
              disabled={safePage === 0}
              onClick={() => setPage(safePage - 1)}
            >
              Prev
            </button>
            <span>
              {safePage + 1} / {pageCount}
            </span>
            <button
              className="btn-subtle"
              type="button"
              disabled={safePage >= pageCount - 1}
              onClick={() => setPage(safePage + 1)}
            >
              Next
            </button>
          </div>
        ) : null}
      </div>

      <div className="history-grid">
        {pageJobs.length ? (
          pageJobs.map((job) => {
            const thumb = job.localLastFrame || job.lastFrameUrl;
            return (
              <button
                key={job.id}
                type="button"
                className={`card ${job.id === activeId ? "active" : ""}`}
                onClick={() => onSelect(job)}
              >
                {thumb ? (
                  <img className="card-thumb" src={thumb} alt="" loading="lazy" decoding="async" />
                ) : null}
                <div className="card-top">
                  <span className="status-line">
                    <i className={`dot ${job.status}`} />
                    {job.status}
                  </span>
                  <span>{formatClock(job.createdAt)}</span>
                </div>
                <div className="card-title">{job.prompt}</div>
                <div className="card-foot">
                  <span>{job.model || job.provider}</span>
                  <span>
                    {job.params.duration > 0 ? `${job.params.duration}s` : "auto"} · {job.params.resolution}
                  </span>
                </div>
              </button>
            );
          })
        ) : (
          <p className="hint-line">No generations yet.</p>
        )}
      </div>
    </section>
  );
});

export default function Studio() {
  const [mode, setMode] = useState<StudioMode>("script");
  const [prompt, setPrompt] = useState("");
  const [duration, setDuration] = useState(8);
  const [autoDuration, setAutoDuration] = useState(false);
  const [ratio, setRatio] = useState<Ratio>("16:9");
  const [resolution, setResolution] = useState<Resolution>("720p");
  const [generateAudio, setGenerateAudio] = useState(true);
  const [watermark, setWatermark] = useState(false);
  const [outputFormat, setOutputFormat] = useState<OutputFormat>("mp4");
  const [returnLastFrame, setReturnLastFrame] = useState(true);
  const [webSearch, setWebSearch] = useState(false);
  const [promptExtend, setPromptExtend] = useState(true);
  const [firstFrame, setFirstFrame] = useState<MediaRef>();
  const [lastFrame, setLastFrame] = useState<MediaRef>();
  const [images, setImages] = useState<MediaRef[]>([]);
  const [videos, setVideos] = useState<MediaRef[]>([]);
  const [audios, setAudios] = useState<MediaRef[]>([]);
  const [files, setFiles] = useState<MediaRef[]>([]);
  const [links, setLinks] = useState<MediaRef[]>([]);
  const [urlKind, setUrlKind] = useState<MediaKind>("image");
  const [urlValue, setUrlValue] = useState("");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [activeId, setActiveId] = useState<string>();
  const [settings, setSettings] = useState<PublicSettings>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [sheetProvider, setSheetProvider] = useState<Provider>("ark");
  const [baseUrl, setBaseUrl] = useState("https://ark.cn-beijing.volces.com/api/v3");
  const [model, setModel] = useState("doubao-seedance-2-5-260628");
  const [outputsDir, setOutputsDir] = useState("");
  const [busy, setBusy] = useState(false);
  const [webmBusy, setWebmBusy] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState("");
  const [hot, setHot] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const playerRef = useRef<HTMLVideoElement>(null);

  const provider: Provider = settings?.provider || "ark";
  const meta = PROVIDERS[provider];
  const active = useMemo(() => jobs.find((job) => job.id === activeId) || jobs[0], [jobs, activeId]);
  const activeRef = useRef(active);
  activeRef.current = active;
  const providerRef = useRef(provider);
  providerRef.current = provider;

  const pendingKey = useMemo(
    () =>
      jobs
        .filter((job) => liveStatuses(job.status))
        .map((job) => job.arkId)
        .join(","),
    [jobs],
  );
  const modeMeta = MODES.find((item) => item.id === mode)!;
  const ratioLocked = mode === "frames" || mode === "edit" || mode === "extend";
  const durationLocked = (provider === "ark" || provider === "happywan") && mode === "edit";
  const refAssetCount = images.length + videos.length + audios.length + files.length + links.length;
  const hasMedia =
    mode === "frames"
      ? provider === "happywan"
        ? Boolean(firstFrame || lastFrame)
        : Boolean(firstFrame)
      : mode === "refs" || mode === "edit" || mode === "extend"
        ? refAssetCount > 0
        : false;
  const needsPrompt = provider === "ark" || !hasMedia;
  const hint =
    provider === "happywan"
      ? modeMeta.happywanHint
      : provider === "dashscope"
        ? modeMeta.wanHint
        : modeMeta.hint;

  const priceEstimate = useMemo(() => {
    const inputSeconds = videos.length
      ? Math.max(videos.reduce((sum, item) => sum + (item.duration ?? 0), 0), 1)
      : 0;
    return estimatePrice({
      model: settings?.model,
      resolution,
      duration: autoDuration || durationLocked ? -1 : duration,
      minDuration: meta.minDuration,
      maxDuration: meta.maxDuration,
      inputSeconds,
      baseUrl: settings?.baseUrl,
    });
  }, [
    settings?.model,
    settings?.baseUrl,
    resolution,
    duration,
    autoDuration,
    durationLocked,
    meta.minDuration,
    meta.maxDuration,
    videos,
  ]);

  const refreshJobs = useCallback(async () => {
    const list = await readJson<Job[]>(await fetch("/api/tasks"));
    setJobs(list);
    setActiveId((current) => current || list[0]?.id);
  }, []);

  useEffect(() => {
    refreshJobs().catch(() => undefined);
    fetch("/api/settings")
      .then((response) => response.json())
      .then((data: PublicSettings) => {
        setSettings(data);
        setSheetProvider(data.provider);
        setBaseUrl(data.baseUrl);
        setModel(data.model);
        setOutputsDir(data.outputsDir === data.outputsDirDefault ? "" : data.outputsDir);
        if (!data.hasKey) setSettingsOpen(true);
      })
      .catch(() => undefined);
  }, [refreshJobs]);

  useEffect(() => {
    if (!meta.ratios.includes(ratio)) setRatio("16:9");
    if (duration < meta.minDuration) setDuration(meta.minDuration);
    if (duration > meta.maxDuration) setDuration(meta.maxDuration);
    if (!meta.features.outputFormat) setOutputFormat("mp4");
    if (provider !== "dashscope" && (urlKind === "file" || urlKind === "link")) {
      setUrlKind("image");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);

  useEffect(() => {
    if (mode === "frames" && urlKind !== "image") setUrlKind("image");
  }, [mode, urlKind]);

  useEffect(() => {
    const ids = pendingKey.split(",").filter(Boolean);
    if (!ids.length) return;
    let hadPollError = false;
    const poll = async () => {
      for (const arkId of ids) {
        try {
          const response = await fetch(`/api/tasks/${arkId}`);
          if (!response.ok) {
            if (response.status === 429 || response.status >= 500) continue;
            const body = (await response.json().catch(() => ({}))) as { error?: string };
            hadPollError = true;
            setError(body.error || `Task check failed (${response.status})`);
            continue;
          }
          const next = (await response.json()) as Job;
          if (hadPollError) {
            hadPollError = false;
            setError("");
          }
          setJobs((current) => {
            const existing = current.find((item) => item.id === next.id || item.arkId === next.arkId);
            if (existing && sameJobData(existing, next)) return current;
            return current.map((item) => (item.id === next.id || item.arkId === next.arkId ? next : item));
          });
        } catch {
          // Keep polling on transient network errors.
        }
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 4000);
    return () => window.clearInterval(timer);
  }, [pendingKey]);

  const cite = useCallback(
    (label: string, index: number) =>
      provider === "ark" ? `@${label}${index + 1}` : `${label} ${index + 1}`,
    [provider],
  );

  const citations = useMemo(() => {
    const lines: string[] = [];
    images.forEach((_, index) => lines.push(cite("Image", index)));
    videos.forEach((_, index) => lines.push(cite("Video", index)));
    audios.forEach((_, index) => lines.push(cite("Audio", index)));
    files.forEach((_, index) => lines.push(cite("File", index)));
    links.forEach((_, index) => lines.push(cite("Link", index)));
    return lines;
  }, [images, videos, audios, files, links, cite]);

  function maxFor(kind: MediaKind) {
    if (kind === "image") return meta.maxImages;
    if (kind === "video") return meta.maxVideos;
    if (kind === "audio") return meta.maxAudios;
    return 1;
  }

  function appendRef(kind: MediaKind, ref: MediaRef) {
    const max = maxFor(kind);
    if (mode === "frames") {
      if (kind !== "image") {
        setError("Frames mode accepts images only.");
        return;
      }
      if (!firstFrame) setFirstFrame(ref);
      else setLastFrame(ref);
      return;
    }
    if (kind === "file" || kind === "link") {
      if (provider !== "dashscope") {
        setError("Files and links are only supported by Wan.");
        return;
      }
      if ((files.length && kind === "link") || (links.length && kind === "file")) {
        setError("Wan cannot combine a file and a web link.");
        return;
      }
      if (kind === "file") setFiles([ref]);
      else setLinks([ref]);
      return;
    }
    const setter = kind === "image" ? setImages : kind === "video" ? setVideos : setAudios;
    setter((current) => {
      if (current.length >= max) {
        setError(`${meta.label} allows up to ${max} ${kind}${max > 1 ? "s" : ""}.`);
        return current;
      }
      return [...current, ref];
    });
  }

  const rememberDuration = useCallback((ref: MediaRef) => {
    const src = ref.id ? `/api/media/uploads/${ref.id}` : ref.url;
    if (!src) return;
    probeVideoDuration(src)
      .then((clipDuration) => {
        if (!clipDuration) return;
        setVideos((current) =>
          current.map((item) =>
            (ref.id && item.id === ref.id) || (ref.url && item.url === ref.url)
              ? { ...item, duration: clipDuration }
              : item,
          ),
        );
      })
      .catch(() => undefined);
  }, []);

  async function addFiles(fileList: FileList | File[]) {
    setError("");
    for (const file of Array.from(fileList)) {
      const body = new FormData();
      body.append("file", file);
      const saved = await readJson<MediaRef & { kind: MediaKind }>(
        await fetch("/api/upload", { method: "POST", body }),
      );
      if (saved.kind === "file") {
        setError("Files must be public URLs — paste the link below.");
        continue;
      }
      const ref: MediaRef = {
        id: saved.id,
        kind: saved.kind,
        name: saved.name,
        mime: saved.mime,
      };
      appendRef(ref.kind, ref);
      if (ref.kind === "video") rememberDuration(ref);
    }
  }

  function addUrl(event: FormEvent) {
    event.preventDefault();
    const url = urlValue.trim();
    if (!url) return;
    const ref: MediaRef = { kind: urlKind, name: url, url };
    appendRef(urlKind, ref);
    setUrlValue("");
    if (urlKind === "video") rememberDuration(ref);
  }

  async function quickSwitchProvider(nextProvider: Provider) {
    if (nextProvider === provider || switching) return;
    setSwitching(true);
    setError("");
    try {
      const next = await readJson<PublicSettings>(
        await fetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: nextProvider }),
        }),
      );
      setSettings(next);
      setSheetProvider(next.provider);
      setBaseUrl(next.baseUrl);
      setModel(next.model);
      if (!next.hasKey) setSettingsOpen(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not switch provider.");
    } finally {
      setSwitching(false);
    }
  }

  async function generate() {
    setBusy(true);
    setError("");
    try {
      const payload: GenerateRequest = {
        mode,
        prompt,
        duration: durationLocked || autoDuration ? -1 : duration,
        ratio: ratioLocked ? "adaptive" : ratio,
        resolution,
        generateAudio,
        watermark,
        outputFormat: meta.features.outputFormat ? outputFormat : "mp4",
        returnLastFrame: meta.features.returnLastFrame ? returnLastFrame : false,
        webSearch: meta.features.webSearch ? webSearch : false,
        promptExtend: meta.features.promptExtend ? promptExtend : undefined,
        firstFrame,
        lastFrame,
        images,
        videos,
        audios,
        files,
        links,
      };
      const job = await readJson<Job>(
        await fetch("/api/generate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }),
      );
      setJobs((current) => [job, ...current.filter((item) => item.id !== job.id)]);
      setActiveId(job.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start generation.");
    } finally {
      setBusy(false);
    }
  }

  function switchSheetProvider(next: Provider) {
    setSheetProvider(next);
    const config = settings?.providers[next];
    if (config) {
      setBaseUrl(config.baseUrl);
      setModel(config.model);
    } else {
      setBaseUrl(PROVIDERS[next].defaultBaseUrl);
      setModel(PROVIDERS[next].defaultModel);
    }
  }

  async function saveSettings(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      const next = await readJson<PublicSettings>(
        await fetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: sheetProvider, apiKey, baseUrl, model, outputsDir }),
        }),
      );
      setSettings(next);
      setApiKey("");
      setSettingsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save settings.");
    }
  }

  const downloadWebm = useCallback(async (job: Job) => {
    setWebmBusy(true);
    setError("");
    try {
      const response = await fetch(`/api/tasks/${job.arkId}/webm`);
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `WebM export failed (${response.status})`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${job.arkId}.webm`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not export WebM.");
    } finally {
      setWebmBusy(false);
    }
  }, []);

  const cancelActive = useCallback(async () => {
    const current = activeRef.current;
    if (!current) return;
    const next = await readJson<Job>(await fetch(`/api/tasks/${current.arkId}`, { method: "DELETE" }));
    setJobs((list) => list.map((item) => (item.id === next.id ? next : item)));
  }, []);

  const selectTake = useCallback((job: Job) => {
    if (job.id === activeRef.current?.id) {
      const player = playerRef.current;
      if (player) player.currentTime = 0;
      return;
    }
    setActiveId(job.id);
  }, []);

  const extendActive = useCallback(() => {
    const current = activeRef.current;
    if (!current || !videoSrc(current)) return;
    setMode("extend");
    const previous: MediaRef = {
      kind: "video",
      name: "Previous video",
      url: current.videoUrl || undefined,
      duration: current.params.duration > 0 ? current.params.duration : undefined,
    };
    setVideos([previous]);
    if (previous.duration === undefined) rememberDuration(previous);
    setPrompt(
      providerRef.current === "ark"
        ? "Extend @Video1 forward. Keep the same camera, pace, and subject. "
        : "Extend Video 1 forward. Keep the same camera, pace, and subject. ",
    );
  }, [rememberDuration]);

  const chainLastFrame = useCallback(() => {
    const current = activeRef.current;
    if (!current) return;
    const frame = current.localLastFrame || current.lastFrameUrl;
    if (!frame) {
      setError("Enable “Last frame” before chaining from the last frame.");
      return;
    }
    setMode("frames");
    setFirstFrame({ kind: "image", name: "Last frame", url: current.lastFrameUrl || frame });
  }, []);

  const reusePrompt = useCallback((text: string) => {
    setPrompt(text);
  }, []);

  const sheetConfig = settings?.providers[sheetProvider];
  const sheetMeta = PROVIDERS[sheetProvider];

  return (
    <div className="app">
      <header className="topbar">
        <nav className="nav-group" aria-label="Mode">
          {MODES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`mode-btn ${mode === item.id ? "active" : ""}`}
              onClick={() => setMode(item.id)}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="topbar-right">
          <div className="segmented" role="tablist" aria-label="Provider">
            {PROVIDER_ORDER.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={provider === id}
                disabled={switching}
                className={`seg-btn ${provider === id ? "active" : ""}`}
                onClick={() => quickSwitchProvider(id)}
              >
                {PROVIDERS[id].label}
              </button>
            ))}
          </div>

          <button
            className="btn"
            type="button"
            onClick={() => {
              switchSheetProvider(provider);
              setSettingsOpen(true);
            }}
          >
            {settings?.hasKey ? "Settings" : "Add API key"}
          </button>
        </div>
      </header>

      {error ? (
        <div className="error-bar" role="alert">
          <span>{error}</span>
          <button className="btn-subtle" type="button" onClick={() => setError("")} aria-label="Dismiss">
            ×
          </button>
        </div>
      ) : null}

      <main className="workspace">
        <section className="panel">
          <div className="prompt-wrap">
            <textarea
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  generate().catch(() => undefined);
                }
              }}
              placeholder="Describe the shot… (Ctrl+Enter to generate)"
            />
            {citations.length ? (
              <div className="chips">
                {citations.map((tag) => (
                  <button
                    key={tag}
                    className="chip"
                    type="button"
                    onClick={() => setPrompt((current) => `${current} ${tag}`.trim())}
                  >
                    + {tag}
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <p className="hint-line">{hint}</p>

          {mode !== "script" ? (
            <div className="media">
              <div
                className={`drop ${hot ? "hot" : ""}`}
                onDragOver={(event) => {
                  event.preventDefault();
                  setHot(true);
                }}
                onDragLeave={() => setHot(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setHot(false);
                  if (event.dataTransfer.files.length) addFiles(event.dataTransfer.files).catch((err) => setError(err.message));
                }}
                onClick={() => fileRef.current?.click()}
              >
                {mode === "frames"
                  ? "Drop first / last image here, or click to browse"
                  : "Drop images, videos, or audio here, or click to browse"}
                <input
                  ref={fileRef}
                  type="file"
                  hidden
                  multiple
                  accept={
                    mode === "frames"
                      ? "image/*"
                      : "image/*,video/mp4,video/quicktime,audio/mpeg,audio/wav,.mp3,.wav,.mp4,.mov"
                  }
                  onChange={(event) => {
                    if (event.target.files) addFiles(event.target.files).catch((err) => setError(err.message));
                    event.target.value = "";
                  }}
                />
              </div>

              <form className="url-row" onSubmit={addUrl}>
                <select value={urlKind} onChange={(event) => setUrlKind(event.target.value as MediaKind)}>
                  <option value="image">Image</option>
                  {mode !== "frames" ? (
                    <>
                      <option value="video">Video</option>
                      <option value="audio">Audio</option>
                      {provider === "dashscope" ? (
                        <>
                          <option value="file">File</option>
                          <option value="link">Link</option>
                        </>
                      ) : null}
                    </>
                  ) : null}
                </select>
                <input
                  value={urlValue}
                  onChange={(event) => setUrlValue(event.target.value)}
                  placeholder="Paste URL…"
                />
                <button className="btn" type="submit">
                  Add
                </button>
              </form>

              <div className="assets">
                {mode === "frames" ? (
                  <>
                    {firstFrame ? (
                      <AssetRow item={firstFrame} citation="First frame" onRemove={() => setFirstFrame(undefined)} />
                    ) : null}
                    {lastFrame ? (
                      <AssetRow item={lastFrame} citation="Last frame" onRemove={() => setLastFrame(undefined)} />
                    ) : null}
                  </>
                ) : (
                  (
                    [
                      ["Image", images, setImages],
                      ["Video", videos, setVideos],
                      ["Audio", audios, setAudios],
                      ["File", files, setFiles],
                      ["Link", links, setLinks],
                    ] as const
                  ).flatMap(([label, list, setter]) =>
                    list.map((item, index) => (
                      <AssetRow
                        key={`${label}-${item.id || item.url}-${index}`}
                        item={item}
                        citation={cite(label, index)}
                        onRemove={() => setter((current) => current.filter((_, i) => i !== index))}
                      />
                    )),
                  )
                )}
              </div>
            </div>
          ) : null}

          <div className="controls">
            <label className="control">
              <div className="control-head">
                <span>Duration</span>
                <strong>{durationLocked || autoDuration ? "Auto" : `${duration}s`}</strong>
              </div>
              <input
                type="range"
                min={meta.minDuration}
                max={meta.maxDuration}
                value={duration}
                disabled={durationLocked || autoDuration}
                onChange={(event) => setDuration(Number(event.target.value))}
              />
            </label>

            <label className="control">
              <div className="control-head">
                <span>Aspect ratio</span>
              </div>
              <select
                value={ratioLocked ? "adaptive" : ratio}
                disabled={ratioLocked}
                onChange={(event) => setRatio(event.target.value as Ratio)}
              >
                {meta.ratios.map((item) => (
                  <option key={item} value={item}>
                    {item}
                  </option>
                ))}
              </select>
            </label>

            <label className="control">
              <div className="control-head">
                <span>Resolution</span>
              </div>
              <select value={resolution} onChange={(event) => setResolution(event.target.value as Resolution)}>
                <option value="1080p">1080p</option>
                <option value="720p">720p</option>
                <option value="480p">480p</option>
              </select>
            </label>

            {meta.features.outputFormat ? (
              <label className="control">
                <div className="control-head">
                  <span>Format</span>
                </div>
                <select value={outputFormat} onChange={(event) => setOutputFormat(event.target.value as OutputFormat)}>
                  <option value="mp4">MP4</option>
                  <option value="mov">MOV</option>
                </select>
              </label>
            ) : null}
          </div>

          <div className="toggles">
            <label className="check">
              <input
                type="checkbox"
                checked={generateAudio}
                onChange={(event) => setGenerateAudio(event.target.checked)}
              />
              <span>Audio</span>
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={watermark}
                onChange={(event) => setWatermark(event.target.checked)}
              />
              <span>Watermark</span>
            </label>
            {meta.features.returnLastFrame ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={returnLastFrame}
                  onChange={(event) => setReturnLastFrame(event.target.checked)}
                />
                <span>Last frame</span>
              </label>
            ) : null}
            {meta.features.webSearch ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={webSearch}
                  onChange={(event) => setWebSearch(event.target.checked)}
                />
                <span>Web search</span>
              </label>
            ) : null}
            {meta.features.promptExtend ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={promptExtend}
                  onChange={(event) => setPromptExtend(event.target.checked)}
                />
                <span>Prompt extend</span>
              </label>
            ) : null}
            <label className="check">
              <input
                type="checkbox"
                checked={autoDuration || durationLocked}
                disabled={durationLocked}
                onChange={(event) => setAutoDuration(event.target.checked)}
              />
              <span>Auto length</span>
            </label>
          </div>

          <div className="composer-foot">
            <div className="price-note">
              {settings?.model || meta.label}
              {priceEstimate ? (
                <>
                  {" · "}
                  <b>{formatPriceRange(priceEstimate)}</b>
                </>
              ) : null}
            </div>
            <button
              className="btn btn-primary"
              type="button"
              disabled={busy || (needsPrompt && !prompt.trim())}
              onClick={() => generate()}
            >
              {busy ? "Starting…" : "Generate"}
            </button>
          </div>
        </section>

        <PreviewPanel
          active={active}
          webmBusy={webmBusy}
          playerRef={playerRef}
          onCancel={cancelActive}
          onWebm={downloadWebm}
          onExtend={extendActive}
          onLastFrame={chainLastFrame}
          onReusePrompt={reusePrompt}
        />
      </main>

      <HistorySection jobs={jobs} activeId={active?.id} onSelect={selectTake} />

      {settingsOpen ? (
        <div className="modal-backdrop" onClick={() => settings?.hasKey && setSettingsOpen(false)}>
          <form className="modal" onClick={(event) => event.stopPropagation()} onSubmit={saveSettings}>
            <h2>Settings</h2>
            <p>{sheetMeta.sheetCopy}</p>

            <div className="segmented" role="tablist" aria-label="Settings Provider">
              {PROVIDER_ORDER.map((id) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={sheetProvider === id}
                  className={`seg-btn ${sheetProvider === id ? "active" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => switchSheetProvider(id)}
                >
                  {PROVIDERS[id].label}
                </button>
              ))}
            </div>

            <label className="field">
              <span>API key</span>
              <input
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                placeholder={sheetConfig?.hasKey ? `Saved (…${sheetConfig.keyTail})` : sheetMeta.keyPlaceholder}
                type="password"
              />
            </label>

            <label className="field">
              <div className="field-head">
                <span>Base URL</span>
                {sheetMeta.baseUrlPresets ? (
                  <div className="presets">
                    {sheetMeta.baseUrlPresets.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        className={`preset ${baseUrl === preset.value ? "active" : ""}`}
                        onClick={() => setBaseUrl(preset.value)}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <input value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} />
            </label>

            <label className="field">
              <div className="field-head">
                <span>Model</span>
                {sheetMeta.modelPresets ? (
                  <div className="presets">
                    {sheetMeta.modelPresets.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`preset ${model === preset ? "active" : ""}`}
                        onClick={() => setModel(preset)}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <input value={model} onChange={(event) => setModel(event.target.value)} />
            </label>

            <label className="field">
              <div className="field-head">
                <span>Save folder</span>
                <button type="button" className="preset" onClick={() => setOutputsDir("")}>
                  Default
                </button>
              </div>
              <input
                value={outputsDir}
                onChange={(event) => setOutputsDir(event.target.value)}
                placeholder={settings?.outputsDirDefault || "data/outputs"}
              />
              <small>Leave empty for the built-in folder.</small>
            </label>

            <div className="modal-foot">
              {settings?.hasKey ? (
                <button className="btn" type="button" onClick={() => setSettingsOpen(false)}>
                  Close
                </button>
              ) : null}
              <button className="btn btn-primary" type="submit">
                Save
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
