import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import cytoscape from 'cytoscape';
import dagre from 'dagre';
import * as api from '../api.js';
import { retryNonce, search, project, includeDeleted, agent } from '../store.js';
import AgentPicker from './AgentPicker.js';

// Lifecycle tier ranks: umbrellas (chart, compose) at the top, then K8s
// runtime through the request path, then the pod-as-bundling-node, then
// the container spec + image artifact + software source at the bottom.
// Edges in the catalog flow inconsistently across these tiers (software→
// image builds-from, image→container instantiates, container→software
// runs, compose→container composes, service→deployment selects, ingress→
// service routes-to), so the natural dagre ranking by edge direction
// produces visually scrambled tiers. Pinning the rank per node forces
// the canonical lifecycle reading order in both LR and TB.
//
// Negative-extension scheme (per archaedas#9 lock-in): K8s subtypes
// occupy negative tiers so the existing compose/build/image/software
// positions don't shift in graphs users already read. v2 (#69) adds the
// `chart` umbrella above ingress and gives `pod` its own tier between
// the deployment/statefulset/job controllers and the container spec.
const TIER = {
  // Umbrellas (chart per #69; compose pre-existing)
  chart:       -3,
  // K8s runtime (M-A / archaedas#9)
  ingress:     -2,
  service:     -1,
  deployment:   0,
  statefulset:  0,
  job:          0,
  compose:      0,
  // Pod is its own tier between the K8s controllers (at 0) and the
  // container spec (at 2) — multi-container pods (sidecars / init) hang
  // off a single pod node via the `composes` edge type from #69.
  pod:          1,
  container:    2,
  image:        3,
  software:     4,
};

// Same id mangling carried from the Mermaid era so the route → graph-node
// mapping stays consistent. Cytoscape doesn't actually need the prefix — any
// string is a valid id — but keeping it lets the focus / selection wiring
// translate without renaming anything in the route layer.
const slug = (name) => 'p_' + name.replace(/-/g, '_');

// Per-part-subtype color: matches the catalog chip palette so the same part
// reads the same in both panes. Cytoscape canvas styling can't pull from
// CSS variables, so the values are duplicated here.
const SUBTYPE_COLOR = {
  // Existing (build/compose tier)
  software:    '#5b8def',
  container:   '#e08a3d',
  image:       '#a07ce5',
  pod:         '#3dc18a',
  compose:     '#d65a8e',
  // K8s umbrella (per #69 — the Helm-release analog of compose; mature
  // rose, in the same warm family as compose but distinct).
  chart:       '#a3496e',
  // K8s runtime (M-A / archaedas#9)
  deployment:  '#4ecdc4',  // teal
  statefulset: '#26a69a',  // deep teal (close cousin to deployment)
  job:         '#ffd166',  // amber
  service:     '#118ab2',  // mid-blue
  ingress:     '#06d6a0',  // mint
  secret:      '#ef476f',  // red — signals "handle with care"
  configmap:   '#9b8eb5',  // muted lavender
};

// Tab ids are stable (used as localStorage keys); labels can shift without
// resetting user state. The 'devops' id was kept after the 'DevOps' →
// 'Runtime' rename in M-B (archaedas#9) so existing localStorage values
// keep resolving.
// View tabs split into two semantic groups (#79):
//   - subtype views (all / software / runtime): filter by part-subtype shape
//   - agent views (interfaces / internal / external): filter by ownership
//     boundary (`owner_actor` = the repo that owns the part)
//
// Both groups render in one flat row in the toolbar; UX call deferred for
// when the count justifies grouping into two rows or a dropdown.
const VIEWS = [
  { id: 'all', label: 'All' },
  { id: 'software', label: 'Software' },
  { id: 'devops', label: 'Runtime' },
  // Agent-perspective views (#79). agent-interfaces is global (cross-agent
  // edges, no agent selection needed). agent-internal + agent-external
  // both require the agent picker to be set; render empty + prompt if not.
  { id: 'agent-interfaces', label: 'Agent Interfaces' },
  { id: 'agent-internal',   label: 'Agent Internal' },
  { id: 'agent-external',   label: 'Agent External' },
];

