import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import {
    DEFAULT_SEARCH_PROVIDER,
    isRecord,
    SEARCH_BACKENDS,
    SEARCH_PROVIDERS,
    type ActiveModelRef,
    type WebSearchBackend,
    type WebSearchProvider,
} from "./types.ts";

export const PI_WEB_PROVIDER_ENV = "PI_WEB_SEARCH_PROVIDER";
export const PI_WEB_CONFIG_FILE = "pi-web.json";

export interface PiWebConfig {
    searchProvider?: WebSearchProvider;
    notifyAfterEmptyResults?: number;
}

export function piWebConfigPath(): string {
    return join(getAgentDir(), PI_WEB_CONFIG_FILE);
}

export function readPiWebConfig(filePath: string = piWebConfigPath()): PiWebConfig {
    if (!existsSync(filePath)) return {};

    let raw: unknown;
    try {
        raw = JSON.parse(readFileSync(filePath, "utf-8"));
    } catch (error) {
        throw new Error(
            `pi-web config at ${filePath} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
    }
    if (!isRecord(raw)) {
        throw new Error(`pi-web config at ${filePath} must be a JSON object`);
    }

    const config: PiWebConfig = {};
    if (raw.searchProvider !== undefined) {
        config.searchProvider = parseProvider(raw.searchProvider, filePath);
    }
    if (raw.notifyAfterEmptyResults !== undefined) {
        config.notifyAfterEmptyResults = parseThreshold(raw.notifyAfterEmptyResults, filePath);
    }
    return config;
}

export function resolveSearchProvider(
    fileValue?: string,
    envValue?: string,
): WebSearchProvider {
    const envSelection = parseSelection(envValue);
    if (envSelection) return envSelection;
    return parseSelection(fileValue) ?? DEFAULT_SEARCH_PROVIDER;
}

export interface EmptyStreak {
    /** Record a search that produced nothing usable; true when the advice threshold was crossed. */
    recordEmpty(threshold: number): boolean;
    recordSuccess(): void;
    reset(): void;
}

export function createEmptyStreak(): EmptyStreak {
    let count = 0;
    let notified = false;

    return {
        recordEmpty(threshold) {
            if (!Number.isInteger(threshold) || threshold < 1) return false;
            count += 1;
            if (count < threshold || notified) return false;
            notified = true;
            return true;
        },
        recordSuccess() {
            count = 0;
            notified = false;
        },
        reset() {
            count = 0;
            notified = false;
        },
    };
}

const GEMINI_MODEL_PATTERN = /gemini/i;
const SUPPORTED_GEMINI_APIS_BY_PROVIDER = new Map([
    ["google-oauth-v2", "google-code-assist"],
    ["google", "google-generative-ai"],
]);

export function isWhitelistedGeminiModel(
    model?: ActiveModelRef | null,
): model is ActiveModelRef & { id: string; provider: string; api: string } {
    if (!model?.id || !model.provider || !model.api) return false;
    return (
        GEMINI_MODEL_PATTERN.test(model.id) &&
        SUPPORTED_GEMINI_APIS_BY_PROVIDER.get(model.provider) === model.api
    );
}

const META_PROVIDER_PATTERN = /meta/i;
const META_RESPONSES_API = "openai-responses";

export function isMetaModel(
    model?: ActiveModelRef | null,
): model is ActiveModelRef & { id: string; provider: string; api: string } {
    return Boolean(model?.id?.trim()) && META_PROVIDER_PATTERN.test(model?.provider ?? "") && model?.api === META_RESPONSES_API;
}

export interface ChooseSearchProviderInput {
    envValue?: string;
    fileValue?: string;
    activeModel?: ActiveModelRef | null;
}

export function chooseSearchProvider(input: ChooseSearchProviderInput): WebSearchBackend {
    const envSelection = parseSelection(input.envValue);
    const fileSelection = parseSelection(input.fileValue);
    const primary = envSelection ?? fileSelection;
    if (isDedicatedProvider(primary)) return primary;
    if (isWhitelistedGeminiModel(input.activeModel)) return SEARCH_BACKENDS.GEMINI;
    if (isMetaModel(input.activeModel)) return SEARCH_BACKENDS.META;
    // Primary was auto/unset, so any dedicated value here came from the other
    // setting source and acts as the fallback for a model with no native backend.
    if (isDedicatedProvider(fileSelection)) return fileSelection;
    if (isDedicatedProvider(envSelection)) return envSelection;
    return SEARCH_PROVIDERS.DDGR;
}

function matchProvider(value: string): WebSearchProvider | undefined {
    const normalized = value.trim().toLowerCase();
    switch (normalized) {
        case SEARCH_PROVIDERS.DDGR:
            return SEARCH_PROVIDERS.DDGR;
        case SEARCH_PROVIDERS.DEEPSEEK:
            return SEARCH_PROVIDERS.DEEPSEEK;
        case SEARCH_PROVIDERS.AUTO:
            return SEARCH_PROVIDERS.AUTO;
        default:
            return undefined;
    }
}

function parseSelection(value: string | undefined): WebSearchProvider | undefined {
    if (!value?.trim()) return undefined;
    const provider = matchProvider(value);
    if (!provider) {
        throw new Error(`unknown web_search provider "${value.trim()}"; use one of: ${Object.values(SEARCH_PROVIDERS).join(", ")}`);
    }
    return provider;
}

function isDedicatedProvider(value: WebSearchProvider | undefined): value is typeof SEARCH_PROVIDERS.DDGR | typeof SEARCH_PROVIDERS.DEEPSEEK {
    return value === SEARCH_PROVIDERS.DDGR || value === SEARCH_PROVIDERS.DEEPSEEK;
}

function parseProvider(value: unknown, filePath: string): WebSearchProvider {
    if (typeof value !== "string") {
        throw new Error(`pi-web config at ${filePath}: searchProvider must be a string`);
    }
    const provider = matchProvider(value);
    if (!provider) {
        throw new Error(
            `pi-web config at ${filePath}: unknown searchProvider "${value}"; use one of: ${Object.values(SEARCH_PROVIDERS).join(", ")}`,
        );
    }
    return provider;
}

function parseThreshold(value: unknown, filePath: string): number {
    if (!Number.isInteger(value) || Number(value) < 0) {
        throw new Error(`pi-web config at ${filePath}: notifyAfterEmptyResults must be a non-negative integer`);
    }
    return Number(value);
}
