import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { isAdmin, preferredUsername, logout } from '../auth/oidc.js';

// Admin shell — left-nav layout that hosts the per-operation panels
// (Mint Token, Create Project) via nested router-view. Renders only
// the navigation chrome + claims; the active operation lives in the
// nested route.
//
// Role gating here is UX-only — non-admins see a "no admin access"
// message instead of the panel list. The actual enforcement is
// tyr's JWT validation; this just avoids showing buttons that would
// 403 on click.
export default {
  setup() {
    const route = useRoute();
    const isMintRoute = computed(() => route.name === 'admin-mint-token');
    const isCreateProjectRoute = computed(() => route.name === 'admin-create-project');
    return { isAdmin, preferredUsername, logout, isMintRoute, isCreateProjectRoute };
  },
  template: /* html */ `
    <section class="admin-pane">
      <header class="admin-header">
        <h1 class="admin-title">Admin</h1>
        <div class="admin-user" v-if="preferredUsername">
          <span class="admin-user-name">{{ preferredUsername }}</span>
          <span v-if="isAdmin" class="admin-role-chip">admin</span>
          <button type="button" class="admin-logout" @click="logout">log out</button>
        </div>
      </header>
      <div v-if="!isAdmin" class="admin-no-access">
        <p>You're signed in but don't carry the <code>admin</code> realm role on this Keycloak account. Admin operations require it.</p>
        <p>Contact a WatcherVault operator if you should have it. Returning to the catalog won't lose any state.</p>
        <p><router-link to="/" class="admin-back-link">← back to catalog</router-link></p>
      </div>
      <div v-else class="admin-shell">
        <nav class="admin-nav" aria-label="admin operations">
          <router-link to="/admin/mint-token" class="admin-nav-link" :class="{ active: isMintRoute }">Mint agent token</router-link>
          <router-link to="/admin/create-project" class="admin-nav-link" :class="{ active: isCreateProjectRoute }">Create project</router-link>
        </nav>
        <main class="admin-main">
          <router-view />
        </main>
      </div>
    </section>
  `,
};