// Which view ids actually consult the agent picker. The picker UI only
// renders when one of these is active; the agent ref still updates on
// other views (URL-shareable) but is inert.
const AGENT_PICKER_VIEWS = new Set(['agent-internal', 'agent-external']);
// Which view ids are agent-perspective at all (drives toolbar grouping
// + the empty-state copy when an agent isn't picked).
const AGENT_VIEWS = new Set(['agent-interfaces', 'agent-internal', 'agent-external']);

// Software is parts-driven (every contract between software parts shows up,
// regardless of subtype/connection_type); Runtime is edge-driven (binding +
// connection contracts pull in their endpoints so cross-stage edges still
// render). The Runtime view unions compose and K8s subtypes since
// WatcherVault is the coexistence case — one project, two runtime layers.
const VIEW_FILTERS = {
  software: { mode: 'parts', parts: new Set(['software']) },
  devops: {
    mode: 'edge',
    parts: new Set([
      // Compose / build (existing)
      'container', 'image', 'pod', 'compose',
      // K8s runtime (M-B / archaedas#9)
      'deployment', 'statefulset', 'job',
      'service', 'ingress',
      'secret', 'configmap',
    ]),
    contracts: new Set(['binding', 'connection']),
  },
};

function filterForView(view, allParts, allContracts, agentSlug) {
  if (view === 'all') return { parts: allParts, contracts: allContracts };

  // Agent-perspective views (#79). All three are edge-driven (start from
  // edges that match the ownership predicate, pull in only the endpoints
  // those edges touch — so isolated nodes don't clutter the view).
  //
  // tyr 0.34.0 (#119) renamed `created_by_actor` → `owner_actor` AND
  // dropped the denormalized `owner_actor` / `counterparty_actor` fields
  // from contract list rows that PR #80 had briefly relied on (#112's
  // shape, removed because the source field is now mutable and the
  // denormalized copies would go stale on owner-reassignment). Reverting
  // here to the pre-#112 client-side join: index parts by name →
  // owner_actor, then look up each contract's endpoints. Null-actor
  // (legacy pre-titan-tyr-#87) parts are excluded from any ownership
  // predicate — they can't meaningfully be "owned by an agent".
  if (AGENT_VIEWS.has(view)) {
    const partByName = new Map();
    for (const p of allParts) partByName.set(p.name, p);
    const ownerOf = (name) => partByName.get(name)?.owner_actor || null;

    const matchEdge = (c) => {
      const a = ownerOf(c.owner);
      const b = ownerOf(c.counterparty);
      if (view === 'agent-interfaces') {
        // Cross-agent: both endpoints have actors + the actors differ.
        return a && b && a !== b;
      }
      if (view === 'agent-internal') {
        // Internal: both endpoints owned by the selected agent.
        return agentSlug && a === agentSlug && b === agentSlug;
      }
      if (view === 'agent-external') {
        // External: exactly one endpoint owned by the selected agent.
        return agentSlug && ((a === agentSlug) !== (b === agentSlug));
      }
      return false;
    };

    const contracts = allContracts.filter(matchEdge);
    const endpoints = new Set();
    for (const c of contracts) { endpoints.add(c.owner); endpoints.add(c.counterparty); }
    const parts = allParts.filter((p) => endpoints.has(p.name));
    return { parts, contracts };
  }

  const f = VIEW_FILTERS[view];
  if (!f) return { parts: allParts, contracts: allContracts };
  if (f.mode === 'parts') {
    const parts = allParts.filter((p) => f.parts.has(p.subtype));
    const kept = new Set(parts.map((p) => p.name));
    const contracts = allContracts.filter((c) => kept.has(c.owner) && kept.has(c.counterparty));
    return { parts, contracts };
  }
  const contracts = allContracts.filter((c) => f.contracts.has(c.subtype));
  const endpoints = new Set();
  for (const c of contracts) {
    endpoints.add(c.owner);
    endpoints.add(c.counterparty);
  }
  const parts = allParts.filter((p) => f.parts.has(p.subtype) || endpoints.has(p.name));
  return { parts, contracts };
}

const VIEW_LS_KEY = 'mimiron.graph.view';
function loadView() {
  try {
    const v = localStorage.getItem(VIEW_LS_KEY);
    return VIEWS.some((t) => t.id === v) ? v : 'all';
  } catch {
    return 'all';
  }
}
function saveView(v) {
  try { localStorage.setItem(VIEW_LS_KEY, v); } catch { /* storage disabled */ }
}

