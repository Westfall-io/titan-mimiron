import { ref, watch, computed } from 'vue';
import * as api from '../api.js';
import { relativeTime } from '../util.js';

// Read-only "Open deletion proposals" panel — surfaces pending soft-delete
// proposals on a part or contract. Shown last in the shift-panel stack
// because deletion is the most destructive accept; the human-confirmation
// rule on /accept-part-deletion specifically blocks agents from accepting
// part deletions (per titan-tyr #76), so the accept-hint copy calls that
// out for the part variant.
export default {
  props: {
    kind: {
      type: String,
      required: true,
      validator: (v) => v === 'part' || v === 'contract',
    },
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
        const fn = props.kind === 'part'
          ? api.listPartDeletionProposals
          : api.listContractDeletionProposals;
        const data = await fn(props.id);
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

    const acceptSkill = computed(() =>
      props.kind === 'part' ? '/accept-part-deletion' : '/accept-contract-deletion'
    );

    return { expanded, proposals, loading, error, fetched, toggle, acceptSkill, kind: props.kind, relativeTime };
  },
  template: /* html */ `
    <div class="detail-section shifts-panel deletions-panel">
      <button
        type="button"
        class="history-toggle"
        :aria-expanded="expanded"
        @click="toggle"
      >
        <span class="chevron" :class="{ open: expanded }">▸</span>
        <span class="history-title">Open deletion proposals</span>
        <span v-if="fetched" class="section-count">{{ proposals.length }}</span>
      </button>
      <div v-if="expanded" class="shifts-body">
        <div v-if="loading" class="detail-loading">loading…</div>
        <div v-else-if="error && error.status === 404" class="history-pending">
          deletion-proposal endpoint not yet available — provider needs titan-tyr with #69 / #76
        </div>
        <div v-else-if="error" class="detail-error">
          <div class="detail-error-status">HTTP {{ error.status || '?' }}</div>
          <div class="detail-error-detail">{{ error.detail || error.message }}</div>
        </div>
        <div v-else-if="proposals.length === 0" class="detail-empty-inline">no open deletion proposals</div>
        <div v-else class="shifts-list">
          <div v-for="p in proposals" :key="p.proposal_id" class="shift-row deletion-row">
            <div class="deletion-header">
              <span class="deletion-label">⚠ pending soft-delete</span>
            </div>
            <div class="shift-meta">
              <span class="shift-actor" :title="p.proposer_actor ? 'X-Actor at propose time' : 'no X-Actor passed — two-party rule unenforceable on this proposal'">
                <template v-if="p.proposer_actor">by {{ p.proposer_actor }}</template>
                <template v-else><span class="shift-anon">⚠ anonymous proposer</span></template>
              </span>
              <span v-if="p.created_at" class="updated-chip" :title="p.created_at">{{ relativeTime(p.created_at) }}</span>
            </div>
            <div v-if="p.rationale" class="shift-rationale">{{ p.rationale }}</div>
            <div v-if="p.impact" class="shift-impact">
              <div
                v-if="p.impact.touching_contracts && p.impact.touching_contracts.length > 0"
                class="impact-rows"
              >
                <div class="impact-rows-title">
                  {{ p.impact.touching_contracts.length }} touching contract(s) — acceptance requires <code>?cascade=true</code>:
                </div>
                <div v-for="r in p.impact.touching_contracts" :key="r.contract_id" class="impact-row">
                  <router-link :to="'/contracts/' + encodeURIComponent(r.contract_id)" class="impact-row-link">
                    {{ r.owner }} → {{ r.counterparty }}
                    <span v-if="r.subtype" class="subtype-chip subtype-mini" :class="'subtype-' + r.subtype">{{ r.subtype }}</span>
                  </router-link>
                </div>
              </div>
              <div
                v-if="p.impact.body_references && p.impact.body_references.length > 0"
                class="impact-rows"
              >
                <div class="impact-rows-title">{{ p.impact.body_references.length }} part(s) reference this in their body:</div>
                <div v-for="r in p.impact.body_references" :key="r.name" class="impact-row">
                  <router-link :to="'/parts/' + encodeURIComponent(r.name)" class="impact-row-link">{{ r.name }}</router-link>
                </div>
              </div>
              <div v-if="p.impact.history_count !== undefined" class="impact-note">
                {{ p.impact.history_count }} accepted history entries will be preserved (soft-delete only).
              </div>
            </div>
            <div class="shift-accept-hint">
              accept via <code>{{ acceptSkill }}</code> from a Claude Code session.
              <span v-if="kind === 'part'" class="hint-extra">Part deletion requires a HUMAN acceptor (agents in the #78 allowlist are blocked); <code>?single_operator=true</code> is also forbidden.</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  `,
};
