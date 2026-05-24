import { ref, watch } from 'vue';
import * as api from '../api.js';
import { relativeTime } from '../util.js';

// Read-only "Open name shifts" panel on part detail. Lists pending rename
// proposals on the part's slug. Same observer stance as OpenShiftsPanel —
// accept via /accept-part-name-shift from a Claude Code session.
export default {
  props: {
    name: { type: String, required: true },
  },
  setup(props) {
    const expanded = ref(false);
    const proposals = ref([]);
    const loading = ref(false);
    const error = ref(null);
    const fetched = ref(false);

    async function load() {
      loading.value = true;
      error.value = null;
      try {
        const data = await api.listPartNameProposals(props.name);
        proposals.value = (data.proposals || []).filter((p) => p.status === 'proposal');
        fetched.value = true;
      } catch (e) {
        error.value = e;
      } finally {
        loading.value = false;
      }
    }

    function toggle() {
      expanded.value = !expanded.value;
      if (expanded.value && !fetched.value && !loading.value) load();
    }

    watch(
      () => props.name,
      () => {
        expanded.value = false;
        proposals.value = [];
        error.value = null;
        fetched.value = false;
        loading.value = false;
      }
    );

    return { expanded, proposals, loading, error, fetched, toggle, relativeTime };
  },
  template: /* html */ `
    <div class="detail-section shifts-panel">
      <button
        type="button"
        class="history-toggle"
        :aria-expanded="expanded"
        @click="toggle"
      >
        <span class="chevron" :class="{ open: expanded }">▸</span>
        <span class="history-title">Open name shifts</span>
        <span v-if="fetched" class="section-count">{{ proposals.length }}</span>
      </button>
      <div v-if="expanded" class="shifts-body">
        <div v-if="loading" class="detail-loading">loading…</div>
        <div v-else-if="error && error.status === 404" class="history-pending">
          name-shift endpoint not yet available — provider needs titan-tyr with #45
        </div>
        <div v-else-if="error" class="detail-error">
          <div class="detail-error-status">HTTP {{ error.status || '?' }}</div>
          <div class="detail-error-detail">{{ error.detail || error.message }}</div>
        </div>
        <div v-else-if="proposals.length === 0" class="detail-empty-inline">no open name-shift proposals</div>
        <div v-else class="shifts-list">
          <div v-for="p in proposals" :key="p.proposal_id" class="shift-row">
            <div class="shift-shift">
              <code class="name-old">{{ p.current_name }}</code>
              <span class="shift-arrow">→</span>
              <code class="name-new">{{ p.new_name }}</code>
            </div>
            <div class="shift-meta">
              <span class="shift-actor" :title="p.proposer_actor ? 'X-Actor at propose time' : 'no X-Actor passed — two-party rule unenforceable on this proposal'">
                <template v-if="p.proposer_actor">by {{ p.proposer_actor }}</template>
                <template v-else><span class="shift-anon">⚠ anonymous proposer</span></template>
              </span>
              <span v-if="p.single_operator_override" class="override-chip" title="Accepted under single-operator override — bypassed the proposer-doesn't-accept rule.">⚠ single-operator override</span>
              <span v-if="p.created_at" class="updated-chip" :title="p.created_at">{{ relativeTime(p.created_at) }}</span>
            </div>
            <div v-if="p.rationale" class="shift-rationale">{{ p.rationale }}</div>
            <div class="shift-accept-hint">
              accept via <code>/accept-part-name-shift</code> from a Claude Code session
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
};
