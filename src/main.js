import { createApp, watch } from 'vue';
import App from './App.js';
import router from './router.js';
import * as api from './api.js';
import { health, fatal, retryNonce } from './store.js';

// Bridge real-path OIDC redirects into the hash router. Keycloak (and
// OAuth in general) requires `redirect_uri` to be a fragment-less URL,
// so the SPA registers `/admin/callback` as a real path. nginx serves
// index.html for that path via the existing `try_files` SPA fallback;
// here we detect the OAuth params on the literal pathname and rewrite
// them onto the hash route so vue-router can dispatch to AdminCallback.
// Same pattern as the canonical "auth-callback bridge" for hash-mode SPAs.
function bridgeOidcCallback() {
  if (window.location.pathname !== '/admin/callback') return;
  const params = window.location.search;
  if (!params.includes('code=') && !params.includes('error=')) return;
  // Use replaceState so the redirected URL doesn't accumulate in
  // browser history. Vue Router's hash mode reads from `location.hash`.
  window.history.replaceState(null, '', '/#/admin/callback' + params);
}

async function start() {
  bridgeOidcCallback();

  try {
    await api.loadConfig();
  } catch (e) {
    fatal.value = `Failed to load config.json: ${e.message}`;
  }

  createApp(App).use(router).mount('#app');

  // Compose a probe-failure banner based on the HTTP status. titan-tyr 3.0.0
  // (#75) introduces per-caller auth + a new 403 code for scope-insufficient
  // requests, so the previous "unreachable" copy is misleading when the
  // server was reached and rejected the token. Each branch yields a
  // distinct, accurate fatal message; per-call surfaces (catalog, graph,
  // detail panes) already render `error.detail` inline, so 403s on those
  // paths surface verbatim without a separate code path here.
  function probeFatalMessage(e) {
    const base = api.getConfig().tyrBaseUrl;
    const detail = e.detail || e.message;
    if (e.status === 401) {
      return `titan-tyr rejected the bearer token at ${base} — re-mint the per-caller token via ops (#75). Detail: ${detail}`;
    }
    if (e.status === 403) {
      return `titan-tyr returned 403 (permission insufficient) at ${base} — ${detail}`;
    }
    // 0 = network error (couldn't reach the server); other non-2xx = server
    // is up but health probe itself returned a non-ok status. Both read as
    // "something between us and the API is wrong" — the old "unreachable"
    // copy is close enough for both.
    return `titan-tyr unreachable at ${base} — ${detail}`;
  }

  async function probeHealth() {
    try {
      health.value = await api.health();
      if (
        fatal.value && (
          fatal.value.startsWith('titan-tyr unreachable') ||
          fatal.value.startsWith('titan-tyr rejected') ||
          fatal.value.startsWith('titan-tyr returned 403')
        )
      ) fatal.value = null;
    } catch (e) {
      health.value = { status: 'down', version: '', db: '' };
      fatal.value = probeFatalMessage(e);
    }
  }

  probeHealth();
  setInterval(probeHealth, 30000);
  watch(retryNonce, probeHealth);
}

start();
