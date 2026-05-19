import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { executeCodeSearch } from "./fetch-tools/code-search.js";
import { fetchAllContent } from "./fetch-tools/extract.js";
import { clearCloneCache } from "./fetch-tools/github-extract.js";
import { executeWebSearch } from "./fetch-tools/search.js";

function summarizeLines(text: string, maxLength = 120): string {
	const firstLine =
		text.split("\n").find((line) => line.trim().length > 0) || "(no output)";
	return firstLine.length > maxLength
		? `${firstLine.slice(0, maxLength - 3)}...`
		: firstLine;
}

export default function piFetchToolsExtension(pi: ExtensionAPI) {
	pi.on("session_shutdown", () => {
		clearCloneCache();
	});

	pi.registerTool({
		name: "web_search",
		label: "Web Search",
		description:
			"Search web with Exa only. Uses Exa API when EXA_API_KEY or ~/.pi/web-search.json exaApiKey exists. Otherwise uses Exa MCP. Supports single or batched queries, recency filter, domain filter, and optional inline source content.",
		parameters: Type.Object({
			query: Type.Optional(Type.String({ description: "Single search query" })),
			queries: Type.Optional(
				Type.Array(Type.String(), { description: "Multiple search queries" }),
			),
			numResults: Type.Optional(
				Type.Integer({
					minimum: 1,
					maximum: 20,
					description: "Results per query. Default 5.",
				}),
			),
			includeContent: Type.Optional(
				Type.Boolean({
					description: "Include source page text when Exa provides it",
				}),
			),
			recencyFilter: Type.Optional(
				Type.Union(
					[
						Type.Literal("day"),
						Type.Literal("week"),
						Type.Literal("month"),
						Type.Literal("year"),
					],
					{ description: "Filter by recency" },
				),
			),
			domainFilter: Type.Optional(
				Type.Array(Type.String(), {
					description: "Limit to domains. Prefix with - to exclude.",
				}),
			),
		}),
		renderCall(args: { query?: string; queries?: string[] }, theme: any) {
			const queries = Array.isArray(args.queries)
				? args.queries
				: args.query
					? [args.query]
					: [];
			const label =
				queries.length <= 1
					? queries[0] || "(no query)"
					: `${queries.length} queries`;
			return new Text(
				theme.fg("toolTitle", theme.bold("web_search ")) +
					theme.fg("accent", label),
				0,
				0,
			);
		},
		renderResult(
			result: any,
			{ expanded, isPartial }: { expanded: boolean; isPartial: boolean },
			theme: any,
		) {
			if (isPartial) return new Text(theme.fg("warning", "Searching..."), 0, 0);
			if (result.details?.error)
				return new Text(
					theme.fg("error", `Error: ${result.details.error}`),
					0,
					0,
				);
			const summary =
				theme.fg(
					"success",
					`Exa results: ${result.details?.totalResults ?? 0}`,
				) + theme.fg("muted", ` · queries=${result.details?.queryCount ?? 0}`);
			if (!expanded)
				return new Text(
					summary +
						"\n" +
						theme.fg("dim", summarizeLines(result.content?.[0]?.text || "")),
					0,
					0,
				);
			return new Text(
				summary + "\n\n" + theme.fg("dim", result.content?.[0]?.text || ""),
				0,
				0,
			);
		},
		async execute(_toolCallId, params, signal) {
			return executeWebSearch(params, signal);
		},
	});

	pi.registerTool({
		name: "code_search",
		label: "Code Search",
		description:
			"Search code examples and API references with Exa search, then optionally fetch top result pages for extra context.",
		parameters: Type.Object({
			query: Type.String({
				description: "Programming question, API, library, or debugging topic",
			}),
			maxTokens: Type.Optional(
				Type.Integer({
					minimum: 1000,
					maximum: 50000,
					description: "Maximum code-context tokens. Default 5000.",
				}),
			),
		}),
		renderCall(args: { query?: string }, theme: any) {
			return new Text(
				theme.fg("toolTitle", theme.bold("code_search ")) +
					theme.fg("accent", args.query || "(no query)"),
				0,
				0,
			);
		},
		renderResult(
			result: any,
			{ expanded, isPartial }: { expanded: boolean; isPartial: boolean },
			theme: any,
		) {
			if (isPartial)
				return new Text(theme.fg("warning", "Searching code..."), 0, 0);
			if (result.details?.error)
				return new Text(
					theme.fg("error", `Error: ${result.details.error}`),
					0,
					0,
				);
			const summary =
				theme.fg("success", "Exa search context returned") +
				theme.fg("muted", ` · maxTokens=${result.details?.maxTokens ?? 5000}`);
			if (!expanded)
				return new Text(
					summary +
						"\n" +
						theme.fg("dim", summarizeLines(result.content?.[0]?.text || "")),
					0,
					0,
				);
			return new Text(
				summary + "\n\n" + theme.fg("dim", result.content?.[0]?.text || ""),
				0,
				0,
			);
		},
		async execute(toolCallId, params, signal) {
			return executeCodeSearch(toolCallId, params, signal);
		},
	});

	pi.registerTool({
		name: "fetch_content",
		label: "Fetch Content",
		description:
			"Fetch readable content from normal web pages or GitHub URLs. GitHub URLs use clone/API fallback instead of generic page scraping. Supports single URL, multiple URLs, and forceClone for large repos.",
		parameters: Type.Object({
			url: Type.Optional(Type.String({ description: "Single URL to fetch" })),
			urls: Type.Optional(
				Type.Array(Type.String(), {
					description: "Multiple URLs to fetch in parallel",
				}),
			),
			forceClone: Type.Optional(
				Type.Boolean({
					description:
						"Force clone large GitHub repositories instead of API fallback",
				}),
			),
		}),
		renderCall(args: { url?: string; urls?: string[] }, theme: any) {
			const urls = Array.isArray(args.urls)
				? args.urls
				: args.url
					? [args.url]
					: [];
			const label =
				urls.length <= 1 ? urls[0] || "(no url)" : `${urls.length} urls`;
			return new Text(
				theme.fg("toolTitle", theme.bold("fetch_content ")) +
					theme.fg("accent", label),
				0,
				0,
			);
		},
		renderResult(
			result: any,
			{ expanded, isPartial }: { expanded: boolean; isPartial: boolean },
			theme: any,
		) {
			if (isPartial) return new Text(theme.fg("warning", "Fetching..."), 0, 0);
			if (result.details?.error)
				return new Text(
					theme.fg("error", `Error: ${result.details.error}`),
					0,
					0,
				);
			const summary = theme.fg(
				"success",
				`Fetched ${result.details?.successful ?? 0}/${result.details?.urlCount ?? 0}`,
			);
			if (!expanded)
				return new Text(
					summary +
						"\n" +
						theme.fg("dim", summarizeLines(result.content?.[0]?.text || "")),
					0,
					0,
				);
			return new Text(
				summary + "\n\n" + theme.fg("dim", result.content?.[0]?.text || ""),
				0,
				0,
			);
		},
		async execute(_toolCallId, params, signal, onUpdate) {
			const urlList = Array.isArray(params.urls)
				? params.urls
				: params.url
					? [params.url]
					: [];
			if (urlList.length === 0) {
				return {
					content: [{ type: "text", text: "Error: No URL provided." }],
					details: { error: "No URL provided", urlCount: 0, successful: 0 },
				};
			}

			onUpdate?.({
				content: [
					{ type: "text", text: `Fetching ${urlList.length} URL(s)...` },
				],
				details: { phase: "fetch", progress: 0 },
			});

			const fetchResults = await fetchAllContent(urlList, signal, {
				forceClone: params.forceClone,
			});
			const successful = fetchResults.filter((result) => !result.error).length;
			if (urlList.length === 1) {
				const result = fetchResults[0]!;
				if (result.error) {
					return {
						content: [{ type: "text", text: `Error: ${result.error}` }],
						details: {
							error: result.error,
							urlCount: 1,
							successful: 0,
							urls: urlList,
						},
					};
				}
				const output = result.title
					? `# ${result.title}\n\n${result.content}`
					: result.content;
				return {
					content: [{ type: "text", text: output }],
					details: {
						urlCount: 1,
						successful: 1,
						urls: urlList,
						title: result.title,
						totalChars: result.content.length,
					},
				};
			}

			const lines = ["## Fetched URLs", ""];
			for (const result of fetchResults) {
				if (result.error) {
					lines.push(`- ${result.url}: Error - ${result.error}`);
				} else {
					lines.push(
						`- ${result.title || result.url} (${result.content.length} chars)`,
					);
				}
			}
			return {
				content: [{ type: "text", text: lines.join("\n") }],
				details: { urlCount: urlList.length, successful, urls: urlList },
			};
		},
	});
}
