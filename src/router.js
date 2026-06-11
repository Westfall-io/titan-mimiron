import { createRouter, createWebHashHistory } from 'vue-router';
import EmptyDetail from './views/EmptyDetail.js';
import PartDetail from './views/PartDetail.js';
import ContractDetail from './views/ContractDetail.js';
import EmptyTemplate from './views/EmptyTemplate.js';
import TemplateDetail from './views/TemplateDetail.js';
import ProjectDetail from './views/ProjectDetail.js';
import AdminHome from './views/AdminHome.js';
import AdminCallback from './views/AdminCallback.js';
import MintTokenView from './views/admin/MintTokenView.js';
import CreateProjectView from './views/admin/CreateProjectView.js';
import { isAuthed, initiateLogin, isConfigured } from './auth/oidc.js';

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: EmptyDetail, name: 'home' },
    // Catalog tab home routes — same layout/empty-state as `/`; the tab the
    // user lands on is what determines the catalog filter (via the
    // `catalogTab` store value, updated on header click).
    { path: '/interfaces', component: EmptyDetail, name: 'interfaces' },
    { path: '/connections', component: EmptyDetail, name: 'connections' },
    { path: '/parts/:name', component: PartDetail, name: 'part', props: true },
    { path: '/contracts/:id', component: ContractDetail, name: 'contract', props: true },
    { path: '/projects/:name', component: ProjectDetail, name: 'project', props: true },
    { path: '/templates', component: EmptyTemplate, name: 'templates' },
    { path: '/templates/:kind', component: TemplateDetail, name: 'template', props: true },

    // Admin routes (#85). All gated on an OIDC access token; the
    // navigation guard below redirects unauthenticated callers to
    // Keycloak's /auth endpoint via initiateLogin(). The callback
    // route is the only admin path that's NOT gated — it's where
    // Keycloak redirects after the user signs in.
    { path: '/admin/callback', component: AdminCallback, name: 'admin-callback' },
    {
      path: '/admin',
      component: AdminHome,
      meta: { requiresAuth: true },
      children: [
        { path: '', name: 'admin', redirect: { name: 'admin-mint-token' } },
        { path: 'mint-token', component: MintTokenView, name: 'admin-mint-token' },
        { path: 'create-project', component: CreateProjectView, name: 'admin-create-project' },
      ],
    },
  ],
});

// Navigation guard for /admin/* (#85). The callback route is exempt —
// the user IS unauthenticated when they arrive there, and the callback
// itself is what populates the in-memory access token. Every other
// admin route requires a live session; we kick off the OIDC redirect
// dance if there isn't one. If Keycloak isn't configured (dev / local
// without the IdP set up), we redirect to home with a console hint
// rather than crashing — admin features are gracefully unavailable.
router.beforeEach((to) => {
  if (!to.matched.some((r) => r.meta.requiresAuth)) return true;
  if (isAuthed.value) return true;
  if (!isConfigured.value) {
    // eslint-disable-next-line no-console
    console.warn('Admin routes require Keycloak — set keycloakIssuer + keycloakClientId in config.json');
    return { name: 'home' };
  }
  // Pass the original target so handleCallback can return to it
  // after the token exchange completes.
  initiateLogin(to.fullPath);
  // Return false to abort the current navigation — initiateLogin
  // will redirect the browser to Keycloak before this resolves.
  return false;
});

export default router;
