import { activityMonitor } from "./activity.js";
import { extractGitHub } from "./github-extract.js";
import { extractRSCContent } from "./rsc-extract.js";

const DEFAULT_TIMEOUT_MS = 30000;
const JINA_TIMEOUT_MS = 30000;
const CONCURRENT_LIMIT = 3;
const NON_RECOVERABLE_ERRORS = [
	"Unsupported content type",
	"Response too large",
];
const JINA_READER_BASE = "https://r.jina.ai/";

const BLOCK_TAGS = [
	"article",
	"aside",
	"blockquote",
	"div",
	"figcaption",
	"figure",
	"footer",
	"h1",
	"h2",
	"h3",
	"h4",
	"h5",
	"h6",
	"header",
	"hr",
	"li",
	"main",
	"ol",
	"p",
	"pre",
	"section",
	"table",
	"tbody",
	"td",
	"th",
	"thead",
	"tr",
	"ul",
];

const HTML_ENTITY_MAP: Record<string, string> = {
	amp: "&",
	apos: "'",
	copy: "©",
	gt: ">",
	lt: "<",
	nbsp: " ",
	ndash: "–",
	mdash: "—",
	quot: '"',
	reg: "®",
	trade: "™",
};

export interface ExtractedContent {
	url: string;
	title: string;
	content: string;
	error: string | null;
}

export interface ExtractOptions {
	timeoutMs?: number;
	forceClone?: boolean;
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
	return errorMessage(error).toLowerCase().includes("abort");
}

function abortedResult(url: string): ExtractedContent {
	return { url, title: "", content: "", error: "Aborted" };
}

function decodeHtmlEntities(text: string): string {
	return text
		.replace(/&#x([0-9a-f]+);/gi, (_match, hex) => {
			const codePoint = Number.parseInt(hex, 16);
			return Number.isFinite(codePoint)
				? String.fromCodePoint(codePoint)
				: _match;
		})
		.replace(/&#(\d+);/g, (_match, decimal) => {
			const codePoint = Number.parseInt(decimal, 10);
			return Number.isFinite(codePoint)
				? String.fromCodePoint(codePoint)
				: _match;
		})
		.replace(/&([a-z]+);/gi, (match, name) => HTML_ENTITY_MAP[name] ?? match);
}

function stripTags(text: string): string {
	return text.replace(/<[^>]+>/g, " ");
}

function normalizeInlineText(text: string): string {
	return decodeHtmlEntities(stripTags(text)).replace(/\s+/g, " ").trim();
}

function extractHeadingTitle(text: string): string | null {
	const match = text.match(/^#{1,2}\s+(.+)/m);
	if (!match) return null;
	const cleaned = match[1]!.replace(/\*+/g, "").trim();
	return cleaned || null;
}

function extractTextTitle(text: string, url: string): string {
	return (
		extractHeadingTitle(text) ?? (new URL(url).pathname.split("/").pop() || url)
	);
}

function isLikelyJsRendered(html: string): boolean {
	const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
	if (!bodyMatch) return false;
	const bodyHtml = bodyMatch[1]!;
	const textContent = bodyHtml
		.replace(/<script[\s\S]*?<\/script>/gi, "")
		.replace(/<style[\s\S]*?<\/style>/gi, "")
		.replace(/<[^>]+>/g, "")
		.replace(/\s+/g, " ")
		.trim();
	const scriptCount = (html.match(/<script/gi) || []).length;
	return textContent.length < 500 && scriptCount > 3;
}

function extractHtmlTitle(html: string, url: string): string {
	const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
	const title = titleMatch ? normalizeInlineText(titleMatch[1]!) : "";
	if (title) return title;
	const ogTitleMatch = html.match(
		/<meta[^>]+property=["']og:title["'][^>]+content=["']([\s\S]*?)["'][^>]*>/i,
	);
	const ogTitle = ogTitleMatch
		? decodeHtmlEntities(ogTitleMatch[1]!).trim()
		: "";
	return ogTitle || new URL(url).hostname || url;
}

function extractPrimaryHtml(html: string): string {
	const candidates = [
		html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1],
		html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i)?.[1],
		html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1],
	];
	for (const candidate of candidates) {
		if (candidate && normalizeInlineText(candidate).length > 0)
			return candidate;
	}
	return html;
}

function cleanHtmlForText(html: string): string {
	return extractPrimaryHtml(html)
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(
			/<(script|style|noscript|template|svg|canvas|iframe|picture|source)\b[^>]*>[\s\S]*?<\/\1>/gi,
			" ",
		)
		.replace(/<(nav|footer|form|button|dialog)\b[^>]*>[\s\S]*?<\/\1>/gi, " ");
}

