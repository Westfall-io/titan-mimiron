import { ref, watch } from 'vue';
import { PROJECT_NONE } from './api.js';

export const search = ref('');
export const health = ref({ status: 'unknown', version: '', db: '' });
export const fatal = ref(null);
export const retryNonce = ref(0);

export function retry() {
  fatal.value = null;
  retryNonce.value++;
}

// Project filter (provider v0.18.0+, mimiron 0.18.x). Three states:
//   null              → All projects (no filter — matches pre-2.5.0 behavior)
//   PROJECT_NONE      → Unprojected only (rows with NULL project_id)
//   '<slug>'          → A specific project's rows
//
// Persistence is via the URL query string (`?project=<slug|__none__>`) rather
// than localStorage so the filter is shareable, survives reloads, and stays
// in sync if the user opens multiple tabs. Hash-mode router puts query
// params after the hash (`#/parts/foo?project=bar`) so we look there first.
function readFromUrl() {
  // Try the hash query first (router operates in hash mode), then fall back
  // to the document query for direct deep-link cases.
  const sources = [];
  const hash = window.location.hash || '';
  const qIndex = hash.indexOf('?');
  if (qIndex >= 0) sources.push(new URLSearchParams(hash.slice(qIndex + 1)));
  if (window.location.search) sources.push(new URLSearchParams(window.location.search));
  for (const s of sources) {
    const v = s.get('project');
    if (v) return v;
  }
  return null;
}

export const project = ref(readFromUrl());

// Mirror project state into the URL query so reloads + share-links keep the
// filter. Hash-mode means we rewrite the hash itself; we replace history
// (not push) to avoid filling the back-stack on every change.
watch(project, (v) => {
  const hash = window.location.hash || '#/';
  const [path, query] = hash.split('?');
  const params = new URLSearchParams(query || '');
  if (v) params.set('project', v);
  else params.delete('project');
  const qs = params.toString();
  const next = qs ? `${path}?${qs}` : path;
  if (next !== hash) {
    history.replaceState(null, '', next);
  }
});

// Re-read on hash navigation so back/forward through the route stack also
// updates the picker. The hashchange event is the lowest-common-denominator
// signal for hash-mode routing; vue-router fires before this so by the time
// we read, the URL is settled.
window.addEventListener('hashchange', () => {
  const v = readFromUrl();
  if (v !== project.value) project.value = v;
});

export { PROJECT_NONE };

// Include-deleted toggle (titan-tyr #69 / #76, mimiron #75 slice 3). When
// on, list endpoints get `?include_deleted=true` and soft-deleted rows
// surface alongside active ones with muted styling so reviewers can audit
// what's been retired. URL-query persisted (`?deleted=1`) for the same
// reasons as the project filter: shareable, survives reload, multi-tab
// coherent. Off by default — the catalog reads as "current state" unless
// explicitly opted in.
function readDeletedFromUrl() {
  const sources = [];
  const hash = window.location.hash || '';
  const qIndex = hash.indexOf('?');
  if (qIndex >= 0) sources.push(new URLSearchParams(hash.slice(qIndex + 1)));
  if (window.location.search) sources.push(new URLSearchParams(window.location.search));
  for (const s of sources) {
    if (s.get('deleted') === '1') return true;
  }
  return false;
}

export const includeDeleted = ref(readDeletedFromUrl());

watch(includeDeleted, (v) => {
  const hash = window.location.hash || '#/';
  const [path, query] = hash.split('?');
  const params = new URLSearchParams(query || '');
  if (v) params.set('deleted', '1');
  else params.delete('deleted');
  const qs = params.toString();
  const next = qs ? `${path}?${qs}` : path;
  if (next !== hash) {
    history.replaceState(null, '', next);
  }
});

window.addEventListener('hashchange', () => {
  const v = readDeletedFromUrl();
  if (v !== includeDeleted.value) includeDeleted.value = v;
});

// Agent filter (#79). An agent is a developer who owns a single GitHub
// repository — identified by the `created_by_actor` value on parts and
// contracts (titan-tyr #54). Only meaningful when one of the agent-*
// graph views (agent-internal / agent-external) is active; the
// agent-interfaces view is global (no agent selection needed). URL-query
// persisted as `?agent=<slug>` for the same shareability reasons as the
// project filter.
function readAgentFromUrl() {
  const sources = [];
  const hash = window.location.hash || '';
  const qIndex = hash.indexOf('?');
  if (qIndex >= 0) sources.push(new URLSearchParams(hash.slice(qIndex + 1)));
  if (window.location.search) sources.push(new URLSearchParams(window.location.search));
  for (const s of sources) {
    const v = s.get('agent');
    if (v) return v;
  }
  return null;
}

export const agent = ref(readAgentFromUrl());

watch(agent, (v) => {
  const hash = window.location.hash || '#/';
  const [path, query] = hash.split('?');
  const params = new URLSearchParams(query || '');
  if (v) params.set('agent', v);
  else params.delete('agent');
  const qs = params.toString();
  const next = qs ? `${path}?${qs}` : path;
  if (next !== hash) {
    history.replaceState(null, '', next);
  }
});

window.addEventListener('hashchange', () => {
  const v = readAgentFromUrl();
  if (v !== agent.value) agent.value = v;
});

// Catalog left-pane tab — drives both the header active-state highlight and
// the CatalogPane section filter. Three values: 'parts' (default), 'interfaces'
// (interaction contracts only), 'connections' (binding + connection contracts).
//
// Persisted to localStorage so the user's last-clicked tab stays sticky across
// reloads AND across navigation through entity detail pages (/parts/foo,
// /contracts/abc, /projects/xyz don't have an inherent tab; we keep the last
// header-clicked tab active so the catalog filter is preserved).
const CATALOG_TAB_KEY = 'mimiron.catalog.tab';
const CATALOG_TABS = ['parts', 'interfaces', 'connections'];

function loadCatalogTab() {
  try {
    const v = localStorage.getItem(CATALOG_TAB_KEY);
    return CATALOG_TABS.includes(v) ? v : 'parts';
  } catch {
    return 'parts';
  }
}

export const catalogTab = ref(loadCatalogTab());

watch(catalogTab, (v) => {
  try { localStorage.setItem(CATALOG_TAB_KEY, v); } catch { /* storage disabled */ }
});
