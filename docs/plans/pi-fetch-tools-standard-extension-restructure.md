# Plan: pi-fetch-tools Standard Local Pi Extension Restructure

- **Status:** Draft
- **Date:** 2026-05-19
- **Objective:** Restructure `pi-fetch-tools` into the standard local/GitHub-installable Pi extension package shape used by sibling repos while preserving all existing tools, skill content, and fetch/search behavior.
- **Target repo:** `/Users/magimetal/Dev/pi/pi-fetch-tools`
- **Plan path:** `docs/plans/pi-fetch-tools-standard-extension-restructure.md`
- **Remote origin:** Not available yet; use placeholder remote steps until user provides canonical URL.

## Evidence Summary

- **Observed current repo:** package root contains runtime TypeScript files at repo root: `index.ts`, `search.ts`, `code-search.ts`, `exa.ts`, `extract.ts`, `github-extract.ts`, `github-api.ts`, `rsc-extract.ts`, `activity.ts`; docs/license: `README.md`, `LICENSE`; skill: `skills/librarian/SKILL.md`; no `.git` repository detected.
- **Observed current manifest:** `package.json` declares `pi.extensions: ["./index.ts"]`, `pi.skills: ["./skills"]`, `files` allowlist of root TS files plus `skills/`, `README.md`, `LICENSE`, `private: true`, version `0.0.1-local`, and peer deps on `@mariozechner/pi-coding-agent`, `@mariozechner/pi-tui`, `@sinclair/typebox`.
- **Observed current tools:** `index.ts` registers exactly `web_search`, `code_search`, and `fetch_content`, plus `session_shutdown` clone-cache cleanup.
- **Observed current behavior surface:** Exa API/key or Exa MCP search, batched web search, Exa-guided code search, generic web content extraction with Jina/RSC fallback, GitHub clone/API handling, `forceClone`, GitHub config at `~/.pi/web-search.json`, clone cache under default `/tmp/pi-github-repos`, and librarian skill documentation.
- **Observed sibling convention:** sibling repos use repo-root package manifests with runtime under `extensions/`, `pi.extensions` pointing into `./extensions/...`, `files` allowlisting `extensions`, `skills` if present, README/LICENSE/CHANGELOG, package metadata (`repository`, `homepage`, `bugs`, `author`, `engines`), scripts (`typecheck`, `test`, often `check`), and dev deps for TypeScript/Vitest where tests exist.
- **Observed Pi docs:** Pi packages can declare resources under `package.json` `pi`; without a manifest Pi auto-discovers `extensions/`, `skills/`, `prompts/`, `themes/`; git packages run `npm install`, so runtime non-Pi dependencies must be in `dependencies`; Pi core packages should be peer dependencies; local paths resolve relative to settings; git/local path install is supported.

## Target End State

- Runtime extension entry is under `extensions/fetch-tools.ts` with internal modules under `extensions/fetch-tools/`.
- `pi.extensions` points to `./extensions/fetch-tools.ts`; `pi.skills` continues to point to `./skills`.
- All existing tools remain registered with the same names and parameter contracts: `web_search`, `code_search`, `fetch_content`.
- All existing implementation capabilities are preserved unless an item is explicitly marked obsolete with evidence during implementation; no such obsolete functionality is identified in current evidence.
- Repo has sibling-style package metadata and support files sufficient for local path use now and remote git install later.
- Verification covers typecheck, tests, package contents, local path install, runtime tool/skill discovery, and later remote git install after origin is provided.

## Proposed File Moves / Renames

| Current path | Target path | Notes |
|---|---|---|
| `index.ts` | `extensions/fetch-tools.ts` | Thin Pi extension entry preserving default export and tool registrations. |
| `search.ts` | `extensions/fetch-tools/search.ts` | Preserve `executeWebSearch`; update relative imports. |
| `code-search.ts` | `extensions/fetch-tools/code-search.ts` | Preserve `executeCodeSearch`; update relative imports. |
| `exa.ts` | `extensions/fetch-tools/exa.ts` | Preserve Exa API/MCP behavior and config lookup. |
| `extract.ts` | `extensions/fetch-tools/extract.ts` | Preserve generic extraction, Jina/RSC fallback, concurrency and timeout constants. |
| `github-extract.ts` | `extensions/fetch-tools/github-extract.ts` | Preserve GitHub URL parsing, clone/API fallback, cache cleanup, config. |
| `github-api.ts` | `extensions/fetch-tools/github-api.ts` | Preserve `gh` CLI/API fallback behavior. |
| `rsc-extract.ts` | `extensions/fetch-tools/rsc-extract.ts` | Preserve RSC extraction. |
| `activity.ts` | `extensions/fetch-tools/activity.ts` | Preserve activity logging behavior. |
| `skills/librarian/SKILL.md` | unchanged | Keep packaged skill and existing name/description. |
| `README.md` | update in place | Document new package shape, local install, remote placeholder, commands/features. |
| `package.json` | update in place | Align metadata, `files`, `pi`, scripts, deps. |
| `LICENSE` | unchanged unless legal/provenance review requires notice-only addition | Preserve existing license/provenance. |

