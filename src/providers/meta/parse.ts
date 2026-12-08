import { boundedExcerpt } from "../../truncate.ts";
import { isRecord, type WebSearchResult } from "../../types.ts";

export interface MetaParsedResponse {
    answer?: string;
    results: WebSearchResult[];
}

export function parseMetaResponse(payload: unknown, maxResults: number): MetaParsedResponse {
    if (!isRecord(payload) || !Array.isArray(payload.output)) {
        throw new Error("meta search returned an unexpected response body");
    }

    const answerMessage = findAnswerMessage(payload.output);
    const answer = answerMessage ? extractText(answerMessage) : "";
    const trimmedAnswer = answer.trim();

    let results = mapSearchCallResults(payload.output, maxResults);
    if (results.length === 0 && answerMessage) {
        results = mapAnnotationResults(answerMessage, maxResults);
    }

    const parsed: MetaParsedResponse = { results };
    if (trimmedAnswer) {
        parsed.answer = boundedExcerpt(trimmedAnswer);
    }
    return parsed;
}

function findAnswerMessage(output: unknown[]): Record<string, unknown> | undefined {
    let answerMessage: Record<string, unknown> | undefined;
    for (const item of output) {
        if (!isRecord(item)) continue;
        if (typeof item.type === "string" && item.type !== "message") continue;
        if (item.phase === "commentary") continue;
        if (!Array.isArray(item.content)) continue;
        answerMessage = item;
    }
    return answerMessage;
}

function extractText(message: Record<string, unknown>): string {
    if (!Array.isArray(message.content)) return "";
    const texts: string[] = [];
    for (const block of message.content) {
        if (!isRecord(block)) continue;
        if (typeof block.type === "string" && block.type !== "output_text") continue;
        if (typeof block.text === "string") texts.push(block.text);
    }
    return texts.join("");
}

function mapSearchCallResults(output: unknown[], maxResults: number): WebSearchResult[] {
    const results: WebSearchResult[] = [];
    const seenUrls = new Set<string>();
    for (const item of output) {
        if (!isRecord(item) || item.type !== "web_search_call") continue;
        if (!Array.isArray(item.results)) continue;
        for (const entry of item.results) {
            if (!isRecord(entry)) continue;
            const url = typeof entry.url === "string" ? entry.url.trim() : "";
            if (!url || seenUrls.has(url)) continue;
            seenUrls.add(url);
            const title = typeof entry.title === "string" && entry.title.trim()
                ? entry.title.trim()
                : url;
            const snippet = typeof entry.snippet === "string" ? entry.snippet.trim() : "";
            results.push({ rank: results.length + 1, title, url, snippet });
            if (results.length >= maxResults) return results;
        }
    }
    return results;
}

function mapAnnotationResults(message: Record<string, unknown>, maxResults: number): WebSearchResult[] {
    const results: WebSearchResult[] = [];
    const seenUrls = new Set<string>();
    if (!Array.isArray(message.content)) return results;
    for (const block of message.content) {
        if (!isRecord(block) || !Array.isArray(block.annotations)) continue;
        for (const annotation of block.annotations) {
            if (!isRecord(annotation)) continue;
            if (typeof annotation.type === "string" && annotation.type !== "url_citation") continue;
            const url = typeof annotation.url === "string" ? annotation.url.trim() : "";
            if (!url || seenUrls.has(url)) continue;
            seenUrls.add(url);
            const title = typeof annotation.title === "string" && annotation.title.trim()
                ? annotation.title.trim()
                : url;
            results.push({ rank: results.length + 1, title, url, snippet: "" });
            if (results.length >= maxResults) return results;
        }
    }
    return results;
}
