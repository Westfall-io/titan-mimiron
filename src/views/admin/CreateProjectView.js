import { ref, computed } from 'vue';
import { createProject } from '../../adminApi.js';

// Create project — wraps tyr's POST /projects (#44). Two fields: slug
// name (required, lowercase) and an optional description. Success path
// confirms with the slug and offers a router-link into the project's
// detail page so the user can immediately verify the new project shows
// up in the catalog filter.

export default {
  setup() {
    const name = ref('');
    const description = ref('');
    const submitting = ref(false);
    const result = ref(null);
    const error = ref(null);

    const canSubmit = computed(() =>
      name.value.trim().length > 0 && !submitting.value
    );

    async function submit() {
      if (!canSubmit.value) return;
      submitting.value = true;
      error.value = null;
      try {
        result.value = await createProject({
          name: name.value.trim(),
          description: description.value.trim() || null,
        });
      } catch (e) {
        error.value = e;
      } finally {
        submitting.value = false;
      }
    }

    function reset() {
      name.value = '';
      description.value = '';
      result.value = null;
      error.value = null;
    }

    return { name, description, submitting, result, error, canSubmit, submit, reset };
  },
  template: /* html */ `
    <div class="admin-panel">
      <h2 class="admin-panel-title">Create project</h2>
      <p class="admin-panel-blurb">A project is a tag attached to parts and contracts so the catalog can be filtered to one project at a time. No deletion via the UI — that's an operator-only flow.</p>

      <div v-if="result" class="admin-result admin-result-success">
        <div class="admin-result-header">
          <span class="admin-result-badge">✓ created</span>
          <span class="admin-result-actor">slug: <code>{{ result.name }}</code></span>
        </div>
        <p v-if="result.description" class="admin-result-detail">{{ result.description }}</p>
        <div class="admin-actions">
          <router-link :to="'/projects/' + encodeURIComponent(result.name)" class="admin-action">view in catalog</router-link>
          <button type="button" class="admin-action" @click="reset">create another</button>
        </div>
      </div>

      <form v-else class="admin-form" @submit.prevent="submit">
        <div class="admin-field">
          <label for="project-name" class="admin-label">name (slug)</label>
          <input id="project-name" v-model="name" type="text" class="admin-input" placeholder="my-project" autocomplete="off" pattern="[a-z0-9][a-z0-9-]*" required />
          <p class="admin-hint">Lowercase letters, numbers, and hyphens. Used as the URL handle (<code>/projects/&lt;slug&gt;</code>) and as the value passed to <code>?project=&lt;slug&gt;</code>.</p>
        </div>

        <div class="admin-field">
          <label for="project-description" class="admin-label">description (optional)</label>
          <input id="project-description" v-model="description" type="text" class="admin-input" placeholder="one-line summary of the project's scope" />
          <p class="admin-hint">Surfaces on the project detail page; helps reviewers tell projects apart without context.</p>
        </div>

        <div v-if="error" class="admin-error">
          <span class="admin-error-status">HTTP {{ error.status || '?' }}</span>
          <span class="admin-error-detail">{{ error.detail || error.message }}</span>
        </div>

        <div class="admin-actions">
          <button type="submit" class="admin-action admin-action-primary" :disabled="!canSubmit">{{ submitting ? 'creating…' : 'create project' }}</button>
        </div>
      </form>
    </div>
  `,
};