const ORIENT_LS_KEY = 'mimiron.graph.orientation';
function loadOrientation() {
  try {
    const v = localStorage.getItem(ORIENT_LS_KEY);
    return v === 'TB' ? 'TB' : 'LR';
  } catch {
    return 'LR';
  }
}
function saveOrientation(v) {
  try { localStorage.setItem(ORIENT_LS_KEY, v); } catch { /* storage disabled */ }
}

// Drive dagre directly so we can pin per-node tier ranks. dagre v0.8's
// `rank` field on a node doesn't actually constrain ranking (it's the
// algorithm's *output*, not its input); the canonical way to constrain
// ranks is the Sugiyama "anchor chain" trick:
//
//   1. Add one zero-size anchor node per tier (compose → … → software),
//      chained anchor[t] → anchor[t+1] with minlen=1 and high weight.
//      This forces dagre to allocate ranks 0..N for the tiers in order.
//   2. Sandwich each real node between its tier's anchor and the next:
//      anchor[T] → node (minlen=0) and node → anchor[T+1] (minlen=1),
//      both with high weight. The first says "rank ≥ T", the second
//      "rank ≤ T", so the node lands exactly on rank T.
//   3. Real edges go in with low weight + minlen=0 — they only influence
//      within-tier ordering (cross-minimization), not tier assignment.
//
// dagre's cycle-removal step honors edge weight, so the heavy pin edges
// keep their direction and any conflicting real edge gets reversed for
// layout (we don't care about the layout-side direction; cytoscape draws
// the edge from the real owner → counterparty regardless).
function computeDagrePositions(parts, contracts, orientation) {
  const g = new dagre.graphlib.Graph();
  // Use BT/RL under the hood so tier 0 (compose) lands at the *far* end of
  // the canvas (bottom in TB-toggle, right in LR-toggle) and software
  // (tier 3) sits where the user starts reading. The toggle button label
  // (TB/LR) reflects the conceptual orientation; the physical flip stays
  // an implementation detail of dagre's anchor-chain direction.
  g.setGraph({
    rankdir: orientation === 'TB' ? 'BT' : 'RL',
    nodesep: 60,
    ranksep: 110,
    edgesep: 20,
    ranker: 'network-simplex',
  });
  g.setDefaultEdgeLabel(() => ({}));

  // Anchor chain — one dummy node per tier, plus a sentinel beyond the
  // last so every real node has an "upper bound" anchor to point at.
  const NUM_TIERS = 4;
  const anchors = [];
  for (let i = 0; i <= NUM_TIERS; i++) {
    const id = `__anchor_${i}__`;
    anchors.push(id);
    g.setNode(id, { width: 0.0001, height: 0.0001 });
  }
  for (let i = 0; i < anchors.length - 1; i++) {
    g.setEdge(anchors[i], anchors[i + 1], { minlen: 1, weight: 1000 });
  }

  for (const p of parts) {
    const id = slug(p.name);
    g.setNode(id, { width: 160, height: 44 });
    const tier = TIER[p.subtype];
    if (tier !== undefined) {
      g.setEdge(anchors[tier], id, { minlen: 0, weight: 1000 });
      g.setEdge(id, anchors[tier + 1], { minlen: 1, weight: 1000 });
    }
  }

  for (const c of contracts) {
    g.setEdge(slug(c.owner), slug(c.counterparty), { minlen: 0, weight: 1 });
  }

  dagre.layout(g);

  // Drop the anchor positions; only real nodes go back to cytoscape.
  const positions = {};
  for (const p of parts) {
    const id = slug(p.name);
    const n = g.node(id);
    if (n) positions[id] = { x: n.x, y: n.y };
  }
  return positions;
}

