import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { activityMonitor } from "./activity.js";
import type { ExtractedContent } from "./extract.js";

const EXA_ANSWER_URL = "https://api.exa.ai/answer";
const EXA_SEARCH_URL = "https://api.exa.ai/search";
const EXA_MCP_URL = "https://mcp.exa.ai/mcp";
const CONFIG_PATH = join(homedir(), ".pi", "web-search.json");

interface WebSearchConfig {
	exaApiKey?: unknown;
}

interface ExaAnswerResponse {
	answer?: string;
	citations?: Array<{
		url?: string;
		title?: string;
		text?: string;
		publishedDate?: string;
	}>;
}

interface ExaSearchResponse {
	results?: Array<{
		title?: string;
		url?: string;
		publishedDate?: string;
		author?: string;
		text?: string;
		highlights?: unknown;
		highlightScores?: number[];
	}>;
}

interface ExaMcpRpcResponse {
	result?: {
		content?: Array<{ type?: string; text?: string }>;
		isError?: boolean;
	};
	error?: {
		code?: number;
		message?: string;
	};
}

interface SearchResult {
	title: string;
	url: string;
	snippet: string;
}

export interface SearchResponse {
	answer: string;
	results: SearchResult[];
	inlineContent?: ExtractedContent[];
}

export interface ExaSearchOptions {
	numResults?: number;
	recencyFilter?: "day" | "week" | "month" | "year";
	domainFilter?: string[];
	includeContent?: boolean;
	signal?: AbortSignal;
}

let cachedConfig: WebSearchConfig | null = null;