function htmlToMarkdown(html: string): string {
	let working = cleanHtmlForText(html);
	const preservedBlocks: string[] = [];

	working = working.replace(
		/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi,
		(_match, inner) => {
			const code = decodeHtmlEntities(stripTags(inner))
				.replace(/\r/g, "")
				.trim();
			if (!code) return "\n\n";
			const token = `__BLOCK_${preservedBlocks.length}__`;
			preservedBlocks.push(
				`\n\n__FENCED_CODE_START__${code}__FENCED_CODE_END__\n\n`,
			);
			return token;
		},
	);

	working = working.replace(
		/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
		(_match, href, inner) => {
			const text = normalizeInlineText(inner);
			return text ? `${text} (${href})` : String(href);
		},
	);

	for (let level = 1; level <= 6; level++) {
		const hashes = "#".repeat(level);
		const pattern = new RegExp(
			`<h${level}\\b[^>]*>([\\s\\S]*?)<\\/h${level}>`,
			"gi",
		);
		working = working.replace(pattern, (_match, inner) => {
			const text = normalizeInlineText(inner);
			return text ? `\n\n${hashes} ${text}\n\n` : "\n\n";
		});
	}

	working = working.replace(
		/<li\b[^>]*>([\s\S]*?)<\/li>/gi,
		(_match, inner) => {
			const text = normalizeInlineText(inner);
			return text ? `\n- ${text}` : "\n";
		},
	);

	working = working.replace(
		/<code\b[^>]*>([\s\S]*?)<\/code>/gi,
		(_match, inner) => {
			const text = normalizeInlineText(inner);
			return text ? `\`${text}\`` : "";
		},
	);

	working = working.replace(/<br\s*\/?>/gi, "\n");
	for (const tag of BLOCK_TAGS) {
		const open = new RegExp(`<${tag}\\b[^>]*>`, "gi");
		const close = new RegExp(`</${tag}>`, "gi");
		working = working.replace(open, "\n").replace(close, "\n");
	}

	working = decodeHtmlEntities(stripTags(working));
	for (let index = 0; index < preservedBlocks.length; index++) {
		working = working.replace(`__BLOCK_${index}__`, preservedBlocks[index]!);
	}

	return working
		.replace(
			/__FENCED_CODE_START__([\s\S]*?)__FENCED_CODE_END__/g,
			(_match, code) => `\`\`\`\n${code.trim()}\n\`\`\``,
		)
		.replace(/[ \t]+\n/g, "\n")
		.replace(/\n[ \t]+/g, "\n")
		.replace(/\n{3,}/g, "\n\n")
		.replace(/[ \t]{2,}/g, " ")
		.trim();
}

async function extractWithJinaReader(
	url: string,
	signal?: AbortSignal,
): Promise<ExtractedContent | null> {
	const jinaUrl = JINA_READER_BASE + url;
	const activityId = activityMonitor.logStart({
		type: "api",
		query: `jina: ${url}`,
	});
	try {
		const response = await fetch(jinaUrl, {
			headers: {
				Accept: "text/markdown",
				"X-No-Cache": "true",
			},
			signal: AbortSignal.any([
				AbortSignal.timeout(JINA_TIMEOUT_MS),
				...(signal ? [signal] : []),
			]),
		});
		if (!response.ok) {
			activityMonitor.logComplete(activityId, response.status);
			return null;
		}
		const content = await response.text();
		activityMonitor.logComplete(activityId, response.status);
		const contentStart = content.indexOf("Markdown Content:");
		if (contentStart < 0) return null;
		const markdown = content.slice(contentStart + 17).trim();
		if (
			markdown.length < 100 ||
			markdown.startsWith("Loading...") ||
			markdown.startsWith("Please enable JavaScript")
		) {
			return null;
		}
		const title =
			extractHeadingTitle(markdown) ??
			(new URL(url).pathname.split("/").pop() || url);
		return { url, title, content: markdown, error: null };
	} catch (error) {
		const message = errorMessage(error);
		if (message.toLowerCase().includes("abort")) {
			activityMonitor.logComplete(activityId, 0);
		} else {
			activityMonitor.logError(activityId, message);
		}
		return null;
	}
}

