import { ref, onMounted } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { handleCallback } from '../auth/oidc.js';

// /admin/callback — Keycloak redirects here with ?code=…&state=…
// after the user logs in. We exchange the code for tokens (via PKCE)
// and then navigate to wherever the user was trying to reach when
// initiateLogin() ran. If the exchange fails, we surface the error
// inline rather than dumping it onto the SPA home — common failure
// modes (CSRF state mismatch, expired code, wrong redirect URI) are
// debuggable from the message.

export default {
  setup() {
    const router = useRouter();
    const route = useRoute();
    const status = ref('exchanging');
    const error = ref(null);

    onMounted(async () => {
      const { code, state } = route.query;
      if (!code || !state) {
        status.value = 'error';
        error.value = new Error('callback called without code/state — expected OIDC redirect from Keycloak');
        return;
      }
      try {
        const returnTo = await handleCallback({ code, state });
        router.replace(returnTo);
      } catch (e) {
        status.value = 'error';
        error.value = e;
      }
    });

    return { status, error };
  },
  template: /* html */ `
    <section class="admin-pane admin-callback">
      <div v-if="status === 'exchanging'" class="admin-callback-status">
        <p>Completing sign-in…</p>
      </div>
      <div v-else-if="status === 'error'" class="admin-callback-status admin-callback-error">
        <h2>Sign-in failed</h2>
        <p class="admin-error-detail">{{ error?.message || 'unknown error' }}</p>
        <p><router-link to="/admin" class="admin-back-link">try again</router-link> · <router-link to="/" class="admin-back-link">back to catalog</router-link></p>
      </div>
    </section>
  `,
};
