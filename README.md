# pi-fetch-tools

Pi package for Exa-backed web search, code search, and bounded page/GitHub content fetching.

Repo root is the package root. Runtime source lives in `extensions/` and is loaded directly by Pi as TypeScript.

## Install

From GitHub:

```bash
pi install git@github.com:magimetal/pi-fetch-tools.git
# or project-local
pi install -l git@github.com:magimetal/pi-fetch-tools.git
```

Repository: https://github.com/magimetal/pi-fetch-tools

From local checkout:

```bash
pi install /absolute/path/to/pi-fetch-tools
# or project-local
pi install -l /absolute/path/to/pi-fetch-tools
```

## Tools

This package registers three tools:

- `web_search` — Exa-backed web search. Uses Exa API when `EXA_API_KEY` or `~/.pi/web-search.json` `exaApiKey` exists. Otherwise uses Exa MCP at `https://mcp.exa.ai/mcp`.
- `code_search` — Exa-backed research helper. Runs Exa search for code-oriented sources, then may fetch top result pages for extra context.
- `fetch_content` — readable extraction for normal web pages plus GitHub clone/API fallback.

## Boundary

Package stays intentionally small: Exa search plus page and GitHub fetching only.

Not included:

- Perplexity
- Gemini
- PDF extraction
- YouTube or local video extraction
- Chrome cookie flows
- curator flows

## Tool examples

```ts
web_search({ query: "HTTP caching semantics" })
web_search({
  queries: [
    "React server components caching",
    "Next.js cache invalidation patterns"
  ],
  numResults: 5,
  recencyFilter: "month",
  includeContent: true
})

code_search({ query: "React useEffect cleanup pattern" })

fetch_content({ url: "https://developer.mozilla.org/en-US/docs/Web/HTTP" })
fetch_content({ url: "https://github.com/octocat/Hello-World" })
fetch_content({
  urls: [
    "https://developer.mozilla.org/en-US/docs/Web/HTTP",
    "https://github.com/octocat/Hello-World"
  ]
})
```

## GitHub behavior

GitHub URLs do not use generic HTML scraping first.

- repo root URLs return clone/API structure plus README
- `/tree/...` URLs return directory listing
- `/blob/...` URLs return file content when possible
- large repos fall back to GitHub API view unless `forceClone: true`
- commit SHA URLs use GitHub API view

Optional GitHub clone settings live at `~/.pi/web-search.json` under `githubClone`:

```json
{
  "githubClone": {
    "enabled": true,
    "maxRepoSizeMB": 350,
    "cloneTimeoutSeconds": 30,
    "clonePath": "/tmp/pi-github-repos"
  }
}
```

## Development

```bash
npm install
npm run typecheck
npm test
npm run check
npm pack --dry-run --json
```

Expected package contents include `extensions/`, `README.md`, `LICENSE`, and `CHANGELOG.md`. Root TypeScript sources and build output are not packaged.

## Provenance

This package is a bounded local derivative of source package `pi-web-access`:

- Source repo: `https://github.com/nicobailon/pi-web-access`
- Local source read during implementation: `/Users/magimetal/Dev/_third-party/pi-web-access`

Substantial logic for Exa access, page extraction, GitHub clone/API fallback, and RSC extraction was adapted from that MIT-licensed source. See `LICENSE` for retained notice.