function buildElements(parts, contracts, positions) {
  const elements = [];
  for (const p of parts) {
    const classes = ['subtype-' + p.subtype];
    if (p.deleted_at) classes.push('deleted');
    const node = {
      group: 'nodes',
      data: { id: slug(p.name), label: p.name, name: p.name, subtype: p.subtype },
      classes: classes.join(' '),
    };
    const pos = positions && positions[slug(p.name)];
    if (pos) node.position = pos;
    elements.push(node);
  }
  contracts.forEach((c, i) => {
    // Edge label carries the contract subtype + connection_type when present.
    // Cytoscape's text-rotation 'autorotate' keeps it readable on diagonal edges.
    const ctype = c.connection_type ? `${c.subtype}/${c.connection_type}` : c.subtype;
    const classes = ['edge-' + c.subtype];
    if (c.connection_type) classes.push('ct-' + c.connection_type);
    if (c.deleted_at) classes.push('deleted');
    elements.push({
      group: 'edges',
      data: {
        id: 'e_' + c.contract_id,
        source: slug(c.owner),
        target: slug(c.counterparty),
        label: `${ctype} v${c.version}`,
        subtype: c.subtype,
        connectionType: c.connection_type || '',
        contractId: c.contract_id,
        index: i,
      },
      classes: classes.join(' '),
    });
  });
  return elements;
}

// Cytoscape stylesheet. Selectors compose, so e.g. `edge.edge-binding` extends
// the base `edge` rules with thicker width. Selection / focus / dimming each
// have a class flipped on/off via the apply* helpers below.
const CY_STYLE = [
  // Nodes — base
  { selector: 'node', style: {
    'background-color': '#1e2026',
    'border-color': '#363a44',
    'border-width': 1,
    'shape': 'round-rectangle',
    'label': 'data(label)',
    'color': '#e2e4ea',
    'text-valign': 'center',
    'text-halign': 'center',
    'font-family': 'IBM Plex Mono, ui-monospace, monospace',
    'font-size': 11,
    'padding': '14px',
    'width': 'label',
    'height': 'label',
    'text-wrap': 'wrap',
  }},
  // Per-subtype border tint (the catalog chip palette).
  { selector: 'node.subtype-software', style: { 'border-color': SUBTYPE_COLOR.software, 'border-width': 2 }},
  { selector: 'node.subtype-container', style: { 'border-color': SUBTYPE_COLOR.container, 'border-width': 2 }},
  { selector: 'node.subtype-image', style: { 'border-color': SUBTYPE_COLOR.image, 'border-width': 2 }},
  { selector: 'node.subtype-pod', style: { 'border-color': SUBTYPE_COLOR.pod, 'border-width': 2 }},
  { selector: 'node.subtype-compose', style: { 'border-color': SUBTYPE_COLOR.compose, 'border-width': 2 }},
  { selector: 'node.subtype-deployment', style: { 'border-color': SUBTYPE_COLOR.deployment, 'border-width': 2 }},
  { selector: 'node.subtype-statefulset', style: { 'border-color': SUBTYPE_COLOR.statefulset, 'border-width': 2 }},
  { selector: 'node.subtype-job', style: { 'border-color': SUBTYPE_COLOR.job, 'border-width': 2 }},
  { selector: 'node.subtype-service', style: { 'border-color': SUBTYPE_COLOR.service, 'border-width': 2 }},
  { selector: 'node.subtype-ingress', style: { 'border-color': SUBTYPE_COLOR.ingress, 'border-width': 2 }},
  { selector: 'node.subtype-secret', style: { 'border-color': SUBTYPE_COLOR.secret, 'border-width': 2 }},
  { selector: 'node.subtype-configmap', style: { 'border-color': SUBTYPE_COLOR.configmap, 'border-width': 2 }},
  // Selection (route says "you're on this part") — gold outline. !important via
  // higher specificity, since selected wins over focus / dim / subtype tint.
  { selector: 'node.selected', style: {
    'border-color': '#f0b400',
    'border-width': 3,
  }},
  { selector: 'node.dim', style: { 'opacity': 0.25 }},
  { selector: 'node.hidden', style: { 'display': 'none' }},
  // Soft-deleted nodes (#75 slice 3): muted opacity + dashed border so they
  // read as 'present in the data but retired' alongside active rows. Only
  // visible when the header's `?include_deleted=true` toggle is on.
  { selector: 'node.deleted', style: {
    'opacity': 0.5,
    'border-style': 'dashed',
    'border-color': '#7a7f8a',
  }},

  // Edges — base
  { selector: 'edge', style: {
    'curve-style': 'bezier',
    'target-arrow-shape': 'triangle',
    'arrow-scale': 0.8,
    'line-color': '#555b6a',
    'target-arrow-color': '#555b6a',
    'width': 1.4,
    'label': 'data(label)',
    'color': '#9aa0ac',
    'font-family': 'IBM Plex Mono, ui-monospace, monospace',
    'font-size': 9,
    'text-rotation': 'autorotate',
    'text-margin-y': -8,
    // Solid background pill behind each edge label so it stays readable
    // when an edge crosses other edges or nodes.
    'text-background-color': '#0e0f11',
    'text-background-opacity': 1,
    'text-background-padding': 2,
  }},
  { selector: 'edge.edge-binding', style: { 'width': 2.6 }},
  { selector: 'edge.edge-connection', style: { 'line-style': 'dashed' }},
  { selector: 'edge.selected', style: {
    'line-color': '#f0b400',
    'target-arrow-color': '#f0b400',
    'width': 3,
  }},
  { selector: 'edge.dim', style: { 'opacity': 0.2 }},
  { selector: 'edge.hidden', style: { 'display': 'none' }},
  // Soft-deleted edges (#75 slice 3): muted + dashed (the dashed style
  // collides with edge-connection's existing dash, but connection edges
  // are already dashed at full opacity, so layering deleted just dims
  // them further — readable enough).
  { selector: 'edge.deleted', style: {
    'opacity': 0.3,
    'line-style': 'dashed',
  }},
];