## Functionality Preservation Checklist

Implementation must preserve:

- `web_search` tool name, label, render behavior, parameters, no-query error, batched `queries`, `numResults` bounds, `includeContent`, `recencyFilter`, `domainFilter`, Exa result formatting, and all-query-failed handling.
- `code_search` tool name, label, render behavior, required `query`, optional `maxTokens`, Exa web search query expansion, URL extraction, follow-up `web_fetch_exa`, and fallback to original search text when fetch fails.
- `fetch_content` tool name, label, render behavior, `url`/`urls`/`forceClone`, no-URL error, progress update, single-URL full content response, multi-URL summary response, success counts, titles, and error details.
- Exa behavior: `EXA_API_KEY` or `~/.pi/web-search.json` `exaApiKey` path, MCP fallback, response parsing, inline content handling, and activity logging.
- Generic extraction: timeouts, content-type/size protections, HTML-to-text behavior, JavaScript-rendered detection, Jina reader fallback, RSC extraction, concurrency limit.
- GitHub behavior: GitHub URL classification, root/tree/blob handling, non-code segment rejection, large repo API fallback, `forceClone`, `gh` CLI support/hints, binary/noise filtering, clone cache cleanup on `session_shutdown`, full SHA/API path handling, config under `~/.pi/web-search.json` `githubClone`.
- Librarian skill name, metadata, routing table, examples, and boundaries.

## Phased Implementation Tasks

### Phase 0 — Baseline Inventory and Safety Gates

#### Task 0.1 — Capture starting tree and package surface
- **What:** Record the exact pre-move file tree, package manifest, README claims, and absence/presence of git metadata before changing files.
- **References:** `package.json`, `README.md`, `LICENSE`, `skills/librarian/SKILL.md`, root `*.ts`, `git status` / `.git` presence.
- **Acceptance criteria:** Baseline notes identify all runtime files, packaged skill files, current `pi` manifest entries, package files allowlist, and whether the repo has been initialized as git.
- **Guardrails:** Do not discard root files before their target paths are verified. Do not assume git operations are possible until `.git` exists.
- **Verification:** `find . -maxdepth 3 -type f -not -path './.git/*' | sort`; `cat package.json`; `git status --short` or explicit non-repo result.

#### Task 0.2 — Freeze behavior contract before moving files
- **What:** Create a checklist from current `index.ts` registrations and exported helper functions so path movement cannot become behavior drift.
- **References:** `index.ts`, `search.ts`, `code-search.ts`, `extract.ts`, `github-extract.ts`, `github-api.ts`, `exa.ts`, `rsc-extract.ts`, `activity.ts`.
- **Acceptance criteria:** Checklist names all three tools, parameters, error paths, GitHub/Exa/config behaviors, and session shutdown cleanup.
- **Guardrails:** No feature additions. No tool renames. No parameter schema narrowing. No output format changes except path/documentation references.
- **Verification:** Manual diff review against pre-move files after relocation.

### Phase 1 — Restructure Runtime Under `extensions/`

#### Task 1.1 — Move extension entry and internals
- **What:** Move `index.ts` to `extensions/fetch-tools.ts` and move supporting modules into `extensions/fetch-tools/`; update relative imports from `./module.js` to `./fetch-tools/module.js` in entry and keep internal module imports relative to their new folder.
- **References:** all root `*.ts`, target `extensions/fetch-tools.ts`, target `extensions/fetch-tools/*.ts`.
- **Acceptance criteria:** No runtime TypeScript implementation files remain at repo root; all imports resolve with `.js` specifiers matching TypeScript ESM conventions; default export still registers the same tools.
- **Guardrails:** Do not combine unrelated modules. Do not rename exported helper functions unless imports are updated and tests prove equivalence. Do not introduce `as any`, `@ts-ignore`, or `@ts-expect-error`.
- **Verification:** `find extensions -maxdepth 3 -type f | sort`; `rg -n 'from "\.\./|from "\./' extensions/fetch-tools.ts extensions/fetch-tools/*.ts`; later `npm run typecheck`.

