import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { search, health, catalogTab, includeDeleted } from '../store.js';
import { isConfigured as isOidcConfigured } from '../auth/oidc.js';
import ProjectPicker from './ProjectPicker.js';

export default {
  components: { ProjectPicker },
  setup() {
    const route = useRoute();
    const isTemplatesRoute = computed(() =>
      route.name === 'templates' || route.name === 'template'
    );
    const isAdminRoute = computed(() =>
      route.path.startsWith('/admin')
    );
    // Admin link visibility is gated on Keycloak being configured at
    // all (otherwise clicking it goes straight to a console warn +
    // home redirect via the navigation guard). Always-visible vs
    // conditional-on-signed-in was the open trade-off in #85's
    // proposal comment; defaulting to always-visible-when-configured
    // because hiding it for unauthenticated users hides the affordance
    // and forces a user to know the URL.
    const showAdminLink = isOidcConfigured;

    // The three catalog tabs (Parts / Interfaces / Connections) all share the
    // same layout — the active state and the CatalogPane filter are both
    // driven by `catalogTab` in the store.
    //
    // Synchronization with the route: when the user navigates to /interfaces
    // or /connections (header link click), pull `catalogTab` to match. The
    // detail routes (/parts/:name, /contracts/:id, /projects/:name) don't
    // update `catalogTab` — they live within whichever tab the user was last
    // on, so the catalog filter stays put when drilling into entities.
    watch(
      () => route.name,
      (name) => {
        if (name === 'home') catalogTab.value = 'parts';
        else if (name === 'interfaces') catalogTab.value = 'interfaces';
        else if (name === 'connections') catalogTab.value = 'connections';
        // Other routes leave catalogTab unchanged.
      },
      { immediate: true }
    );

    const isPartsTabActive = computed(() =>
      !isTemplatesRoute.value && catalogTab.value === 'parts'
    );
    const isInterfacesTabActive = computed(() =>
      !isTemplatesRoute.value && catalogTab.value === 'interfaces'
    );
    const isConnectionsTabActive = computed(() =>
      !isTemplatesRoute.value && catalogTab.value === 'connections'
    );

    const dotClass = computed(() => {
      const h = health.value;
      if (h.status === 'unknown') return 'health-unknown';
      if (h.status === 'down') return 'health-down';
      if (h.status === 'ok' && h.db === 'reachable') return 'health-ok';
      return 'health-degraded';
    });

    const dotTitle = computed(() => {
      const h = health.value;
      if (h.status === 'unknown') return 'API health: unknown';
      if (h.status === 'down') return 'API unreachable';
      return `API ${h.version} · status ${h.status} · db ${h.db}`;
    });

    function toggleDeleted() {
      includeDeleted.value = !includeDeleted.value;
    }

    return {
      search, health, dotClass, dotTitle, isTemplatesRoute, isAdminRoute, showAdminLink,
      isPartsTabActive, isInterfacesTabActive, isConnectionsTabActive,
      includeDeleted, toggleDeleted,
    };
  },
  template: /* html */ `
    <header id="app-header">
      <div class="wordmark">WatcherVault</div>
      <nav class="header-nav" aria-label="primary">
        <router-link to="/" class="header-link" :class="{ active: isPartsTabActive }">Parts</router-link>
        <router-link to="/interfaces" class="header-link" :class="{ active: isInterfacesTabActive }">Interfaces</router-link>
        <router-link to="/connections" class="header-link" :class="{ active: isConnectionsTabActive }">Connections</router-link>
        <router-link to="/templates" class="header-link" :class="{ active: isTemplatesRoute }">Templates</router-link>
        <router-link v-if="showAdminLink" to="/admin" class="header-link header-link-admin" :class="{ active: isAdminRoute }">Admin</router-link>
      </nav>
      <input
        v-if="!isTemplatesRoute && !isAdminRoute"
        v-model="search"
        id="search"
        type="search"
        placeholder="Search catalog…"
        autocomplete="off"
        spellcheck="false"
      />
      <project-picker v-if="!isTemplatesRoute && !isAdminRoute" />
      <button
        v-if="!isTemplatesRoute && !isAdminRoute"
        type="button"
        class="deleted-toggle"
        :class="{ active: includeDeleted }"
        @click="toggleDeleted"
        :title="includeDeleted
          ? 'showing soft-deleted parts/contracts (muted). Click to hide.'
          : 'hiding soft-deleted parts/contracts. Click to show them muted alongside active rows.'"
      >
        <span class="deleted-toggle-icon">⌫</span>
        <span class="deleted-toggle-label">deleted</span>
      </button>
      <div class="header-meta">
        <span v-if="health.version" class="api-version">tyr {{ health.version }}</span>
        <span class="health-dot" :class="dotClass" :title="dotTitle"></span>
      </div>
    </header>
  `,
};
