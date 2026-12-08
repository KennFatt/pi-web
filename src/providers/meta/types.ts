import type { ActiveModelRef } from "../../types.ts";

export const META_FALLBACK_BASE_URL = "https://api.meta.ai/v1";
export const META_REASONING_EFFORT = "minimal" as const;
export const META_RESPONSES_API = "openai-responses" as const;

export type MetaActiveModel = ActiveModelRef & {
    id: string;
    provider: string;
    api: string;
};

export interface MetaResolvedAuth {
    ok: true;
    apiKey?: string;
    headers?: Record<string, string>;
}

export interface MetaAuthFailure {
    ok: false;
    error: string;
}

export type MetaAuthResult = MetaResolvedAuth | MetaAuthFailure;

export interface MetaModelRegistry {
    getApiKeyAndHeaders(model: MetaActiveModel): Promise<MetaAuthResult>;
}

export interface MetaSearchDeps {
    fetchImpl?: typeof fetch;
    activeModel?: MetaActiveModel;
    modelRegistry?: MetaModelRegistry;
}

export interface MetaPreparedRequest {
    endpoint: string;
    body: unknown;
    headers: Record<string, string>;
}
