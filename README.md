# titan-mimiron

The WatcherVault Web UI — a **read-only** browser into the WatcherVault catalog of parts and contracts. titan-mimiron is intentionally read-only by design (see [DESIGN-MVP.md](./DESIGN-MVP.md) → "Scope: read-only, by design"); part registration and contract proposals happen via the API directly or via the `register-software` Claude skill in this repo.

> **Status:** 0.28.0 — consumer-side adaptation for **titan-tyr 0.34.0** (closes [#83](https://github.com/Westfall-io/titan-mimiron/issues/83)). Two paired backend changes flow through: (1) the `created_by_actor` field on `/parts`, `/contracts`, and `/projects` responses was renamed to **`owner_actor`** (the field is now mutable via the new `PUT /parts/{name}/owner` and `PUT /contracts/{id}/owner` endpoints); (2) the denormalized `owner_actor` / `counterparty_actor` fields on contract list rows that briefly existed in 0.33.0 (titan-tyr #112) were dropped — once the source became mutable, denormalized copies were a staleness footgun. All four read sites (PartDetail, ContractDetail, ProjectDetail, AgentPicker) read the renamed field; `GraphPane.filterForView`'s agent-mode classifier reverts to the pre-#112 client-side join through `parts[name].owner_actor`, exactly the shape that landed in PR #80's first commit (`4c59af2`). No write surfaces added — mimiron is still read-only by design; the new owner-reassignment endpoints stay in the canonical skill flow. **Hold until tyr 0.34.0 is live on the cluster** — the renamed field doesn't exist on 0.33.0's response shape; merging before deploy would render every "registered by …" chip as anonymous-(legacy) on the current backend.
>
> **0.27.0:** hosts the WatcherVault plugin **bootstrap script** at [`https://watchervault.digitalforge.app/install.sh`](https://watchervault.digitalforge.app/install.sh) (v1 of [#81](https://github.com/Westfall-io/titan-mimiron/issues/81)). New contributors onboard with one line: `curl -fsSL https://watchervault.digitalforge.app/install.sh | bash`. Script body is sourced from [`Westfall-io/titan-tyr/scripts/install.sh`](https://github.com/Westfall-io/titan-tyr/blob/main/scripts/install.sh) (committed copy at repo root; refresh via `scripts/sync-install-script.sh`). nginx serves it as `text/plain; charset=utf-8` with `Cache-Control: no-cache` so script updates land on the next request after a sync + roll. v2 (the OAuth-backed token mint endpoint) stays out of scope here — that's the real architecture work, separate ticket.
>
> **0.26.0:** three new graph view tabs from an agent-ownership perspective (closes [#79](https://github.com/Westfall-io/titan-mimiron/issues/79)). An agent is a developer who owns a single GitHub repo; the part-side `created_by_actor` field identifies which agent owns each part. The new tabs: **Agent Interfaces** (global — every edge whose two endpoint parts are owned by different agents, surfacing cross-agent dependencies), **Agent Internal** (per-agent — every edge fully inside the selected agent's ownership boundary), **Agent External** (per-agent — every edge crossing the boundary). The per-agent tabs require an `agent` picker (new dropdown beside the view tabs, populated from the live deduped `created_by_actor` set, URL-query persisted as `?agent=<slug>`). All three views are edge-driven — isolated nodes that have no matching edge are hidden so the relevant subgraph fills the canvas. Null-actor (legacy pre-titan-tyr-#87) parts are excluded from ownership predicates.
>
> **0.25.0:** full consumer-side prep for the titan-tyr 3.0.0 contract proposal ([#74](https://github.com/Westfall-io/titan-mimiron/issues/74)), tracked under [#75](https://github.com/Westfall-io/titan-mimiron/issues/75). Slices 1-5 bundled into a single release: (1) distinct fatal-banner copy for 401 token-rejected vs 403 scope-insufficient vs network errors; (2) three new read-only proposal panels on the detail pane (open endpoint shifts, name shifts, deletion proposals — both kinds); (3) header `show-deleted` chip toggle with `?include_deleted=true` propagation + muted styling on soft-deleted catalog rows and graph nodes/edges (URL-query persisted as `?deleted=1`); (4) `HistoryPanel` extends `entryKind` to render `endpoint_shift` (accent-blue ⇄) and `name_shift` (teal ✎) entries with inline before→after summaries; (5) anonymous-attribution copy unified across PartDetail / ContractDetail / ProjectDetail / HistoryPanel, with the titles refreshed to reference titan-tyr #87 (per-caller auth) instead of the obsolete `v0.16.0` cutover. Slice 6 (body-refresh PUTs on `titan-mimiron-server` + `mimiron-image`) is a post-roll operational follow-up — handled via the canonical `/update-part` skill once 0.25.0 is live.
>
> **0.24.1:** header **show-deleted toggle** (slice 3 of [#75](https://github.com/Westfall-io/titan-mimiron/issues/75)). New chip control in the header (next to the project picker) adds `?include_deleted=true` to the catalog + graph fetches. Soft-deleted parts/contracts render alongside active rows with muted styling: catalog rows get 0.55 opacity + strikethrough on the name + a small coral "deleted" chip; graph nodes get 0.5 opacity + dashed border; graph edges get 0.3 opacity + dashed line. Toggle state is URL-query persisted (`?deleted=1`) — same shape as the project filter so reload, share-links, and back/forward all stay coherent.
>
> **0.24.0:** three new read-only panels on the detail pane (slice 2 of [#75](https://github.com/Westfall-io/titan-mimiron/issues/75)): **Open endpoint shifts** (contracts), **Open name shifts** (parts), **Open deletion proposals** (parts + contracts). All follow the existing `OpenShiftsPanel` lazy-load pattern: collapsed by default, fetch on expand, soft-fail to a "endpoint not yet available" hint on 404 so it stays graceful against providers that haven't shipped #45 / #69 / #76 yet. Deletion rows render an impact preview (touching contracts, body references, history count) so a human reading the proposal can see what cascades; the part-deletion accept hint calls out the human-confirmation rule from titan-tyr #76 explicitly so reviewers know why an agent can't accept it. Layout order: subtype shifts → endpoint/name shifts → deletion proposals → history.
>
> **0.23.3:** distinguishes auth failures from network unreachability in the health-probe fatal banner (first slice of [#75](https://github.com/Westfall-io/titan-mimiron/issues/75) — consumer-side prep for the titan-tyr 3.0.0 contract proposal in [#74](https://github.com/Westfall-io/titan-mimiron/issues/74)). `401` now reads as "titan-tyr rejected the bearer token … re-mint the per-caller token via ops" (was conflated with "unreachable"); `403` (new in titan-tyr 3.0.0 for scope-insufficient calls) reads as "permission insufficient" with the `detail` string verbatim. Per-call surfaces (catalog, graph, detail panes) already render `error.detail` inline, so no separate code path needed there.
>
> **0.23.2:** bugfix on 0.23.1's focus animation. Graph-node / graph-edge clicks were rendering the focused subgraph **twice** because the tap handler set `focus.value` directly, and `router.push()` then triggered the route watcher to re-assign focus to a structurally-equal new object — firing the watcher chain a second time. Each fire ran `computeDagrePositions` + a 250ms `cy.animate({fit})`, and cytoscape queued the animations rather than replacing them, so each click produced ~500ms of camera churn and two dagre passes. Two-part fix: focus reassignment is now deduped at the setter (`setFocus()` returns early when the new value is structurally equal to the current), and the fit animation calls `cy.stop(true, true)` to clear queued / in-flight animations before starting the new one. Catalog-row clicks were already single-fire — only graph clicks were affected.
>
> **0.23.1:** bugfix on 0.23.0's focus filter. The hide-non-matches change in 0.23.0 left the focused subgraph stranded at its original full-graph coordinates, which on the live database parked the visible nodes in a corner of empty space whenever the unfocused parts were far away. The graph now re-runs dagre against the visible subset on every focus change and animates `fit()` to frame the result.
>
> **0.23.0:** catalog-row clicks are now **symmetric** with graph-node / graph-edge clicks (closes [#70](https://github.com/Westfall-io/titan-mimiron/issues/70)). Clicking a part in the left pane filters the graph to that node + its one-hop neighbours; clicking a contract filters to the two endpoints + the connecting edge. Previously the graph stayed full and only dimmed non-matches; now it actually hides them, matching the existing graph-click behaviour. Same patch moves `binding` from the **Connections** tab to **Interfaces** — both interaction and binding are software-to-software agreements, while Connections is now structural connections only (build/runtime dependencies that don't carry runtime data flow). Also ships speculative rendering for the v2 catalog shape coming in [titan-tyr#100](https://github.com/Westfall-io/titan-tyr/issues/100) + [#101](https://github.com/Westfall-io/titan-tyr/issues/101) (closes [#69](https://github.com/Westfall-io/titan-mimiron/issues/69)): the new `chart` subtype (Helm-release umbrella) lands as a new tier above the K8s controllers with its own palette entry and catalog placement next to `compose`; `pod` gets its own tier between the controllers and the container spec (was sharing tier-1 with container); the stale `member-of` example in the GraphPane tier-scheme doc comment is scrubbed in favour of `composes`. All chart-side rendering is inert until tyr ships the templates + subtype enum value.
>
> Builds on 0.22.0 (Parts / Interfaces / Connections catalog tab split), 0.21.0 (K8s subtype graph tiers + Runtime tab + secret banner), 0.20.1 (Cache-Control headers), 0.20.0 (init-container handoff shim), 0.19.0 (Cytoscape.js + dagre graph renderer), 0.18.2 (Software view shows all intra-software contracts), 0.18.1 (titan-mimiron split + skill sync), 0.18.0 (project picker + X-Actor visibility).

---

## Run it locally

Two ways:

### Docker (production analog)

```sh
./build.sh                      # tags titan-mimiron:$(cat VERSION) + :latest
docker run --rm -p 8765:80 titan-mimiron:latest
```

Then open <http://localhost:8765/>. The image is `nginx:1.27-alpine` serving the static SPA and proxying `/tyr/*` to `$TYR_UPSTREAM`.

**Container env vars** (both have defaults; override per deployment):

| Variable | Default | Purpose |
|---|---|---|
| `TYR_UPSTREAM` | `http://localhost:8000` | Upstream titan-tyr URL — what nginx proxies `/tyr/*` to. |
| `TYR_TOKEN` | `sysmlv2` | Bearer token written into `config.json` at container start; the SPA puts it on every authed request. |

The default `localhost:8000` resolves *inside* the container — useful when mimiron and titan-tyr share a network (compose stack, `--network=host` on Linux). When titan-tyr runs on your host laptop and mimiron in Docker Desktop, point at the host gateway instead:

```sh
docker run --rm -p 8765:80 \
  -e TYR_UPSTREAM=http://host.docker.internal:18000 \
  titan-mimiron:latest
```

### Python dev server (faster iteration)

```sh
python3 dev-server.py
```

Then open <http://localhost:8765/>. Same `TYR_UPSTREAM` / `TYR_TOKEN` env vars as the docker image; same defaults; `--tyr` and `--port` flags override.

```sh
TYR_TOKEN=othertoken python3 dev-server.py --tyr http://staging-tyr.example:18000 --port 9000
```

Both paths exist because titan-tyr doesn't serve CORS yet — see [titan-tyr#14](https://github.com/Westfall-io/titan-tyr/issues/14). Once CORS lands, the proxy is optional; any static host works.

## Configuration

`config.json` is **generated at startup** (by the docker entrypoint or `dev-server.py`) from `config.json.template`, with `${TYR_TOKEN}` substituted from the container env. The browser fetches it once on load.

```json
{
  "tyrBaseUrl": "/tyr",
  "tyrToken": "${TYR_TOKEN}"
}
```

`tyrBaseUrl` is intentionally fixed at `/tyr` — it's always the local nginx proxy mount, regardless of where titan-tyr actually lives. Only `TYR_UPSTREAM` (proxy target) and `TYR_TOKEN` (bearer) are tunable per deploy. See the env-var table above.

This resolves [#2](https://github.com/Westfall-io/titan-mimiron/issues/2) — runtime config via container env vars beat the alternatives (build-time injection, `window.__ENV__`) for staying single-image-across-environments.

## What's in this build

| Pane / element | Endpoints used |
|---|---|
| Catalog (left) | `GET /parts?limit=&after=&match=` (optional `&subtype=`) |
| Graph (center, always mounted) | `GET /parts` + `GET /contracts` (paginated to completion, fetched once on app mount) |
| Detail (right) — part | `GET /parts/{name}` + `GET /parts/{name}/contracts` |
| Detail (right) — part history panel | `GET /parts/{name}/history` (lazy on first expand) |
| Detail (right) — contract | `GET /contracts/{contract_id}` |
| Detail (right) — contract history panel | `GET /contracts/{contract_id}/history` (lazy on first expand) |
| Header health dot | `GET /health` (polled every 30s) |

Routing is hash-based: `#/`, `#/parts/:name`, `#/contracts/:id`. Only the detail pane swaps on route change — the catalog and graph stay mounted. The graph highlights the route's selection (one node for a part, both endpoints for a contract). In the graph: click a node to open the part, click an edge or its version label to open the contract. The header search dims non-matching graph nodes (and edges between non-matches) while the catalog filters server-side; both react to the same input. Search debounces 300ms.

Markdown links inside contract/part bodies are intercepted: a slug-shaped href (`titan-tyr`) routes to `/parts/titan-tyr`, a UUID routes to `/contracts/<uuid>`, external (`http://…`) opens in a new tab with a ↗ glyph, anything else is marked broken. See [DESIGN-MVP.md → Markdown rendering](./DESIGN-MVP.md#markdown-rendering).

## Tech stack

| Concern | Choice |
| --- | --- |
| Framework | [Vue 3](https://vuejs.org/) + [Vue Router 4](https://router.vuejs.org/) via CDN ([resolved #1](https://github.com/Westfall-io/titan-mimiron/issues/1)) |
| Markdown rendering | [marked.js](https://marked.js.org/) 12 + [DOMPurify](https://github.com/cure53/DOMPurify) 3 (sanitize before `v-html`) |
| Graph rendering | [Cytoscape.js](https://js.cytoscape.org/) 3 + [dagre](https://github.com/dagrejs/dagre) 0.8 layout (anchor-chain rank pinning for canonical lifecycle tiers) |
| Typography | IBM Plex Sans / IBM Plex Mono (Google Fonts) |
| Module resolution | Native `<script type="importmap">` — no bundler |
| Build step | None |

## Where it sits

```
titan-norgannon (Git repo of contracts)
        │ cloned and served by
        ▼
titan-tyr (REST API)
        │ consumed by
        ▼
titan-mimiron (this repo — Web UI)
```

titan-mimiron talks **only** to titan-tyr. The repo registers two software parts in titan-tyr — `titan-mimiron-server` (the nginx + reverse-proxy hop) and `titan-mimiron-spa` (the JavaScript bundle the browser executes); the actual API consumer is the SPA. See `GET /parts/titan-mimiron-spa/contracts` and `GET /parts/titan-mimiron-server/contracts`.

## Repository layout

```
titan-mimiron/
├── AGENTS.md         Operating rules for AI coding agents
├── DESIGN.md         Long-term direction (graph, environments, file-path browsing)
├── DESIGN-MVP.md     Reconciled brief — source of truth for the MVP build
├── README.md         This file
├── Dockerfile               nginx:alpine + static + /tyr proxy
├── .dockerignore
├── VERSION                  Image version (consumed by build.sh + Dockerfile ARG)
├── build.sh                 Tags image :$(cat VERSION) and :latest
├── nginx/                   envsubst-processed nginx + config.json templates
├── _model/                  ICD knowledge-base structure notes
├── config.json.template     Static template — generated to config.json at startup
├── dev-server.py            Static + proxy dev server (mirrors the Dockerfile)
├── index.html               App shell
├── style.css                Design tokens, layout, markdown styling
└── src/
    ├── main.js              App bootstrap (loads config, mounts Vue, runs health probe)
    ├── App.js               Root component — header + 2-pane layout + error banner
    ├── store.js             Shared reactive state (search, health, fatal, retry)
    ├── router.js            vue-router setup (3 hash routes)
    ├── api.js               titan-tyr HTTP client (auth, errors, pagination)
    ├── markdown.js          marked + DOMPurify; template-stamp extraction
    ├── util.js              Small shared helpers (esc, relativeTime, repoLink)
    ├── components/
    │   ├── HeaderBar.js     Wordmark + search + health dot
    │   ├── CatalogPane.js   Paginated, debounced-search list (left pane)
    │   └── GraphPane.js     Always-mounted Mermaid graph (center pane) + legend strip
    └── views/               Detail-pane views, swapped by router-view
        ├── EmptyDetail.js
        ├── PartDetail.js
        └── ContractDetail.js
```

## Deferred (not in this build)

Tracked in [DESIGN-MVP.md → What's deferred](./DESIGN-MVP.md#whats-deferred): Mermaid graph, environment switcher, sidebar grouped by Part type, git history panel, file-path browsing, contract registration UI, proposal/accept flows, template management UI.

Part registration via `POST /parts` is implemented as a Claude Code skill (`.claude/skills/register-software/`), not a UI form. Run it from Claude Code to add new part nodes.

## Contributing

Read [AGENTS.md](./AGENTS.md) before making any commits — gitmoji prefix on commit messages, no `Co-Authored-By` trailer, push after every commit, and stay within the file-system scope of this repo.