#### Task 1.2 — Update package manifest resource paths and files allowlist
- **What:** Change `pi.extensions` to `./extensions/fetch-tools.ts`; keep `pi.skills: ["./skills"]`; replace root TS entries in `files` with `extensions`, `skills`, `README.md`, `LICENSE`, `CHANGELOG.md` if added, and any notice/provenance file if added.
- **References:** `package.json`, Pi docs `docs/packages.md`, sibling manifests in `../pi-gizmo`, `../pi-dev-browser`, `../pi-system-prompt`, `../pi-mohawk`, `../pi-skill-controller`.
- **Acceptance criteria:** Manifest points only to existing paths; packaged files include all runtime modules and skill docs; no stale root TS paths remain.
- **Guardrails:** Do not remove `skills` from package. Do not rely only on auto-discovery if explicit manifest is clearer. Do not include dev/test output in `files`.
- **Verification:** `npm pack --dry-run --json` after implementation; inspect tarball file list for `extensions/fetch-tools.ts`, all internal modules, `skills/librarian/SKILL.md`, README, LICENSE.

### Phase 2 — Align Package Metadata and Dependency Contract

#### Task 2.1 — Normalize package metadata for sibling/GitHub readiness
- **What:** Add/update `description`, `author`, `keywords`, `license`, `engines.node`, `repository`, `homepage`, `bugs`, `publishConfig` if public npm publish remains intended, and remove `private: true` only when user confirms publishing/npm intent; otherwise keep private and still support git/local install.
- **References:** `package.json`; sibling manifests; Pi package docs; future remote URL placeholder.
- **Acceptance criteria:** Metadata is internally consistent and uses placeholder comments/implementation notes for remote until origin is provided; no metadata points to a non-existent remote as fact.
- **Guardrails:** Do not invent remote origin. Do not claim npm availability while package remains private or ownership is unknown. Do not remove provenance/license notice.
- **Verification:** `node -e "console.log(JSON.parse(require('fs').readFileSync('package.json','utf8')))"` or equivalent JSON parse; manual metadata review.

#### Task 2.2 — Audit runtime imports and dependency placement
- **What:** Align `peerDependencies`, `dependencies`, and `devDependencies` to actual runtime imports and Pi docs. Pi packages imported by extension code stay in `peerDependencies`; non-Pi runtime dependencies belong in `dependencies`; test/build tools belong in `devDependencies`.
- **References:** `extensions/fetch-tools.ts`, `extensions/fetch-tools/*.ts`, current `package.json`, Pi docs dependency section.
- **Acceptance criteria:** Package has enough installed dependencies for typecheck/tests and enough runtime dependency declarations for git install. Current imports to resolve include `@mariozechner/pi-coding-agent`, `@mariozechner/pi-tui`, and `@sinclair/typebox` unless implementation deliberately updates imports with evidence.
- **Guardrails:** Do not migrate namespace from `@mariozechner/*` to `@earendil-works/*` or from `@sinclair/typebox` to `typebox` without verifying the target Pi installation supports it and all imports/tests are updated. Do not put test-only packages in `dependencies`.
- **Verification:** `npm install` or package-manager equivalent after implementation; `npm run typecheck`; dependency review against `rg -n '^import|from ' extensions`.

#### Task 2.3 — Add standard scripts/config if absent
- **What:** Add `tsconfig.json`, test config, and scripts such as `typecheck`, `test`, and `check`; add Biome/lint only if intentionally adopting sibling lint baseline and config exists.
- **References:** sibling `tsconfig.json`, `vitest.config.ts`, `package.json` scripts in `../pi-system-prompt`, `../pi-mohawk`, `../pi-gizmo`, `../pi-dev-browser`.
- **Acceptance criteria:** `npm run typecheck`, `npm test`, and `npm run check` are defined and meaningful; configs include `extensions/**/*.ts` and `tests/**/*.ts`.
- **Guardrails:** Do not add scripts that fail because config is missing. Do not require networked/API tests for default test suite.
- **Verification:** `npm run typecheck`; `npm test`; `npm run check`.

### Phase 3 — Add Behavior-Preserving Tests

#### Task 3.1 — Test extension registration surface
- **What:** Add tests using a lightweight fake `ExtensionAPI` to assert default extension registers `web_search`, `code_search`, `fetch_content`, and `session_shutdown` cleanup handler.
- **References:** `extensions/fetch-tools.ts`, test examples from sibling repos if present.
- **Acceptance criteria:** Tests prove tool names, labels, key parameter schema presence, and command count/tool count are unchanged after move.
- **Guardrails:** Do not call network, Exa, GitHub, `git`, or `gh` in registration tests. Do not overfit to rendering internals beyond stable labels/names.
- **Verification:** `npm test`.

