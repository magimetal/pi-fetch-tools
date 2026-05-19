import { execFile } from "node:child_process";
import {
	closeSync,
	existsSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	realpathSync,
	rmSync,
	statSync,
} from "node:fs";
import { homedir } from "node:os";
import {
	extname,
	join,
	sep as pathSep,
	resolve as resolvePath,
} from "node:path";
import { activityMonitor } from "./activity.js";
import type { ExtractedContent } from "./extract.js";
import {
	checkGhAvailable,
	checkRepoSize,
	fetchViaApi,
	showGhHint,
} from "./github-api.js";

const CONFIG_PATH = join(homedir(), ".pi", "web-search.json");
const MAX_INLINE_FILE_CHARS = 100_000;
const MAX_TREE_ENTRIES = 200;

const BINARY_EXTENSIONS = new Set([
	".png",
	".jpg",
	".jpeg",
	".gif",
	".bmp",
	".ico",
	".webp",
	".svg",
	".tiff",
	".tif",
	".mp3",
	".mp4",
	".avi",
	".mov",
	".mkv",
	".flv",
	".wmv",
	".wav",
	".ogg",
	".webm",
	".flac",
	".aac",
	".zip",
	".tar",
	".gz",
	".bz2",
	".xz",
	".7z",
	".rar",
	".zst",
	".exe",
	".dll",
	".so",
	".dylib",
	".bin",
	".o",
	".a",
	".lib",
	".woff",
	".woff2",
	".ttf",
	".otf",
	".eot",
	".doc",
	".docx",
	".xls",
	".xlsx",
	".ppt",
	".pptx",
	".sqlite",
	".db",
	".sqlite3",
	".pyc",
	".pyo",
	".class",
	".jar",
	".war",
	".iso",
	".img",
	".dmg",
]);

const NOISE_DIRS = new Set([
	"node_modules",
	"vendor",
	".next",
	"dist",
	"build",
	"__pycache__",
	".venv",
	"venv",
	".tox",
	".mypy_cache",
	".pytest_cache",
	"target",
	".gradle",
	".idea",
	".vscode",
]);

const NON_CODE_SEGMENTS = new Set([
	"issues",
	"pull",
	"pulls",
	"discussions",
	"releases",
	"wiki",
	"actions",
	"settings",
	"security",
	"projects",
	"graphs",
	"compare",
	"commits",
	"tags",
	"branches",
	"stargazers",
	"watchers",
	"network",
	"forks",
	"milestone",
	"labels",
	"packages",
	"codespaces",
	"contribute",
	"community",
	"sponsors",
	"invitations",
	"notifications",
	"insights",
]);

export interface GitHubUrlInfo {
	owner: string;
	repo: string;
	ref?: string;
	refIsFullSha: boolean;
	path?: string;
	type: "root" | "blob" | "tree";
}

interface CachedClone {
	localPath: string;
	clonePromise: Promise<string | null>;
}

interface GitHubCloneConfig {
	enabled: boolean;
	maxRepoSizeMB: number;
	cloneTimeoutSeconds: number;
	clonePath: string;
}

const cloneCache = new Map<string, CachedClone>();
let cachedConfig: GitHubCloneConfig | null = null;

function normalizeEnabled(value: unknown, fallback: boolean): boolean {
	return typeof value === "boolean" ? value : fallback;
}

function normalizePositiveNumber(value: unknown, fallback: number): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
	return value > 0 ? value : fallback;
}

function normalizeClonePath(value: unknown, fallback: string): string {
	if (typeof value !== "string") return fallback;
	const normalized = value.trim();
	return normalized.length > 0 ? normalized : fallback;
}