function loadConfig(): WebSearchConfig {
	if (cachedConfig) return cachedConfig;
	if (!existsSync(CONFIG_PATH)) {
		cachedConfig = {};
		return cachedConfig;
	}
	const raw = readFileSync(CONFIG_PATH, "utf-8");
	try {
		cachedConfig = JSON.parse(raw) as WebSearchConfig;
		return cachedConfig;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Failed to parse ${CONFIG_PATH}: ${message}`);
	}
}

function normalizeApiKey(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const normalized = value.trim();
	return normalized.length > 0 ? normalized : null;
}

function getApiKey(): string | null {
	return (
		normalizeApiKey(process.env.EXA_API_KEY) ??
		normalizeApiKey(loadConfig().exaApiKey)
	);
}

function requestSignal(signal?: AbortSignal): AbortSignal {
	const timeout = AbortSignal.timeout(60000);
	return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function recencyToStartDate(filter: string): string {
	const now = new Date();
	const offsets: Record<string, number> = {
		day: 1,
		week: 7,
		month: 30,
		year: 365,
	};
	const days = offsets[filter] ?? 0;
	return new Date(now.getTime() - days * 86400000).toISOString();
}

function mapDomainFilter(domainFilter: string[] | undefined): {
	includeDomains?: string[];
	excludeDomains?: string[];
} {
	if (!domainFilter?.length) return {};
	const includeDomains = domainFilter
		.filter((domain) => !domain.startsWith("-") && domain.trim().length > 0)
		.map((domain) => domain.trim());
	const excludeDomains = domainFilter
		.filter((domain) => domain.startsWith("-"))
		.map((domain) => domain.slice(1).trim())
		.filter(Boolean);
	return {
		...(includeDomains.length > 0 ? { includeDomains } : {}),
		...(excludeDomains.length > 0 ? { excludeDomains } : {}),
	};
}

function normalizeHighlights(value: unknown): string[] {
	if (!Array.isArray(value)) return [];
	return value.filter(
		(item): item is string =>
			typeof item === "string" && item.trim().length > 0,
	);
}

function mapResults(
	results: ExaSearchResponse["results"] | ExaAnswerResponse["citations"],
): SearchResult[] {
	if (!Array.isArray(results)) return [];
	const mapped: SearchResult[] = [];
	for (let index = 0; index < results.length; index++) {
		const item = results[index];
		if (!item?.url) continue;
		mapped.push({
			title: item.title || `Source ${index + 1}`,
			url: item.url,
			snippet:
				typeof item.text === "string" ? item.text.slice(0, 240).trim() : "",
		});
	}
	return mapped;
}

function buildAnswerFromSearchResults(
	results: ExaSearchResponse["results"],
): string {
	if (!results?.length) return "";
	const parts: string[] = [];
	for (let index = 0; index < results.length; index++) {
		const item = results[index];
		if (!item?.url) continue;
		const highlights = normalizeHighlights(item.highlights);
		const content =
			highlights.length > 0
				? highlights.join(" ")
				: typeof item.text === "string"
					? item.text.trim().slice(0, 1000)
					: "";
		if (!content) continue;
		const sourceTitle = item.title || `Source ${index + 1}`;
		parts.push(`${content}\nSource: ${sourceTitle} (${item.url})`);
	}
	return parts.join("\n\n");
}

function mapInlineContent(
	results: ExaSearchResponse["results"],
): ExtractedContent[] {
	if (!results?.length) return [];
	return results
		.filter(
			(
				result,
			): result is NonNullable<ExaSearchResponse["results"]>[number] & {
				url: string;
				text: string;
			} =>
				!!result?.url &&
				typeof result.text === "string" &&
				result.text.length > 0,
		)
		.map((result) => ({
			url: result.url,
			title: result.title || "",
			content: result.text,
			error: null,
		}));
}

export async function callExaMcp(
	toolName: string,
	args: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<string> {
	const response = await fetch(EXA_MCP_URL, {
		method: "POST",
		headers: {
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: {
				name: toolName,
				arguments: args,
			},
		}),
		signal: requestSignal(signal),
	});
	if (!response.ok) {
		const errorText = await response.text();
		throw new Error(
			`Exa MCP error ${response.status}: ${errorText.slice(0, 300)}`,
		);
	}

	const body = await response.text();
	const dataLines = body.split("\n").filter((line) => line.startsWith("data:"));
	let parsed: ExaMcpRpcResponse | null = null;
	for (const line of dataLines) {
		const payload = line.slice(5).trim();
		if (!payload) continue;
		try {
			const candidate = JSON.parse(payload) as ExaMcpRpcResponse;
			if (candidate?.result || candidate?.error) {
				parsed = candidate;
				break;
			}
		} catch {
			// keep scanning
		}
	}
	if (!parsed) {
		try {
			const candidate = JSON.parse(body) as ExaMcpRpcResponse;
			if (candidate?.result || candidate?.error) parsed = candidate;
		} catch {
			// ignore non-json body
		}
	}
	if (!parsed) {
		throw new Error("Exa MCP returned an empty response");
	}
	if (parsed.error) {
		const code =
			typeof parsed.error.code === "number" ? ` ${parsed.error.code}` : "";
		throw new Error(
			`Exa MCP error${code}: ${parsed.error.message || "Unknown error"}`,
		);
	}
	if (parsed.result?.isError) {
		const message = parsed.result.content
			?.find((item) => item.type === "text" && typeof item.text === "string")
			?.text?.trim();
		throw new Error(message || "Exa MCP returned an error");
	}
	const text = parsed.result?.content?.find(
		(item) =>
			item.type === "text" &&
			typeof item.text === "string" &&
			item.text.trim().length > 0,
	)?.text;
	if (!text) {
		throw new Error("Exa MCP returned empty content");
	}
	return text;
}

type McpParsedResult = { title: string; url: string; content: string };

function parseMcpResults(text: string): McpParsedResult[] | null {
	const blocks = text
		.split(/(?=^Title: )/m)
		.filter((block) => block.trim().length > 0);
	const parsed = blocks
		.map((block) => {
			const title = block.match(/^Title: (.+)/m)?.[1]?.trim() ?? "";
			const url = block.match(/^URL: (.+)/m)?.[1]?.trim() ?? "";
			let content = "";
			const textStart = block.indexOf("\nText: ");
			if (textStart >= 0) {
				content = block.slice(textStart + 7).trim();
			} else {
				const highlightsMatch = block.match(/\nHighlights:\s*\n/);
				if (highlightsMatch?.index != null) {
					content = block
						.slice(highlightsMatch.index + highlightsMatch[0].length)
						.trim();
				}
			}
			return { title, url, content: content.replace(/\n---\s*$/, "").trim() };
		})
		.filter((result) => result.url.length > 0);
	return parsed.length > 0 ? parsed : null;
}

function buildAnswerFromMcpResults(results: McpParsedResult[]): string {
	const parts: string[] = [];
	for (let index = 0; index < results.length; index++) {
		const result = results[index]!;
		const snippet = result.content.replace(/\s+/g, " ").trim().slice(0, 500);
		if (!snippet) continue;
		parts.push(
			`${snippet}\nSource: ${result.title || `Source ${index + 1}`} (${result.url})`,
		);
	}
	return parts.join("\n\n");
}

function mapMcpInlineContent(results: McpParsedResult[]): ExtractedContent[] {
	return results
		.filter((result) => result.content.length > 0)
		.map((result) => ({
			url: result.url,
			title: result.title,
			content: result.content,
			error: null,
		}));
}

function buildMcpQuery(query: string, options: ExaSearchOptions): string {
	const parts = [query];
	if (options.domainFilter?.length) {
		for (const domain of options.domainFilter) {
			parts.push(
				domain.startsWith("-") ? `-site:${domain.slice(1)}` : `site:${domain}`,
			);
		}
	}
	if (options.recencyFilter) {
		const now = new Date();
		switch (options.recencyFilter) {
			case "day":
				parts.push("past 24 hours");
				break;
			case "week":
				parts.push("past week");
				break;
			case "month":
				parts.push(
					`${now.toLocaleString("en", { month: "long" })} ${now.getFullYear()}`,
				);
				break;
			case "year":
				parts.push(String(now.getFullYear()));
				break;
		}
	}
	return parts.join(" ");
}

async function searchWithExaMcp(
	query: string,
	options: ExaSearchOptions = {},
): Promise<SearchResponse | null> {
	const enrichedQuery = buildMcpQuery(query, options);
	const activityId = activityMonitor.logStart({
		type: "api",
		query: enrichedQuery,
	});
	try {
		const text = await callExaMcp(
			"web_search_exa",
			{
				query: enrichedQuery,
				numResults: options.numResults ?? 5,
				livecrawl: "fallback",
				type: "auto",
				contextMaxCharacters: options.includeContent ? 50000 : 3000,
			},
			options.signal,
		);
		activityMonitor.logComplete(activityId, 200);
		const parsedResults = parseMcpResults(text);
		if (!parsedResults) return null;
		const response: SearchResponse = {
			answer: buildAnswerFromMcpResults(parsedResults),
			results: parsedResults.map((result, index) => ({
				title: result.title || `Source ${index + 1}`,
				url: result.url,
				snippet: result.content.slice(0, 240).replace(/\s+/g, " ").trim(),
			})),
		};
		if (options.includeContent) {
			const inlineContent = mapMcpInlineContent(parsedResults);
			if (inlineContent.length > 0) response.inlineContent = inlineContent;
		}
		return response;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (message.toLowerCase().includes("abort")) {
			activityMonitor.logComplete(activityId, 0);
		} else {
			activityMonitor.logError(activityId, message);
		}
		throw error;
	}
}

export async function searchWithExa(
	query: string,
	options: ExaSearchOptions = {},
): Promise<SearchResponse | null> {
	const apiKey = getApiKey();
	if (!apiKey) {
		return searchWithExaMcp(query, options);
	}

	const useSearch =
		!!options.includeContent ||
		!!options.recencyFilter ||
		!!options.domainFilter?.length ||
		!!(options.numResults && options.numResults !== 5);
	const activityId = activityMonitor.logStart({ type: "api", query });
	try {
		if (!useSearch) {
			const response = await fetch(EXA_ANSWER_URL, {
				method: "POST",
				headers: {
					"x-api-key": apiKey,
					"Content-Type": "application/json",
				},
				body: JSON.stringify({ query, text: true }),
				signal: requestSignal(options.signal),
			});
			if (!response.ok) {
				const errorText = await response.text();
				throw new Error(
					`Exa API error ${response.status}: ${errorText.slice(0, 300)}`,
				);
			}
			const data = (await response.json()) as ExaAnswerResponse;
			activityMonitor.logComplete(activityId, response.status);
			return {
				answer: data.answer || "",
				results: mapResults(data.citations),
			};
		}

		const startDate = options.recencyFilter
			? recencyToStartDate(options.recencyFilter)
			: null;
		const domainFilters = mapDomainFilter(options.domainFilter);
		const response = await fetch(EXA_SEARCH_URL, {
			method: "POST",
			headers: {
				"x-api-key": apiKey,
				"Content-Type": "application/json",
			},
			body: JSON.stringify({
				query,
				type: "auto",
				numResults: options.numResults ?? 5,
				...domainFilters,
				...(startDate ? { startPublishedDate: startDate } : {}),
				contents: {
					text: options.includeContent ? true : { maxCharacters: 3000 },
					highlights: true,
				},
			}),
			signal: requestSignal(options.signal),
		});
		if (!response.ok) {
			const errorText = await response.text();
			throw new Error(
				`Exa API error ${response.status}: ${errorText.slice(0, 300)}`,
			);
		}
		const data = (await response.json()) as ExaSearchResponse;
		activityMonitor.logComplete(activityId, response.status);
		const mapped: SearchResponse = {
			answer: buildAnswerFromSearchResults(data.results),
			results: mapResults(data.results),
		};
		if (options.includeContent) {
			const inlineContent = mapInlineContent(data.results);
			if (inlineContent.length > 0) mapped.inlineContent = inlineContent;
		}
		return mapped;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (message.toLowerCase().includes("abort")) {
			activityMonitor.logComplete(activityId, 0);
		} else {
			activityMonitor.logError(activityId, message);
		}
		throw error;
	}
}