#### Task 3.2 — Test pure helper behavior where feasible
- **What:** Add focused tests for no-network functions or public execution error paths: `executeWebSearch` no-query, `executeCodeSearch` blank-query, `fetch_content` no URL through registered tool execute, and any exported pure parser if implementation exposes it without widening package API unnecessarily.
- **References:** `extensions/fetch-tools/search.ts`, `extensions/fetch-tools/code-search.ts`, `extensions/fetch-tools.ts`.
- **Acceptance criteria:** Tests lock current error messages/details for empty input and do not require external credentials.
- **Guardrails:** Do not export internals solely for tests unless the export is used or justified; avoid unused exports. Do not hide type errors.
- **Verification:** `npm test`.

#### Task 3.3 — Plan optional integration smoke tests behind environment gates
- **What:** Add or document non-default tests for real Exa/GitHub fetch behavior, gated by env vars such as `EXA_API_KEY` and network availability.
- **References:** `README.md`, test docs/config, `exa.ts`, `extract.ts`, `github-extract.ts`.
- **Acceptance criteria:** Default tests stay offline; optional smoke command clearly documents prerequisites and expected outcomes.
- **Guardrails:** Do not make CI depend on paid API keys or public network stability unless explicitly configured.
- **Verification:** Documented command only unless env is available, e.g. `EXA_API_KEY=... npm run test:integration` if added.

### Phase 4 — Documentation and Install Surface

#### Task 4.1 — Update README for new structure and preserved features
- **What:** Rewrite/update README install and repo-local registration sections to reflect repo-root package shape, `extensions/` layout, local install, and remote placeholder.
- **References:** `README.md`, Pi package docs, sibling READMEs.
- **Acceptance criteria:** README documents all three tools, the librarian skill, Exa config sources, GitHub behavior, local path install/registration, and says remote git install is pending until origin is provided.
- **Guardrails:** Do not document unsupported npm install. Do not remove provenance section. Do not claim remote URL until user provides it.
- **Verification:** `rg -n 'web_search|code_search|fetch_content|librarian|EXA_API_KEY|web-search.json|github|pi install|remote|origin' README.md`; manual readback.

#### Task 4.2 — Add CHANGELOG/NOTICE if needed for sibling parity and provenance
- **What:** Add `CHANGELOG.md` with initial restructuring entry and add `NOTICE.md` only if license/provenance warrants a separate notice beyond README/LICENSE.
- **References:** `README.md` provenance, `LICENSE`, sibling `CHANGELOG.md`/`NOTICE.md` patterns.
- **Acceptance criteria:** Package artifacts preserve upstream/source provenance and explain behavior-preserving restructure.
- **Guardrails:** Do not alter legal license text casually. Do not omit existing provenance from README.
- **Verification:** `npm pack --dry-run --json` confirms notice/changelog included if added; manual review.

### Phase 5 — Git/Remote Readiness

#### Task 5.1 — Initialize local git only with user approval if repo remains non-git
- **What:** Because current inspection showed no `.git`, decide with user whether to run `git init` and create initial commit after implementation.
- **References:** repo root, future remote origin.
- **Acceptance criteria:** Git initialization is explicit and not accidental; `.gitignore` exists before commit; no generated artifacts are staged.
- **Guardrails:** Do not commit, branch, or add remote without explicit user request. Do not destroy unrelated files.
- **Verification:** `git status --short`; `git ls-files` after initialization/staging if approved.

#### Task 5.2 — Prepare remote-origin placeholder steps
- **What:** Document commands to run after user provides remote origin.
- **References:** future remote URL; `package.json` repository/homepage/bugs fields; README install section.
- **Acceptance criteria:** Plan includes placeholder commands: `git remote add origin <REMOTE_URL>` or `git remote set-url origin <REMOTE_URL>`, update package metadata/README to exact URL, push branch/tag as requested, then verify remote install.
- **Guardrails:** Do not guess `<REMOTE_URL>`. Do not publish npm unless separately requested.
- **Verification:** `git remote -v`; `git ls-remote <REMOTE_URL>`; post-push `pi install git:<REMOTE_SPEC>` in isolated environment.

### Phase 6 — Verification and Release Gates

