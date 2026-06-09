import { computed } from 'vue';
import { agent } from '../store.js';

// Per-view agent picker (#79). An agent is a developer who owns a single
// GitHub repository — identified by the `owner_actor` field on parts
// and contracts (titan-tyr #54, renamed from `created_by_actor` in
// tyr 0.34.0 / #119 when the field became mutable). Lives in the
// GraphPane toolbar and is only relevant when one of the per-agent
// views (agent-internal / agent-external) is active.
//
// The agent list is derived from the parts currently in memory (passed
// in as a prop from GraphPane) rather than fetched separately — no
// /agents resource exists in tyr today; the agent set is exactly the
// deduped non-null `owner_actor` values across the live parts.
// Null-actor (legacy pre-titan-tyr-#87) rows are excluded since they
// don't belong to any agent.
export default {
  props: {
    parts: { type: Array, required: true },
  },
  setup(props) {
    const options = computed(() => {
      const seen = new Set();
      for (const p of props.parts) {
        if (p.owner_actor) seen.add(p.owner_actor);
      }
      return [...seen].sort();
    });

    function onChange(e) {
      const v = e.target.value;
      agent.value = v || null;
    }

    return { agent, options, onChange };
  },
  template: /* html */ `
    <label class="agent-picker">
      <span class="agent-picker-label">agent</span>
      <select
        class="agent-picker-select"
        :value="agent || ''"
        @change="onChange"
        :title="options.length === 0
          ? 'no agents in the current data — parts need owner_actor set'
          : 'filter the graph from this agent\\'s perspective'"
      >
        <option value="">— pick an agent —</option>
        <option v-for="a in options" :key="a" :value="a">{{ a }}</option>
      </select>
    </label>
  `,
};