async function extractViaHttp(
	url: string,
	signal?: AbortSignal,
	options?: ExtractOptions,
): Promise<ExtractedContent> {
	const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const activityId = activityMonitor.logStart({ type: "fetch", url });
	const controller = new AbortController();
	const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
	const onAbort = () => controller.abort();
	signal?.addEventListener("abort", onAbort);
	try {
		const response = await fetch(url, {
			signal: controller.signal,
			headers: {
				"User-Agent":
					"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36",
				Accept:
					"text/html,application/xhtml+xml,application/xml;q=0.9,text/plain,application/json;q=0.8,*/*;q=0.7",
				"Accept-Language": "en-US,en;q=0.9",
				"Cache-Control": "no-cache",
				"Sec-Fetch-Dest": "document",
				"Sec-Fetch-Mode": "navigate",
				"Sec-Fetch-Site": "none",
				"Sec-Fetch-User": "?1",
				"Upgrade-Insecure-Requests": "1",
			},
		});

		if (!response.ok) {
			activityMonitor.logComplete(activityId, response.status);
			return {
				url,
				title: "",
				content: "",
				error: `HTTP ${response.status}: ${response.statusText}`,
			};
		}

		const contentLengthHeader = response.headers.get("content-length");
		if (contentLengthHeader) {
			const contentLength = Number.parseInt(contentLengthHeader, 10);
			if (contentLength > 5 * 1024 * 1024) {
				activityMonitor.logComplete(activityId, response.status);
				return {
					url,
					title: "",
					content: "",
					error: `Response too large (${Math.round(contentLength / 1024 / 1024)}MB)`,
				};
			}
		}

		const contentType = response.headers.get("content-type") || "";
		const normalizedContentType =
			contentType.split(";")[0]?.trim().toLowerCase() || "";
		const isDirectTextLike =
			normalizedContentType === "" ||
			normalizedContentType.startsWith("text/") ||
			normalizedContentType === "application/json" ||
			normalizedContentType === "application/xml" ||
			normalizedContentType === "application/xhtml+xml" ||
			normalizedContentType === "application/javascript" ||
			normalizedContentType === "application/x-javascript" ||
			normalizedContentType === "application/ld+json" ||
			normalizedContentType === "application/rss+xml" ||
			normalizedContentType === "application/atom+xml";
		if (!isDirectTextLike && !normalizedContentType.includes("html")) {
			activityMonitor.logComplete(activityId, response.status);
			return {
				url,
				title: "",
				content: "",
				error: `Unsupported content type: ${normalizedContentType || contentType || "unknown"}`,
			};
		}

		const text = await response.text();
		const isHtml =
			normalizedContentType.includes("html") ||
			normalizedContentType === "application/xhtml+xml" ||
			/^\s*</.test(text);
		if (!isHtml) {
			activityMonitor.logComplete(activityId, response.status);
			return {
				url,
				title: extractTextTitle(text, url),
				content: text,
				error: null,
			};
		}

		const documentTitle = extractHtmlTitle(text, url);
		const rscResult = extractRSCContent(text);
		if (rscResult) {
			activityMonitor.logComplete(activityId, response.status);
			return {
				url,
				title: rscResult.title || documentTitle,
				content: rscResult.content,
				error: null,
			};
		}

		const markdown = htmlToMarkdown(text);
		activityMonitor.logComplete(activityId, response.status);
		if (!markdown) {
			return {
				url,
				title: documentTitle,
				content: "",
				error: isLikelyJsRendered(text)
					? "Page appears to be JavaScript-rendered (content loads dynamically)"
					: "Could not extract readable content from HTML structure",
			};
		}
		return { url, title: documentTitle, content: markdown, error: null };
	} catch (error) {
		const message = errorMessage(error);
		if (message.toLowerCase().includes("abort")) {
			activityMonitor.logComplete(activityId, 0);
		} else {
			activityMonitor.logError(activityId, message);
		}
		return { url, title: "", content: "", error: message };
	} finally {
		clearTimeout(timeoutId);
		signal?.removeEventListener("abort", onAbort);
	}
}

async function extractContent(
	url: string,
	signal?: AbortSignal,
	options?: ExtractOptions,
): Promise<ExtractedContent> {
	if (signal?.aborted) return abortedResult(url);
	try {
		new URL(url);
	} catch {
		return { url, title: "", content: "", error: "Invalid URL" };
	}

	try {
		const githubResult = await extractGitHub(url, signal, options?.forceClone);
		if (githubResult) return githubResult;
		if (signal?.aborted) return abortedResult(url);
	} catch (error) {
		if (isAbortError(error)) return abortedResult(url);
		return { url, title: "", content: "", error: errorMessage(error) };
	}

	const httpResult = await extractViaHttp(url, signal, options);
	if (signal?.aborted) return abortedResult(url);
	if (!httpResult.error) return httpResult;
	if (
		NON_RECOVERABLE_ERRORS.some((prefix) =>
			httpResult.error?.startsWith(prefix),
		)
	)
		return httpResult;

	const jinaResult = await extractWithJinaReader(url, signal);
	if (jinaResult) return jinaResult;
	if (signal?.aborted) return abortedResult(url);

	return {
		...httpResult,
		error: `${httpResult.error}\n\nFallback attempted: Jina Reader returned no usable content.`,
	};
}

async function mapWithConcurrency<T, TResult>(
	items: T[],
	limit: number,
	mapper: (item: T) => Promise<TResult>,
): Promise<TResult[]> {
	const results = new Array<TResult>(items.length);
	let nextIndex = 0;
	const workerCount = Math.max(1, Math.min(limit, items.length || 1));

	async function worker(): Promise<void> {
		while (true) {
			const currentIndex = nextIndex++;
			if (currentIndex >= items.length) return;
			results[currentIndex] = await mapper(items[currentIndex]!);
		}
	}

	await Promise.all(Array.from({ length: workerCount }, () => worker()));
	return results;
}

export async function fetchAllContent(
	urls: string[],
	signal?: AbortSignal,
	options?: ExtractOptions,
): Promise<ExtractedContent[]> {
	return mapWithConcurrency(urls, CONCURRENT_LIMIT, (url) =>
		extractContent(url, signal, options),
	);
}
