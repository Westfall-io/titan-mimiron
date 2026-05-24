import { ref, watch } from 'vue';
import * as api from '../api.js';
import { relativeTime } from '../util.js';

// Read-only "Open endpoint shifts" panel on contract detail. Lists pending
// endpoint re-point proposals (owner / counterparty changes on a contract
// without losing the contract id or version history). Same observer stance
// as OpenShiftsPanel — accept happens via /accept-contract-endpoint-shift
// from a Claude Code session, not the UI.
export default {
  props: {
    id: { type: String, required: true },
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
        const data = await api.listContractEndpointProposals(props.id);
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
      () => props.id,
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
        <span class="history-title">Open endpoint shifts</span>
        <span v-if="fetched" class="section-count">{{ proposals.length }}</span>
      </button>
      <div v-if="expanded" class="shifts-body">
        <div v-if="loading" class="detail-loading">loading…</div>
        <div v-else-if="error && error.status === 404" class="history-pending">
          endpoint-shift endpoint not yet available — provider needs titan-tyr with #45
        </div>
        <div v-else-if="error" class="detail-error">
          <div class="detail-error-status">HTTP {{ error.status || '?' }}</div>
          <div class="detail-error-detail">{{ error.detail || error.message }}</div>
        </div>
        <div v-else-if="proposals.length === 0" class="detail-empty-inline">no open endpoint-shift proposals</div>
        <div v-else class="shifts-list">
          <div v-for="p in proposals" :key="p.proposal_id" class="shift-row">
            <div class="shift-shift">
              <span class="endpoint-pair">
                <router-link v-if="p.current_owner" :to="'/parts/' + encodeURIComponent(p.current_owner)" class="endpoint-link">{{ p.current_owner }}</router-link>
                <span class="endpoint-arrow">→</span>
                <router-link v-if="p.current_counterparty" :to="'/parts/' + encodeURIComponent(p.current_counterparty)" class="endpoint-link">{{ p.current_counterparty }}</router-link>
              </span>
              <span class="shift-arrow">⇒</span>
              <span class="endpoint-pair">
                <router-link v-if="p.new_owner" :to="'/parts/' + encodeURIComponent(p.new_owner)" class="endpoint-link">{{ p.new_owner }}</router-link>
                <span class="endpoint-arrow">→</span>
                <router-link v-if="p.new_counterparty" :to="'/parts/' + encodeURIComponent(p.new_counterparty)" class="endpoint-link">{{ p.new_counterparty }}</router-link>
              </span>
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
              accept via <code>/accept-contract-endpoint-shift</code> from a Claude Code session
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
};
