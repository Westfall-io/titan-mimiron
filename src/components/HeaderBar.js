import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { search, health, catalogTab } from '../store.js';
import ProjectPicker from './ProjectPicker.js';

export default {
  components: { ProjectPicker },
  setup() {
    const route = useRoute();
    const isTemplatesRoute = computed(() =>
      route.name === 'templates' || route.name === 'template'
    );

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

    return {
      search, health, dotClass, dotTitle, isTemplatesRoute,
      isPartsTabActive, isInterfacesTabActive, isConnectionsTabActive,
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
      </nav>
      <input
        v-if="!isTemplatesRoute"
        v-model="search"
        id="search"
        type="search"
        placeholder="Search catalog…"
        autocomplete="off"
        spellcheck="false"
      />
      <project-picker v-if="!isTemplatesRoute" />
      <div class="header-meta">
        <span v-if="health.version" class="api-version">tyr {{ health.version }}</span>
        <span class="health-dot" :class="dotClass" :title="dotTitle"></span>
      </div>
    </header>
  `,
};
