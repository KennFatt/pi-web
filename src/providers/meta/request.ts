import type { NormalizedWebSearchInput } from "../../types.ts";
import {
    META_FALLBACK_BASE_URL,
    META_REASONING_EFFORT,
    type MetaActiveModel,
    type MetaPreparedRequest,
    type MetaResolvedAuth,
} from "./types.ts";

function trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/, "");
}

function resolveBaseUrl(value: string | undefined, fallback: string): string {
    const trimmed = trimTrailingSlash(value?.trim() ?? "");
    return trimmed || fallback;
}

function forwardedHeaders(
    headers: Record<string, string> | undefined,
    excluded: string[],
): Record<string, string> {
    const lowerExcluded = new Set(excluded.map((name) => name.toLowerCase()));
    return Object.fromEntries(
        Object.entries(headers ?? {}).filter(([name]) => !lowerExcluded.has(name.toLowerCase())),
    );
}

export function buildMetaRequest(
    input: NormalizedWebSearchInput,
    model: MetaActiveModel,
    auth: MetaResolvedAuth,
): MetaPreparedRequest {
    const baseUrl = resolveBaseUrl(model.baseUrl, META_FALLBACK_BASE_URL);
    return {
        endpoint: `${baseUrl}/responses`,
        body: {
            model: model.id,
            input: input.query,
            tools: [{ type: "web_search" }],
            include: ["web_search_call.results"],
            reasoning: { effort: META_REASONING_EFFORT },
        },
        headers: {
            ...forwardedHeaders(auth.headers, ["authorization", "content-type", "accept"]),
            authorization: `Bearer ${auth.apiKey ?? ""}`,
            "content-type": "application/json",
            accept: "application/json",
        },
    };
}
