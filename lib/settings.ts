import fs from "node:fs";
import path from "node:path";
import { OUTPUTS_DIR, SETTINGS_FILE, ensureDataDirs } from "./paths";
import type { Provider, ProviderConfig, PublicProviderConfig, PublicSettings, Settings } from "./types";

export const PROVIDER_DEFAULTS: Record<Provider, ProviderConfig> = {
  ark: {
    apiKey: "",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "doubao-seedance-2-5-260628",
  },
  dashscope: {
    apiKey: "",
    baseUrl: "https://dashscope-intl.aliyuncs.com",
    model: "wan3.0-video",
  },
  happywan: {
    apiKey: "",
    baseUrl: "https://dashscope-intl.aliyuncs.com",
    model: "happywan",
  },
};

const ALL_PROVIDERS: Provider[] = ["ark", "dashscope", "happywan"];

type SettingsFile = {
  provider?: Provider;
  outputsDir?: string;
  providers?: Partial<Record<Provider, Partial<ProviderConfig>>>;
};

function isProvider(value: unknown): value is Provider {
  return value === "ark" || value === "dashscope" || value === "happywan";
}

function envConfig(provider: Provider): Partial<ProviderConfig> {
  if (provider === "happywan") {
    return {
      apiKey: process.env.HAPPYWAN_API_KEY || process.env.DASHSCOPE_API_KEY || "",
      baseUrl: process.env.HAPPYWAN_BASE_URL || process.env.DASHSCOPE_BASE_URL || "",
      model: process.env.HAPPYWAN_MODEL || "",
    };
  }
  if (provider === "dashscope") {
    return {
      apiKey: process.env.DASHSCOPE_API_KEY || "",
      baseUrl: process.env.DASHSCOPE_BASE_URL || "",
      model: process.env.DASHSCOPE_MODEL || "",
    };
  }
  return {
    apiKey: process.env.ARK_API_KEY || "",
    baseUrl: process.env.ARK_BASE_URL || "",
    model: process.env.ARK_MODEL || "",
  };
}

function readFile(): SettingsFile {
  try {
    if (!fs.existsSync(SETTINGS_FILE)) return {};
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8")) as SettingsFile;
  } catch {
    return {};
  }
}

export function getProviderConfig(provider: Provider): ProviderConfig {
  const file = readFile();
  const stored = file.providers?.[provider] || {};
  const env = envConfig(provider);
  const defaults = PROVIDER_DEFAULTS[provider];
  return {
    apiKey: (stored.apiKey ?? env.apiKey ?? "").trim(),
    baseUrl: (stored.baseUrl || env.baseUrl || defaults.baseUrl).replace(/\/$/, ""),
    model: (stored.model || env.model || defaults.model).trim(),
  };
}

function readProvider(): Provider {
  const file = readFile();
  if (isProvider(file.provider)) return file.provider;
  if (isProvider(process.env.PROVIDER)) return process.env.PROVIDER;
  return "ark";
}

export function getSettings(): Settings {
  const provider = readProvider();
  return { provider, ...getProviderConfig(provider) };
}

export function getOutputsDir(): string {
  const raw = (readFile().outputsDir || "").trim();
  return raw ? path.resolve(raw) : OUTPUTS_DIR;
}

function toPublic(config: ProviderConfig): PublicProviderConfig {
  return {
    hasKey: Boolean(config.apiKey),
    keyTail: config.apiKey ? config.apiKey.slice(-4) : "",
    baseUrl: config.baseUrl,
    model: config.model,
  };
}

export function toPublicSettings(settings: Settings): PublicSettings {
  const providers = {} as Record<Provider, PublicProviderConfig>;
  for (const id of ALL_PROVIDERS) {
    providers[id] = toPublic(id === settings.provider ? settings : getProviderConfig(id));
  }
  return {
    provider: settings.provider,
    ...toPublic(settings),
    providers,
    outputsDir: getOutputsDir(),
    outputsDirDefault: OUTPUTS_DIR,
  };
}

export function saveSettings(next: {
  provider?: Provider;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  outputsDir?: string;
}) {
  ensureDataDirs();
  const file = readFile();
  const provider = isProvider(next.provider) ? next.provider : readProvider();
  const slots: Record<Provider, ProviderConfig> = {
    ark: getProviderConfig("ark"),
    dashscope: getProviderConfig("dashscope"),
    happywan: getProviderConfig("happywan"),
  };

  const target = slots[provider];
  if (next.apiKey !== undefined && next.apiKey.trim()) target.apiKey = next.apiKey.trim();
  if (next.baseUrl) target.baseUrl = next.baseUrl.trim().replace(/\/$/, "");
  if (next.model) target.model = next.model.trim();
  if (!target.baseUrl) target.baseUrl = PROVIDER_DEFAULTS[provider].baseUrl;
  if (!target.model) target.model = PROVIDER_DEFAULTS[provider].model;

  const payload: SettingsFile & { providers: Record<Provider, ProviderConfig> } = {
    provider,
    outputsDir:
      next.outputsDir !== undefined
        ? next.outputsDir.trim()
          ? path.resolve(next.outputsDir.trim())
          : ""
        : file.outputsDir || "",
    providers: slots,
  };
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(payload, null, 2));

  return toPublicSettings({ provider, ...slots[provider] });
}