#### Task 6.1 — Local static verification
- **What:** Run package and TypeScript checks after implementation.
- **References:** `package.json`, `tsconfig.json`, `extensions/`, `skills/`, `tests/`.
- **Acceptance criteria:** Typecheck and tests pass; pack dry-run contains expected files and excludes stale root TS files.
- **Guardrails:** Do not mark complete with failing checks unless blocker is reported with exact output.
- **Verification:** `npm run typecheck`; `npm test`; `npm run check`; `npm pack --dry-run --json`.

#### Task 6.2 — Local Pi package discovery smoke
- **What:** Verify Pi can load package resources from local path without relying on stale global settings.
- **References:** Pi docs local path install; package root.
- **Acceptance criteria:** In a temp project and preferably temp HOME, local path install/list/config shows extension and skill resources from this repo; tools are available in Pi session.
- **Guardrails:** Avoid false pass from existing global `~/.pi/agent/settings.json`; use isolated project/HOME where practical.
- **Verification:** Example commands to adapt to local environment: `tmp=$(mktemp -d)`, `HOME=$tmp/home pi install -l /Users/magimetal/Dev/pi/pi-fetch-tools`, `HOME=$tmp/home pi list`, `HOME=$tmp/home pi config` or a scripted Pi startup smoke if available.

#### Task 6.3 — Runtime smoke checks
- **What:** Exercise non-network and optionally networked behavior through Pi or test harness.
- **References:** registered tools, Exa/GitHub docs in README.
- **Acceptance criteria:** Empty-input errors return expected messages; with valid credentials/network, `web_search`, `code_search`, and `fetch_content` work on representative URLs including `https://example.com` and a small GitHub repo/blob/tree.
- **Guardrails:** Do not require credentials for baseline completion unless user wants full live smoke. Do not mutate `~/.pi/web-search.json`.
- **Verification:** Offline tests from Phase 3; optional manual Pi calls: `web_search({ query: "example domain" })`, `code_search({ query: "TypeScript fetch AbortSignal example" })`, `fetch_content({ url: "https://example.com" })`, `fetch_content({ url: "https://github.com/octocat/Hello-World" })`.

#### Task 6.4 — Remote git install verification after origin is provided
- **What:** After user supplies remote and code is pushed, verify install from exact remote/ref.
- **References:** remote URL, Pi package docs git install, `package.json` metadata.
- **Acceptance criteria:** Fresh isolated install from remote loads extension and skill; package list identifies remote source; runtime smoke matches local behavior.
- **Guardrails:** Do not perform before remote exists. Do not rely on local path for remote proof.
- **Verification:** `HOME=$(mktemp -d) pi install git:<REMOTE_SPEC>@<REF>` or `pi -e git:<REMOTE_SPEC>@<REF>`; `pi list`; Pi startup/resource check.

## Risks and Controls

- **Import namespace mismatch:** Current code imports `@mariozechner/*` and `@sinclair/typebox`, while newer sibling docs/examples sometimes use `@earendil-works/*` and `typebox`. Control: preserve current imports unless target Pi version decision proves migration is required; let typecheck catch gaps.
- **Runtime dependency omission for git installs:** Git installs run dependency installation and need runtime deps declared correctly. Control: audit imports and place non-Pi runtime deps in `dependencies`, Pi core packages in `peerDependencies`, dev tooling in `devDependencies`.
- **False package verification from local/global settings:** Existing Pi settings could load another package. Control: use temp project/HOME for install smoke.
- **Behavior drift during file moves:** Many relative imports and output strings can shift accidentally. Control: move first, test registration/error paths, manual diff against root originals.
- **Network/API flakiness:** Exa/GitHub live checks can fail for environment reasons. Control: keep default tests offline and mark live smoke optional/credential-gated.
- **No git metadata currently observed:** Remote readiness cannot be completed as a git operation until repo is initialized or current `.git` appears. Control: make git initialization/remote addition explicit user-approved operational steps.

## Key Assumptions

- The intended standard is the sibling repo-root package layout with `extensions/` and optional `skills/`, not a nested `packages/pi-fetch-tools` workspace layout.
- Preserving functionality is higher priority than modernizing import namespaces or dependency brands.
- Remote origin will be provided later and should not be guessed.
- No existing tool or skill is obsolete based on current evidence.

## Open Questions / Unknowns

- **Unknown:** Canonical remote URL and whether npm publishing is desired.
- **Unknown:** Target Pi package namespace/version for this repo (`@mariozechner/*` vs `@earendil-works/*`, `@sinclair/typebox` vs `typebox`) if current local runtime differs from code imports.
- **Unknown:** Whether user wants git initialized in this currently non-git directory or plans to place these files into another repository.
