import type { Resolution } from "./types";

export type PriceEstimate = {
  adaptive: boolean;
  cost: { min: number; max: number };
};

export type PriceInput = {
  model?: string;
  resolution: Resolution;
  duration: number;
  minDuration?: number;
  maxDuration?: number;
  inputSeconds?: number;
  baseUrl?: string;
};

const SEEDANCE_USD: Record<string, Partial<Record<Resolution, { tps: number; text: number; video: number }>>> = {
  "2.5": {
    "480p": { tps: 9_600, text: 10.7, video: 6.4 },
    "720p": { tps: 21_600, text: 10.7, video: 6.4 },
    "1080p": { tps: 48_600, text: 11.7, video: 7.0 },
  },
  "2.0": {
    "480p": { tps: 10_000, text: 7.0, video: 4.3 },
    "720p": { tps: 21_600, text: 7.0, video: 4.3 },
    "1080p": { tps: 48_600, text: 7.7, video: 4.7 },
  },
  "2.0-fast": {
    "480p": { tps: 10_000, text: 5.6, video: 3.3 },
    "720p": { tps: 21_600, text: 5.6, video: 3.3 },
  },
  "2.0-mini": {
    "480p": { tps: 10_000, text: 3.5, video: 2.1 },
    "720p": { tps: 21_600, text: 3.5, video: 2.1 },
  },
};

const WAN_USD = {
  base: {
    intl: { "480p": 0.05, "720p": 0.1, "1080p": 0.2 },
    cn: { "480p": 0.041256, "720p": 0.082513, "1080p": 0.165025 },
  },
  prime: {
    intl: { "480p": 0.068, "720p": 0.14, "1080p": 0.28 },
    cn: { "480p": 0.0636, "720p": 0.127199, "1080p": 0.254399 },
  },
  happyPrimeIn: {
    intl: { "480p": 0.0408, "720p": 0.084, "1080p": 0.168 },
    cn: { "480p": 0.03816, "720p": 0.076319, "1080p": 0.152639 },
  },
} as const;

function isIntlHost(baseUrl?: string) {
  const url = (baseUrl || "").toLowerCase();
  return url.includes("intl") || url.includes("singapore") || url.includes("ap-southeast") || url.includes("qwencloud");
}

function fmtUsd(value: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }).format(value);
}

export function estimatePrice(input: PriceInput): PriceEstimate | undefined {
  const id = (input.model || "").trim().toLowerCase();
  const adaptive = input.duration < 0;
  const inSec = Math.max(input.inputSeconds ?? 0, 0);

  if (/(seedance|sd)/.test(id)) {
    const key = /2[-_. ]?0[-_. ]?fast/.test(id)
      ? "2.0-fast"
      : /2[-_. ]?0[-_. ]?mini/.test(id)
        ? "2.0-mini"
        : /2[-_. ]?5/.test(id)
          ? "2.5"
          : /2[-_. ]?0/.test(id)
            ? "2.0"
            : "";
    const tier = SEEDANCE_USD[key]?.[input.resolution];
    if (!tier) return undefined;
    const min = adaptive ? input.minDuration ?? 4 : input.duration;
    const max = adaptive ? input.maxDuration ?? 30 : input.duration;
    const calc = (out: number) => {
      const billable = inSec > 0 ? out + Math.max(inSec, 4) : out;
      return (Math.ceil(billable * tier.tps) / 1_000_000) * (inSec > 0 ? tier.video : tier.text);
    };
    return { adaptive, cost: { min: calc(min), max: calc(max) } };
  }

  const isHappy = id.includes("happywan");
  const isWan3 = /(^|[^a-z0-9])wan[-_.]?3(?!\d)/.test(id);
  if (!isHappy && !isWan3) return undefined;

  const region = isIntlHost(input.baseUrl) ? "intl" : "cn";
  const prime = id.includes("prime");
  const outRate = (prime ? WAN_USD.prime : WAN_USD.base)[region][input.resolution];
  const inRate = isHappy && prime ? WAN_USD.happyPrimeIn[region][input.resolution] : outRate;
  const min = adaptive ? input.minDuration ?? 2 : input.duration;
  const max = adaptive ? input.maxDuration ?? (isHappy ? 45 : 30) : input.duration;
  return {
    adaptive,
    cost: { min: inSec * inRate + min * outRate, max: inSec * inRate + max * outRate },
  };
}

export function formatPriceRange(estimate: PriceEstimate): string {
  if (!estimate.adaptive) return fmtUsd(estimate.cost.max);
  return `${fmtUsd(estimate.cost.min)} – ${fmtUsd(estimate.cost.max)}`;
}
