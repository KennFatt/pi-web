import {
    isRecord,
    SEARCH_BACKENDS,
    type NormalizedWebSearchInput,
    type WebSearchDetails,
} from "../../types.ts";
import { parseMetaResponse } from "./parse.ts";
import { buildMetaRequest } from "./request.ts";
import { META_RESPONSES_API, type MetaSearchDeps } from "./types.ts";

const META_PROVIDER_PATTERN = /meta/i;

export async function runMetaSearch(
    input: NormalizedWebSearchInput,
    signal?: AbortSignal,
    deps: MetaSearchDeps = {},
): Promise<WebSearchDetails> {
    const model = deps.activeModel;
    if (
        !model?.id?.trim() ||
        !model.provider ||
        !META_PROVIDER_PATTERN.test(model.provider) ||
        model.api !== META_RESPONSES_API
    ) {
        throw new Error("meta search requires an active meta model on the openai-responses API");
    }
    if (!deps.modelRegistry) {
        throw credentialError(model.provider);
    }

    const auth = await deps.modelRegistry.getApiKeyAndHeaders(model);
    if (!auth.ok) throw credentialError(model.provider, auth.error);
    if (!auth.apiKey?.trim()) throw credentialError(model.provider);

    const request = buildMetaRequest(input, model, auth);
    const timeoutSignal = AbortSignal.timeout(input.timeoutMs);
    const requestSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    const fetchImpl = deps.fetchImpl ?? fetch;

    let response: Response;
    try {
        response = await fetchImpl(request.endpoint, {
            method: "POST",
            redirect: "error",
            headers: request.headers,
            body: JSON.stringify(request.body),
            signal: requestSignal,
        });
    } catch (error) {
        throw transportError(error, input.timeoutMs, signal, timeoutSignal);
    }

    if (!response.ok) {
        throw new Error(
            `meta search failed (HTTP ${response.status})${await readErrorDetail(response)}${httpHint(response.status, model.provider)}`,
        );
    }

    let payload: unknown;
    try {
        payload = await response.json();
    } catch (error) {
        if (signal?.aborted === true) throw error;
        if (timeoutSignal.aborted) throw transportError(error, input.timeoutMs, signal, timeoutSignal);
        throw new Error("meta search returned an unreadable response body", { cause: error });
    }

    const parsed = parseMetaResponse(payload, input.maxResults);
    const details: WebSearchDetails = {
        query: input.query,
        provider: SEARCH_BACKENDS.META,
        endpoint: request.endpoint,
        results: parsed.results,
    };
    if (parsed.answer) details.answer = parsed.answer;
    return details;
}

function credentialError(provider: string, detail?: string): Error {
    const suffix = detail ? `: ${detail}` : "";
    return new Error(
        `meta search requires credentials for ${provider}${suffix}; set META_API_KEY and restart Pi, or run /login again`,
    );
}

function transportError(
    error: unknown,
    timeoutMs: number,
    callerSignal: AbortSignal | undefined,
    timeoutSignal: AbortSignal,
): Error {
    if (callerSignal?.aborted === true) {
        return error instanceof Error ? error : new Error(String(error));
    }
    if (timeoutSignal.aborted) {
        return new Error(`meta search timed out after ${timeoutMs}ms`, { cause: error });
    }
    return new Error(`meta search request failed: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
    });
}

async function readErrorDetail(response: Response): Promise<string> {
    try {
        const payload: unknown = await response.json();
        if (!isRecord(payload)) return "";
        const detail = typeof payload.error === "string"
            ? payload.error
            : isRecord(payload.error) && typeof payload.error.message === "string"
                ? payload.error.message
                : typeof payload.message === "string"
                    ? payload.message
                    : undefined;
        return detail && detail.trim() ? `: ${detail.trim()}` : "";
    } catch {
        return "";
    }
}

function httpHint(status: number, provider: string): string {
    if (status === 401 || status === 403) return `; check credentials for ${provider}`;
    if (status === 429) return "; rate limit or quota exceeded, retry shortly or switch providers via PI_WEB_SEARCH_PROVIDER";
    if (status === 400 || status === 404) return "; request rejected (unsupported model or effort), check the model or switch providers via PI_WEB_SEARCH_PROVIDER";
    if (status >= 500) return "; server error, retry later";
    return "";
}