function loadGitHubConfig(): GitHubCloneConfig {
	if (cachedConfig) return cachedConfig;
	const defaults: GitHubCloneConfig = {
		enabled: true,
		maxRepoSizeMB: 350,
		cloneTimeoutSeconds: 30,
		clonePath: "/tmp/pi-github-repos",
	};
	if (!existsSync(CONFIG_PATH)) {
		cachedConfig = defaults;
		return cachedConfig;
	}

	const rawText = readFileSync(CONFIG_PATH, "utf-8");
	let raw: {
		githubClone?: {
			enabled?: unknown;
			maxRepoSizeMB?: unknown;
			cloneTimeoutSeconds?: unknown;
			clonePath?: unknown;
		};
	};
	try {
		raw = JSON.parse(rawText) as typeof raw;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Failed to parse ${CONFIG_PATH}: ${message}`);
	}

	const githubClone = raw.githubClone ?? {};
	cachedConfig = {
		enabled: normalizeEnabled(githubClone.enabled, defaults.enabled),
		maxRepoSizeMB: normalizePositiveNumber(
			githubClone.maxRepoSizeMB,
			defaults.maxRepoSizeMB,
		),
		cloneTimeoutSeconds: normalizePositiveNumber(
			githubClone.cloneTimeoutSeconds,
			defaults.cloneTimeoutSeconds,
		),
		clonePath: normalizeClonePath(githubClone.clonePath, defaults.clonePath),
	};
	return cachedConfig;
}

function parseGitHubUrl(url: string): GitHubUrlInfo | null {
	let parsed: URL;
	try {
		parsed = new URL(url);
	} catch {
		return null;
	}
	const host = parsed.hostname.toLowerCase();
	if (host !== "github.com" && host !== "www.github.com") return null;

	const segments = parsed.pathname
		.split("/")
		.filter(Boolean)
		.map((segment) => {
			try {
				return decodeURIComponent(segment);
			} catch {
				return segment;
			}
		});
	if (segments.length < 2) return null;

	const owner = segments[0]!;
	const repo = segments[1]!.replace(/\.git$/, "");
	if (NON_CODE_SEGMENTS.has(segments[2]?.toLowerCase() ?? "")) return null;
	if (segments.length === 2) {
		return { owner, repo, refIsFullSha: false, type: "root" };
	}

	const action = segments[2];
	if (action !== "blob" && action !== "tree") return null;
	if (segments.length < 4) return null;

	const ref = segments[3]!;
	return {
		owner,
		repo,
		ref,
		refIsFullSha: /^[0-9a-f]{40}$/.test(ref),
		path: segments.slice(4).join("/"),
		type: action,
	};
}

function cacheKey(owner: string, repo: string, ref?: string): string {
	return ref ? `${owner}/${repo}@${ref}` : `${owner}/${repo}`;
}

function cloneDir(
	config: GitHubCloneConfig,
	owner: string,
	repo: string,
	ref?: string,
): string {
	const dirName = ref ? `${repo}@${ref}` : repo;
	return join(config.clonePath, owner, dirName);
}

function execClone(
	args: string[],
	localPath: string,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<string | null> {
	return new Promise((resolve) => {
		const child = execFile(
			args[0]!,
			args.slice(1),
			{ timeout: timeoutMs },
			(error) => {
				if (error) {
					try {
						rmSync(localPath, { recursive: true, force: true });
					} catch {
						// ignore cleanup failure
					}
					resolve(null);
					return;
				}
				resolve(localPath);
			},
		);

		if (signal) {
			const onAbort = () => child.kill();
			signal.addEventListener("abort", onAbort, { once: true });
			child.on("exit", () => signal.removeEventListener("abort", onAbort));
		}
	});
}

async function cloneRepo(
	owner: string,
	repo: string,
	ref: string | undefined,
	config: GitHubCloneConfig,
	signal?: AbortSignal,
): Promise<string | null> {
	const localPath = cloneDir(config, owner, repo, ref);
	try {
		rmSync(localPath, { recursive: true, force: true });
	} catch {
		// ignore cleanup failure
	}

	const timeoutMs = config.cloneTimeoutSeconds * 1000;
	const hasGh = await checkGhAvailable();
	if (hasGh) {
		const args = [
			"gh",
			"repo",
			"clone",
			`${owner}/${repo}`,
			localPath,
			"--",
			"--depth",
			"1",
			"--single-branch",
		];
		if (ref) args.push("--branch", ref);
		return execClone(args, localPath, timeoutMs, signal);
	}

	showGhHint();
	const gitUrl = `https://github.com/${owner}/${repo}.git`;
	const args = ["git", "clone", "--depth", "1", "--single-branch"];
	if (ref) args.push("--branch", ref);
	args.push(gitUrl, localPath);
	return execClone(args, localPath, timeoutMs, signal);
}

function isBinaryFile(filePath: string): boolean {
	const ext = extname(filePath).toLowerCase();
	if (BINARY_EXTENSIONS.has(ext)) return true;
	let fileDescriptor: number;
	try {
		fileDescriptor = openSync(filePath, "r");
	} catch {
		return false;
	}
	try {
		const buffer = Buffer.alloc(512);
		const bytesRead = readSync(fileDescriptor, buffer, 0, 512, 0);
		for (let index = 0; index < bytesRead; index++) {
			if (buffer[index] === 0) return true;
		}
	} catch {
		return false;
	} finally {
		closeSync(fileDescriptor);
	}
	return false;
}

function formatFileSize(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function resolveWithinRepo(
	rootPath: string,
	relativePath: string,
): string | null {
	const normalizedRoot = resolvePath(rootPath);
	const candidate = resolvePath(normalizedRoot, relativePath);
	if (candidate !== normalizedRoot) {
		const rootPrefix = normalizedRoot.endsWith(pathSep)
			? normalizedRoot
			: `${normalizedRoot}${pathSep}`;
		if (!candidate.startsWith(rootPrefix)) return null;
	}
	if (!existsSync(candidate)) return candidate;
	try {
		const realRoot = realpathSync(normalizedRoot);
		const realCandidate = realpathSync(candidate);
		if (realCandidate === realRoot) return candidate;
		const realRootPrefix = realRoot.endsWith(pathSep)
			? realRoot
			: `${realRoot}${pathSep}`;
		return realCandidate.startsWith(realRootPrefix) ? candidate : null;
	} catch {
		return null;
	}
}

function readTextFile(filePath: string): string | null {
	try {
		return readFileSync(filePath, "utf-8");
	} catch {
		return null;
	}
}

function buildTree(rootPath: string): string {
	const entries: string[] = [];
	function walk(directory: string, relativePath: string): void {
		if (entries.length >= MAX_TREE_ENTRIES) return;
		let items: string[];
		try {
			items = readdirSync(directory).sort();
		} catch {
			return;
		}
		for (const item of items) {
			if (entries.length >= MAX_TREE_ENTRIES) return;
			if (item === ".git") continue;
			const relative = relativePath ? `${relativePath}/${item}` : item;
			const safePath = resolveWithinRepo(rootPath, relative);
			if (!safePath) {
				entries.push(`${relative}  [outside repo skipped]`);
				continue;
			}
			let stats;
			try {
				stats = statSync(safePath);
			} catch {
				continue;
			}
			if (stats.isDirectory()) {
				if (NOISE_DIRS.has(item)) {
					entries.push(`${relative}/  [skipped]`);
					continue;
				}
				entries.push(`${relative}/`);
				walk(safePath, relative);
			} else {
				entries.push(relative);
			}
		}
	}
	walk(rootPath, "");
	if (entries.length >= MAX_TREE_ENTRIES) {
		entries.push(`... (truncated at ${MAX_TREE_ENTRIES} entries)`);
	}
	return entries.join("\n");
}

function buildDirectoryListing(rootPath: string, subPath: string): string {
	const targetPath = resolveWithinRepo(rootPath, subPath);
	if (!targetPath) return "(path escapes repository root)";
	const lines: string[] = [];
	let items: string[];
	try {
		items = readdirSync(targetPath).sort();
	} catch {
		return "(directory not readable)";
	}
	for (const item of items) {
		if (item === ".git") continue;
		const relative = subPath ? `${subPath}/${item}` : item;
		const safePath = resolveWithinRepo(rootPath, relative);
		if (!safePath) {
			lines.push(`  ${item}  (outside repo)`);
			continue;
		}
		try {
			const stats = statSync(safePath);
			if (stats.isDirectory()) {
				lines.push(`  ${item}/`);
			} else {
				lines.push(`  ${item}  (${formatFileSize(stats.size)})`);
			}
		} catch {
			lines.push(`  ${item}  (unreadable)`);
		}
	}
	return lines.join("\n");
}

function readReadme(localPath: string): string | null {
	const candidates = [
		"README.md",
		"readme.md",
		"README",
		"README.txt",
		"README.rst",
	];
	for (const name of candidates) {
		const readmePath = join(localPath, name);
		if (!existsSync(readmePath)) continue;
		try {
			const content = readFileSync(readmePath, "utf-8");
			return content.length > 8192
				? `${content.slice(0, 8192)}\n\n[README truncated at 8K chars]`
				: content;
		} catch {
			// try next candidate
		}
	}
	return null;
}

function generateContent(localPath: string, info: GitHubUrlInfo): string {
	const lines: string[] = [];
	lines.push(`Repository cloned to: ${localPath}`, "");

	if (info.type === "root") {
		lines.push("## Structure", buildTree(localPath), "");
		const readme = readReadme(localPath);
		if (readme) {
			lines.push("## README.md", readme, "");
		}
		lines.push("Use `read` and `bash` tools at path above to explore further.");
		return lines.join("\n");
	}

	if (info.type === "tree") {
		const dirPath = info.path || "";
		const fullDirPath = resolveWithinRepo(localPath, dirPath);
		if (!fullDirPath || !existsSync(fullDirPath)) {
			lines.push(
				`Path \`${dirPath}\` not found in clone. Showing repository root instead.`,
				"",
				"## Structure",
				buildTree(localPath),
			);
		} else {
			lines.push(
				`## ${dirPath || "/"}`,
				buildDirectoryListing(localPath, dirPath),
			);
		}
		lines.push(
			"",
			"Use `read` and `bash` tools at path above to explore further.",
		);
		return lines.join("\n");
	}

	const filePath = info.path || "";
	const fullFilePath = resolveWithinRepo(localPath, filePath);
	if (!fullFilePath || !existsSync(fullFilePath)) {
		lines.push(
			`Path \`${filePath}\` not found in clone. Showing repository root instead.`,
			"",
			"## Structure",
			buildTree(localPath),
			"",
			"Use `read` and `bash` tools at path above to explore further.",
		);
		return lines.join("\n");
	}

	let stats;
	try {
		stats = statSync(fullFilePath);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		lines.push(
			`Could not inspect \`${filePath}\`: ${message}`,
			"",
			"Use `read` and `bash` tools at path above to explore further.",
		);
		return lines.join("\n");
	}

	if (stats.isDirectory()) {
		lines.push(
			`## ${filePath || "/"}`,
			buildDirectoryListing(localPath, filePath),
			"",
			"Use `read` and `bash` tools at path above to explore further.",
		);
		return lines.join("\n");
	}

	if (isBinaryFile(fullFilePath)) {
		const ext = extname(filePath).replace(".", "");
		lines.push(
			`## ${filePath}`,
			`Binary file (${ext}, ${formatFileSize(stats.size)}). Use \`read\` or \`bash\` tools at path above to inspect.`,
		);
		return lines.join("\n");
	}

	const content = readTextFile(fullFilePath);
	if (content === null) {
		lines.push(
			`Could not read \`${filePath}\` as UTF-8 text.`,
			"",
			"Use `read` and `bash` tools at path above to explore further.",
		);
		return lines.join("\n");
	}
	lines.push(`## ${filePath}`);
	if (content.length > MAX_INLINE_FILE_CHARS) {
		lines.push(
			content.slice(0, MAX_INLINE_FILE_CHARS),
			"",
			`[File truncated at 100K chars. Full file: ${fullFilePath}]`,
		);
	} else {
		lines.push(content);
	}
	lines.push(
		"",
		"Use `read` and `bash` tools at path above to explore further.",
	);
	return lines.join("\n");
}

async function awaitCachedClone(
	cached: CachedClone,
	url: string,
	owner: string,
	repo: string,
	info: GitHubUrlInfo,
	signal?: AbortSignal,
): Promise<ExtractedContent | null> {
	if (signal?.aborted) return null;
	const result = await cached.clonePromise;
	if (signal?.aborted) return null;
	if (result) {
		return {
			url,
			title: info.path ? `${owner}/${repo} - ${info.path}` : `${owner}/${repo}`,
			content: generateContent(result, info),
			error: null,
		};
	}
	return fetchViaApi(url, owner, repo, info);
}

export async function extractGitHub(
	url: string,
	signal?: AbortSignal,
	forceClone?: boolean,
): Promise<ExtractedContent | null> {
	const info = parseGitHubUrl(url);
	if (!info) return null;
	if (signal?.aborted) return null;

	const config = loadGitHubConfig();
	if (!config.enabled) return null;

	const { owner, repo } = info;
	const key = cacheKey(owner, repo, info.ref);
	const cached = cloneCache.get(key);
	if (cached) return awaitCachedClone(cached, url, owner, repo, info, signal);

	if (info.refIsFullSha) {
		const sizeNote =
			"Note: Commit SHA URLs use GitHub API view instead of cloning.";
		return fetchViaApi(url, owner, repo, info, sizeNote);
	}

	const activityId = activityMonitor.logStart({
		type: "fetch",
		url: `github.com/${owner}/${repo}`,
	});

	if (!forceClone) {
		const sizeKB = await checkRepoSize(owner, repo);
		if (signal?.aborted) {
			activityMonitor.logComplete(activityId, 0);
			return null;
		}
		if (sizeKB !== null) {
			const sizeMB = sizeKB / 1024;
			if (sizeMB > config.maxRepoSizeMB) {
				const sizeNote = `Note: Repository is ${Math.round(sizeMB)}MB (threshold: ${config.maxRepoSizeMB}MB). Showing GitHub API content instead of full clone. Retry with forceClone: true if full clone is required.`;
				const apiView = await fetchViaApi(url, owner, repo, info, sizeNote);
				if (apiView) {
					activityMonitor.logComplete(activityId, 200);
					return apiView;
				}
				activityMonitor.logError(
					activityId,
					"api fallback unavailable for oversized repository",
				);
				return null;
			}
		}
	}

	if (signal?.aborted) {
		activityMonitor.logComplete(activityId, 0);
		return null;
	}

	const cachedAfterSizeCheck = cloneCache.get(key);
	if (cachedAfterSizeCheck) {
		const cachedResult = await awaitCachedClone(
			cachedAfterSizeCheck,
			url,
			owner,
			repo,
			info,
			signal,
		);
		if (signal?.aborted) {
			activityMonitor.logComplete(activityId, 0);
		} else if (cachedResult) {
			activityMonitor.logComplete(activityId, 200);
		} else {
			activityMonitor.logError(activityId, "clone failed");
		}
		return cachedResult;
	}

	const clonePromise = cloneRepo(owner, repo, info.ref, config, signal);
	const localPath = cloneDir(config, owner, repo, info.ref);
	cloneCache.set(key, { localPath, clonePromise });

	const result = await clonePromise;
	if (signal?.aborted) {
		if (!result) cloneCache.delete(key);
		activityMonitor.logComplete(activityId, 0);
		return null;
	}
	if (!result) {
		cloneCache.delete(key);
		const apiFallback = await fetchViaApi(url, owner, repo, info);
		if (apiFallback) {
			activityMonitor.logComplete(activityId, 200);
			return apiFallback;
		}
		activityMonitor.logError(
			activityId,
			"clone and GitHub API fallback failed",
		);
		return null;
	}

	activityMonitor.logComplete(activityId, 200);
	return {
		url,
		title: info.path ? `${owner}/${repo} - ${info.path}` : `${owner}/${repo}`,
		content: generateContent(result, info),
		error: null,
	};
}

export function clearCloneCache(): void {
	for (const entry of cloneCache.values()) {
		try {
			rmSync(entry.localPath, { recursive: true, force: true });
		} catch {
			// ignore cleanup failure
		}
	}
	cloneCache.clear();
	cachedConfig = null;
}
