import { activityMonitor } from "./activity.js";
import { callExaMcp } from "./exa.js";

function extractUrls(text: string): string[] {
	const matches = text.match(/^URL: (.+)$/gm) ?? [];
	return matches
		.map((line) => line.slice(5).trim())
		.filter(
			(url, index, array) => url.length > 0 && array.indexOf(url) === index,
		);
}

export async function executeCodeSearch(
	_toolCallId: string,
	params: { query: string; maxTokens?: number },
	signal?: AbortSignal,
): Promise<{
	content: Array<{ type: "text"; text: string }>;
	details: { query: string; maxTokens: number; error?: string };
}> {
	const query = params.query.trim();
	if (!query) {
		return {
			content: [{ type: "text", text: "Error: No query provided." }],
			details: {
				query: "",
				maxTokens: params.maxTokens ?? 5000,
				error: "No query provided",
			},
		};
	}

	const maxTokens = params.maxTokens ?? 5000;
	const activityId = activityMonitor.logStart({ type: "api", query });
	try {
		const searchText = await callExaMcp(
			"web_search_exa",
			{
				query: `${query} official documentation code examples GitHub`,
				numResults: 5,
			},
			signal,
		);
		const urls = extractUrls(searchText).slice(0, 3);
		let text = searchText;
		if (urls.length > 0) {
			try {
				const fetchedText = await callExaMcp(
					"web_fetch_exa",
					{
						urls,
						maxCharacters: Math.min(Math.max(maxTokens * 4, 4000), 50000),
					},
					signal,
				);
				text = `${searchText}\n\n---\n\nFetched context:\n\n${fetchedText}`;
			} catch {
				text = searchText;
			}
		}
		activityMonitor.logComplete(activityId, 200);
		return {
			content: [{ type: "text", text }],
			details: { query, maxTokens },
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		if (message.toLowerCase().includes("abort")) {
			activityMonitor.logComplete(activityId, 0);
			throw error;
		}
		activityMonitor.logError(activityId, message);
		return {
			content: [{ type: "text", text: `Error: ${message}` }],
			details: { query, maxTokens, error: message },
		};
	}
}
