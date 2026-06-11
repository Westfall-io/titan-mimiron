import { ref, computed } from 'vue';
import { mintAuthToken } from '../../adminApi.js';

// Mint agent token — wraps tyr's POST /auth-tokens (#81 / #82 / #84).
// Form fields per tyr#118 design comment + the issue-auth-token skill:
//   actor (slug, required)
//   scopes (multi-select, required, at least one)
//   description (required, human-meaningful)
//
// Plaintext token is shown once on success with copy-to-clipboard and
// a warning that it's gone after navigation. We deliberately keep the
// token in a local ref (not the store, not sessionStorage) so it
// evaporates the instant the user leaves the panel.
const SCOPES = ['read', 'write', 'revoke-agent'];

export default {
  setup() {
    const actor = ref('');
    const scopes = ref(new Set(['read']));
    const description = ref('');
    const submitting = ref(false);
    const result = ref(null);
    const error = ref(null);
    const copied = ref(false);

    const canSubmit = computed(() =>
      actor.value.trim().length > 0
        && scopes.value.size > 0
        && description.value.trim().length > 0
        && !submitting.value
    );

    function toggleScope(s) {
      const next = new Set(scopes.value);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      scopes.value = next;
    }

    async function submit() {
      if (!canSubmit.value) return;
      submitting.value = true;
      error.value = null;
      try {
        result.value = await mintAuthToken({
          actor: actor.value.trim(),
          scopes: [...scopes.value],
          description: description.value.trim(),
        });
      } catch (e) {
        error.value = e;
      } finally {
        submitting.value = false;
      }
    }

    async function copyToken() {
      if (!result.value?.token) return;
      try {
        await navigator.clipboard.writeText(result.value.token);
        copied.value = true;
        setTimeout(() => { copied.value = false; }, 2000);
      } catch {
        // navigator.clipboard can fail in non-HTTPS contexts; user can
        // still select-and-copy from the visible text.
      }
    }

    function reset() {
      actor.value = '';
      scopes.value = new Set(['read']);
      description.value = '';
      result.value = null;
      error.value = null;
      copied.value = false;
    }

    return {
      actor, scopes, description, SCOPES, submitting, result, error, copied,
      canSubmit, toggleScope, submit, copyToken, reset,
    };
  },
  template: /* html */ `
    <div class="admin-panel">
      <h2 class="admin-panel-title">Mint agent token</h2>
      <p class="admin-panel-blurb">Issues a per-caller token bound to a specific agent. The plaintext shows once — copy it immediately, hand it to the consumer, then navigate away.</p>

      <div v-if="result" class="admin-result admin-result-success">
        <div class="admin-result-header">
          <span class="admin-result-badge">✓ minted</span>
          <span class="admin-result-actor">actor: <code>{{ result.actor }}</code></span>
        </div>
        <div class="admin-token-block">
          <label class="admin-token-label">Plaintext token (shown once — copy now):</label>
          <pre class="admin-token-text">{{ result.token }}</pre>
          <button type="button" class="admin-token-copy" @click="copyToken">{{ copied ? '✓ copied' : 'copy' }}</button>
        </div>
        <p class="admin-warning">⚠ This token cannot be recovered. Navigating away or refreshing this page will clear it.</p>
        <button type="button" class="admin-action" @click="reset">mint another</button>
      </div>

      <form v-else class="admin-form" @submit.prevent="submit">
        <div class="admin-field">
          <label for="actor" class="admin-label">actor</label>
          <input id="actor" v-model="actor" type="text" class="admin-input" placeholder="agent-slug" autocomplete="off" required />
          <p class="admin-hint">The repo short-name that will own this token (e.g. <code>mimiron</code>). Used as <code>created_by_actor</code> on every row this token writes.</p>
        </div>

        <div class="admin-field">
          <label class="admin-label">scopes</label>
          <div class="admin-checklist">
            <label v-for="s in SCOPES" :key="s" class="admin-checkitem">
              <input type="checkbox" :checked="scopes.has(s)" @change="toggleScope(s)" />
              <code>{{ s }}</code>
            </label>
          </div>
          <p class="admin-hint">Pick the smallest set the consumer actually needs. <code>read</code> is sufficient for most agents.</p>
        </div>

        <div class="admin-field">
          <label for="description" class="admin-label">description</label>
          <input id="description" v-model="description" type="text" class="admin-input" placeholder="what / where this token is used" required />
          <p class="admin-hint">Surfaces in audit logs and the token listing. Make it specific.</p>
        </div>

        <div v-if="error" class="admin-error">
          <span class="admin-error-status">HTTP {{ error.status || '?' }}</span>
          <span class="admin-error-detail">{{ error.detail || error.message }}</span>
        </div>

        <div class="admin-actions">
          <button type="submit" class="admin-action admin-action-primary" :disabled="!canSubmit">{{ submitting ? 'minting…' : 'mint token' }}</button>
        </div>
      </form>
    </div>
  `,
};
