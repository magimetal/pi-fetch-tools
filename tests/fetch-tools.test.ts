import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { describe, expect, it } from "vitest";
import piFetchToolsExtension from "../extensions/fetch-tools.js";
import { executeCodeSearch } from "../extensions/fetch-tools/code-search.js";
import { executeWebSearch } from "../extensions/fetch-tools/search.js";

interface RegisteredTool {
	name: string;
	label: string;
	description: string;
	parameters: unknown;
	execute: (...args: unknown[]) => Promise<unknown>;
}

interface RegisteredEvent {
	eventName: string;
	handler: (...args: unknown[]) => unknown;
}

function createFakePi() {
	const tools: RegisteredTool[] = [];
	const events: RegisteredEvent[] = [];
	const fakePi = {
		registerTool(tool: RegisteredTool) {
			tools.push(tool);
		},
		on(eventName: string, handler: (...args: unknown[]) => unknown) {
			events.push({ eventName, handler });
		},
	};
	return { fakePi, tools, events };
}

describe("fetch tools extension", () => {
	it("registers the preserved tool surface and shutdown cleanup", () => {
		const { fakePi, tools, events } = createFakePi();

		piFetchToolsExtension(fakePi as unknown as ExtensionAPI);

		expect(tools.map((tool) => tool.name)).toEqual([
			"web_search",
			"code_search",
			"fetch_content",
		]);
		expect(tools.map((tool) => tool.label)).toEqual([
			"Web Search",
			"Code Search",
			"Fetch Content",
		]);
		expect(events.map((event) => event.eventName)).toContain("session_shutdown");
	});

	it("keeps web_search no-query behavior offline", async () => {
		const result = await executeWebSearch({});

		expect(result.content[0]?.text).toBe(
			"Error: No query provided. Use `query` or `queries`.",
		);
		expect(result.details).toMatchObject({
			provider: "exa",
			queryCount: 0,
			totalResults: 0,
			error: "No query provided",
		});
	});

	it("keeps code_search blank-query behavior offline", async () => {
		const result = await executeCodeSearch("tool-call", { query: "   " });

		expect(result.content[0]?.text).toBe("Error: No query provided.");
		expect(result.details).toMatchObject({
			query: "",
			maxTokens: 5000,
			error: "No query provided",
		});
	});

	it("keeps fetch_content no-url behavior offline", async () => {
		const { fakePi, tools } = createFakePi();
		piFetchToolsExtension(fakePi as unknown as ExtensionAPI);
		const fetchTool = tools.find((tool) => tool.name === "fetch_content");

		expect(fetchTool).toBeDefined();
		const result = (await fetchTool?.execute(
			"tool-call",
			{},
			undefined,
			undefined,
		)) as {
			content: Array<{ type: "text"; text: string }>;
			details: { error?: string; urlCount: number; successful: number };
		};

		expect(result.content[0]?.text).toBe("Error: No URL provided.");
		expect(result.details).toEqual({
			error: "No URL provided",
			urlCount: 0,
			successful: 0,
		});
	});
});