export default {
  components: { AgentPicker },
  setup() {
    const router = useRouter();
    const route = useRoute();
    const status = ref('loading');
    const error = ref(null);
    const counts = ref({ parts: 0, contracts: 0, bySubtype: { interaction: 0, binding: 0, connection: 0 } });
    const containerRef = ref(null);
    // Focus = click-driven view filter. null = full graph; otherwise we hide
    // every node/edge that isn't part of the focused subgraph. Same shape as
    // the Mermaid build so the route watcher logic translates 1:1.
    const focus = ref(null);   // null | { kind: 'node'|'edge', id: string }

    // Reassign focus only when it changes by value. Graph-click handlers
    // set focus and then call router.push; the resulting route watcher
    // would otherwise re-assign a structurally-equal-but-fresh object,
    // double-firing applyFocus → two dagre recomputes + two queued fit
    // animations per click. Dedupe at the setter so the watcher fires
    // once per logical change.
    function setFocus(next) {
      const cur = focus.value;
      if (cur === next) return;
      if (cur && next && cur.kind === next.kind && cur.id === next.id) return;
      focus.value = next;
    }
    const view = ref(loadView());
    const orientation = ref(loadOrientation());

    let cy = null;
    // partList / contractList hold the *currently rendered* (filtered) sets.
    // search dimming + focus subgraph computation index into them.
    let partList = [];
    let contractList = [];
    let allParts = [];
    let allContracts = [];
    // Reactive mirror of allParts so the AgentPicker (#79) can derive its
    // option list (deduped non-null `owner_actor` values) without
    // having to re-fetch /parts itself. Kept in sync at every assignment
    // site below; readers should only touch `.value`.
    const allPartsRef = ref([]);
    const isAgentPickerView = computed(() => AGENT_PICKER_VIEWS.has(view.value));
    const isAgentView = computed(() => AGENT_VIEWS.has(view.value));

    // For contract routes we need owner+counterparty; fetch the contract
    // to learn them, then highlight both endpoints.
    const contractEndpoints = ref([]);
    watch(
      () => [route.name, route.params.id],
      async ([name, id]) => {
        if (name !== 'contract' || !id) {
          contractEndpoints.value = [];
          return;
        }
        try {
          const c = await api.getContract(id);
          contractEndpoints.value = [slug(c.owner), slug(c.counterparty)];
        } catch {
          contractEndpoints.value = [];
        }
      },
      { immediate: true }
    );

    const selected = computed(() => {
      if (route.name === 'part') return [slug(route.params.name)];
      if (route.name === 'contract') return contractEndpoints.value;
      return [];
    });

    function applySelection() {
      if (!cy) return;
      const set = new Set(selected.value);
      cy.batch(() => {
        cy.nodes().forEach((n) => n.toggleClass('selected', set.has(n.id())));
        // For contract routes, also outline the matching edge.
        if (route.name === 'contract' && route.params.id) {
          cy.edges().forEach((e) =>
            e.toggleClass('selected', e.data('contractId') === route.params.id)
          );
        } else {
          cy.edges().removeClass('selected');
        }
      });
    }
    watch(selected, applySelection);

    // Compute the subgraph that should remain visible for the current focus.
    // Same shape as the Mermaid build; we substitute cy element ids for the
    // DOM-class side effects. Node focus pulls every neighbour edge + its
    // far endpoint; edge focus pulls just the two endpoints + the edge.
    function computeSubgraph(f) {
      if (!f) return null;
      const visibleNodes = new Set();
      const visibleContracts = new Set();   // by contract_id
      if (f.kind === 'node') {
        visibleNodes.add(f.id);
        contractList.forEach((c) => {
          const o = slug(c.owner);
          const cp = slug(c.counterparty);
          if (o === f.id || cp === f.id) {
            visibleNodes.add(o);
            visibleNodes.add(cp);
            visibleContracts.add(c.contract_id);
          }
        });
      } else if (f.kind === 'edge') {
        contractList.forEach((c) => {
          if (c.contract_id === f.id) {
            visibleNodes.add(slug(c.owner));
            visibleNodes.add(slug(c.counterparty));
            visibleContracts.add(c.contract_id);
          }
        });
      }
      return { visibleNodes, visibleContracts };
    }

    function applyFocus() {
      if (!cy) return;
      const sub = computeSubgraph(focus.value);
      // Recompute dagre positions against just the visible subset so the
      // focused 2-or-N-node neighbourhood fills the canvas instead of
      // hanging in the same coordinate it had in the full graph. On the
      // live database the unfocused nodes are often very far away, which
      // left the focused subgraph stranded in a corner of empty space.
      const parts = sub
        ? partList.filter((p) => sub.visibleNodes.has(slug(p.name)))
        : partList;
      const contracts = sub
        ? contractList.filter((c) => sub.visibleContracts.has(c.contract_id))
        : contractList;
      const positions = computeDagrePositions(parts, contracts, orientation.value);
      cy.batch(() => {
        if (!sub) {
          cy.elements().removeClass('hidden');
        } else {
          cy.nodes().forEach((n) => n.toggleClass('hidden', !sub.visibleNodes.has(n.id())));
          cy.edges().forEach((e) =>
            e.toggleClass('hidden', !sub.visibleContracts.has(e.data('contractId')))
          );
        }
        cy.nodes().forEach((n) => {
          const p = positions[n.id()];
          if (p) n.position(p);
        });
      });
      // Frame the visible subgraph. cy.stop(true, true) clears any
      // queued/in-flight animation and jumps it to its end state before
      // the new one starts — without it, rapid chained clicks would
      // stack 250ms animations sequentially (click → click → click =
      // 750ms of camera churn). Animated so the user sees the
      // transition rather than a jarring snap; ':visible' keeps hidden
      // nodes out of the bounding box.
      cy.stop(true, true);
      cy.animate({ fit: { eles: cy.nodes(':visible'), padding: 30 } }, { duration: 250 });
    }
    watch(focus, applyFocus);

    // Keep focus following the route. Catalog row clicks, header search,
    // browser back, contract rows in PartDetail — all of these change the
    // route, and the graph should converge on the new focus subgraph for
    // each (#70: symmetric with clicking the same entity in the graph).
    // Graph click handlers set focus *before* calling router.push, so the
    // immediately-following watcher tick is a no-op on those.
    watch(
      () => [route.name, route.params.name, route.params.id],
      ([name, partName, contractId]) => {
        if (name === 'part' && partName) {
          setFocus({ kind: 'node', id: slug(partName) });
        } else if (name === 'contract' && contractId) {
          setFocus({ kind: 'edge', id: contractId });
        } else if (name === 'home') {
          setFocus(null);
        }
      }
    );

    function clearFocus() {
      setFocus(null);
      if (route.name !== 'home') router.push('/');
    }

    function onKeydown(e) {
      if (e.key === 'Escape' && focus.value) clearFocus();
    }
    onMounted(() => window.addEventListener('keydown', onKeydown));
    onBeforeUnmount(() => {
      window.removeEventListener('keydown', onKeydown);
      if (cy) { cy.destroy(); cy = null; }
    });

    // Search-dimming: nodes whose name/aliases don't substring-match the
    // current search drop to low opacity; edges where neither endpoint
    // matches dim too. Same rule as the catalog's `?match=`.
    function applyDimming() {
      if (!cy) return;
      const q = (search.value || '').trim().toLowerCase();
      cy.batch(() => {
        if (!q) {
          cy.elements().removeClass('dim');
          return;
        }
        const matchingSlugs = new Set();
        for (const p of partList) {
          const hay = [p.name, ...(p.aliases || [])].map((s) => s.toLowerCase());
          if (hay.some((h) => h.includes(q))) matchingSlugs.add(slug(p.name));
        }
        cy.nodes().forEach((n) => n.toggleClass('dim', !matchingSlugs.has(n.id())));
        cy.edges().forEach((e) => {
          const dim = !matchingSlugs.has(e.source().id()) && !matchingSlugs.has(e.target().id());
          e.toggleClass('dim', dim);
        });
      });
    }
    watch(search, applyDimming);

    async function render() {
      status.value = 'loading';
      error.value = null;
      try {
        if (allParts.length === 0) {
          // Server-side `?project=` filter mirrors the catalog pane so both
          // surfaces show the same scoped subset. `includeDeleted` propagates
          // the same way so the graph and catalog stay coherent — toggling
          // it in the header re-fetches both (#75 slice 3).
          const opts = {};
          if (project.value) opts.project = project.value;
          if (includeDeleted.value) opts.includeDeleted = true;
          const [p, c] = await Promise.all([
            api.fetchAll(api.listParts, opts),
            api.fetchAll(api.listContracts, opts),
          ]);
          allParts = p;
          allContracts = c;
          allPartsRef.value = p;
        }

        // agent-internal / agent-external need a picked agent to be
        // meaningful. Short-circuit BEFORE filterForView so the empty-view
        // copy can say "pick an agent" instead of generic "no parts".
        if (AGENT_PICKER_VIEWS.has(view.value) && !agent.value) {
          counts.value = { parts: 0, contracts: 0, bySubtype: { interaction: 0, binding: 0, connection: 0 } };
          status.value = 'agent-unpicked';
          return;
        }

        const { parts, contracts } = filterForView(view.value, allParts, allContracts, agent.value);
        const bySubtype = { interaction: 0, binding: 0, connection: 0 };
        for (const c of contracts) if (c.subtype in bySubtype) bySubtype[c.subtype]++;
        counts.value = { parts: parts.length, contracts: contracts.length, bySubtype };

        if (allParts.length === 0) {
          status.value = 'empty';
          return;
        }
        if (parts.length === 0) {
          status.value = 'empty-view';
          return;
        }

        partList = parts;
        contractList = contracts;

        // Show the container BEFORE creating cy, otherwise the v-show:none
        // means cytoscape sees a 0×0 box and the layout never settles.
        status.value = 'ready';
        // Wait one tick for v-show=true to apply.
        await new Promise((r) => requestAnimationFrame(r));

        if (cy) { cy.destroy(); cy = null; }
        // Compute positions via dagre with per-node rank constraints, then
        // hand cytoscape a preset layout so the canonical tier order is
        // honored regardless of edge direction.
        const positions = computeDagrePositions(parts, contracts, orientation.value);
        cy = cytoscape({
          container: containerRef.value,
          elements: buildElements(parts, contracts, positions),
          style: CY_STYLE,
          layout: { name: 'preset', fit: true, padding: 30 },
          wheelSensitivity: 0.2,
          autoungrabify: true,
          minZoom: 0.3,
          maxZoom: 2.5,
        });

        cy.on('tap', 'node', (e) => {
          const node = e.target;
          setFocus({ kind: 'node', id: node.id() });
          router.push(`/parts/${encodeURIComponent(node.data('name'))}`);
        });
        cy.on('tap', 'edge', (e) => {
          const edge = e.target;
          setFocus({ kind: 'edge', id: edge.data('contractId') });
          router.push(`/contracts/${encodeURIComponent(edge.data('contractId'))}`);
        });
        cy.on('tap', (e) => {
          // Tap on the canvas background (target === cy) clears focus.
          if (e.target === cy && focus.value) clearFocus();
        });

        applySelection();
        applyDimming();
        applyFocus();
      } catch (e) {
        error.value = e;
        status.value = 'error';
      }
    }

    onMounted(render);
    watch(retryNonce, () => { allParts = []; allContracts = []; allPartsRef.value = []; render(); });
    watch(project, () => { allParts = []; allContracts = []; allPartsRef.value = []; setFocus(null); render(); });
    watch(includeDeleted, () => { allParts = []; allContracts = []; allPartsRef.value = []; setFocus(null); render(); });
    watch(view, () => {
      saveView(view.value);
      setFocus(null);
      render();
    });
    // Agent picker change re-renders (re-runs filterForView) without
    // re-fetching — agent is a client-side filter, not a server param.
    // Skip re-render when no agent-* view is active (the agent value
    // can change via URL/back-forward but is inert for subtype views).
    watch(agent, () => {
      if (AGENT_VIEWS.has(view.value)) {
        setFocus(null);
        render();
      }
    });
    watch(orientation, () => {
      saveOrientation(orientation.value);
      render();
    });

    function setView(id) { view.value = id; }
    function toggleOrientation() {
      orientation.value = orientation.value === 'LR' ? 'TB' : 'LR';
    }

    return {
      status, error, counts, containerRef, focus, clearFocus,
      view, views: VIEWS, setView, orientation, toggleOrientation,
      // #79 agent-perspective views
      agent, isAgentPickerView, isAgentView, allPartsRef,
    };
  },
  template: /* html */ `
    <section class="pane graph-pane" aria-label="architecture graph">
      <div class="graph-tabs" role="tablist" aria-label="graph view">
        <button
          v-for="t in views"
          :key="t.id"
          type="button"
          role="tab"
          :aria-selected="view === t.id"
          class="graph-tab"
          :class="{ active: view === t.id }"
          @click="setView(t.id)"
        >{{ t.label }}</button>
        <agent-picker v-if="isAgentPickerView" :parts="allPartsRef" />
        <span class="graph-tabs-spacer"></span>
        <button
          type="button"
          class="graph-orient-toggle"
          :title="'switch to ' + (orientation === 'LR' ? 'top-to-bottom' : 'left-to-right') + ' layout'"
          @click="toggleOrientation"
        >{{ orientation }}</button>
      </div>
      <div class="graph-stage">
        <div v-if="status === 'loading'" class="graph-loading">loading graph…</div>
        <div v-else-if="status === 'empty'" class="graph-empty">no parts registered</div>
        <div v-else-if="status === 'empty-view' && view === 'agent-interfaces'" class="graph-empty">no cross-agent edges — every contract's two endpoints share the same <code>owner_actor</code>, or the agents on each end are anonymous (legacy)</div>
        <div v-else-if="status === 'empty-view' && view === 'agent-internal'" class="graph-empty">no internal edges for agent <code>{{ agent }}</code> — this agent's parts don't have contracts between each other</div>
        <div v-else-if="status === 'empty-view' && view === 'agent-external'" class="graph-empty">no external edges for agent <code>{{ agent }}</code> — none of this agent's parts have contracts crossing the ownership boundary</div>
        <div v-else-if="status === 'empty-view'" class="graph-empty">no parts in this view — switch tabs or register parts of the matching subtype</div>
        <div v-else-if="status === 'agent-unpicked'" class="graph-empty">pick an agent in the dropdown above to populate this view</div>
        <div v-else-if="status === 'error'" class="graph-error">
          <div class="graph-error-status">graph load failed</div>
          <div class="graph-error-detail">{{ error.detail || error.message }}</div>
        </div>
        <div
          ref="containerRef"
          v-show="status === 'ready'"
          class="graph-container"
        ></div>
      </div>
      <div class="graph-legend">
        <span class="legend-item"><span class="legend-swatch swatch-node"></span>{{ counts.parts }} parts</span>
        <span class="legend-item" title="interaction (request/response)"><span class="legend-swatch swatch-edge edge-interaction"></span>▷ {{ counts.bySubtype.interaction }}</span>
        <span class="legend-item" title="binding (structural composition)"><span class="legend-swatch swatch-edge edge-binding"></span>▣ {{ counts.bySubtype.binding }}</span>
        <span class="legend-item" title="connection (runtime link)"><span class="legend-swatch swatch-edge edge-connection"></span>┄ {{ counts.bySubtype.connection }}</span>
        <span class="legend-spacer"></span>
        <button v-if="focus" type="button" class="legend-link" @click="clearFocus" title="ESC, or click empty graph background">clear focus</button>
        <span v-else class="legend-hint">click a node or edge label to focus</span>
      </div>
    </section>
  `,
};
