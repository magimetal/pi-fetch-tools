import {
	type ExaSearchOptions,
	type SearchResponse,
	searchWithExa,
} from "./exa.js";

function normalizeQueryList(rawQueries: unknown[]): string[] {
	const normalized: string[] = [];
	for (const query of rawQueries) {
		if (typeof query !== "string") continue;
		const trimmed = query.trim();
		if (trimmed.length > 0) normalized.push(trimmed);
	}
	return normalized;
}

function formatResponse(query: string, response: SearchResponse): string {
	const lines: string[] = [`# ${query}`, ""];
	if (response.answer.trim()) {
		lines.push(response.answer.trim(), "");
	}
	if (response.results.length > 0) {
		lines.push("## Sources", "");
		for (const [index, result] of response.results.entries()) {
			lines.push(`${index + 1}. ${result.title}`, `   ${result.url}`);
			if (result.snippet) {
				lines.push(`   ${result.snippet}`);
			}
			lines.push("");
		}
		if (response.inlineContent?.length) {
			lines.push(
				`Inline content attached for ${response.inlineContent.length} source(s).`,
			);
		}
	}
	if (!response.answer.trim() && response.results.length === 0) {
		lines.push("No Exa results returned.");
	}
	return lines.join("\n").trim();
}

export async function executeWebSearch(
	params: {
		query?: string;
		queries?: string[];
		numResults?: number;
		includeContent?: boolean;
		recencyFilter?: "day" | "week" | "month" | "year";
		domainFilter?: string[];
	},
	signal?: AbortSignal,
): Promise<{
	content: Array<{ type: "text"; text: string }>;
	details: {
		provider: "exa";
		queryCount: number;
		totalResults: number;
		queries: string[];
		includeContent: boolean;
		error?: string;
	};
}> {
	const rawQueryList: unknown[] = Array.isArray(params.queries)
		? params.queries
		: params.query !== undefined
			? [params.query]
			: [];
	const queryList = normalizeQueryList(rawQueryList);
	if (queryList.length === 0) {
		return {
			content: [
				{
					type: "text",
					text: "Error: No query provided. Use `query` or `queries`.",
				},
			],
			details: {
				provider: "exa",
				queryCount: 0,
				totalResults: 0,
				queries: [],
				includeContent: params.includeContent ?? false,
				error: "No query provided",
			},
		};
	}

	const options: ExaSearchOptions = {
		numResults: params.numResults,
		includeContent: params.includeContent,
		recencyFilter: params.recencyFilter,
		domainFilter: params.domainFilter,
		signal,
	};

	const sections: string[] = [];
	let totalResults = 0;
	let errorCount = 0;
	for (const query of queryList) {
		try {
			const response = await searchWithExa(query, options);
			if (!response) {
				sections.push(`# ${query}\n\nNo Exa results returned.`);
				continue;
			}
			totalResults += response.results.length;
			sections.push(formatResponse(query, response));
		} catch (error) {
			errorCount += 1;
			const message = error instanceof Error ? error.message : String(error);
			sections.push(`# ${query}\n\nError: ${message}`);
		}
	}

	return {
		content: [{ type: "text", text: sections.join("\n\n---\n\n") }],
		details: {
			provider: "exa",
			queryCount: queryList.length,
			totalResults,
			queries: queryList,
			includeContent: params.includeContent ?? false,
			...(errorCount === queryList.length
				? { error: "All Exa queries failed" }
				: {}),
		},
	};
}
