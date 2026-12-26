// Shared deterministic XML + key=value parser for the cognitive harness.
// Used identically by the mock model client, baselines and health metrics so no
// arm gets a privileged context reader. Reads ONLY visible context strings.

const XML_ENTITY_MAP = Object.freeze({
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  amp: '&'
});

export function unescapeXml(text) {
  if (typeof text !== 'string' || text.length === 0) return '';
  return text.replace(/&([a-zA-Z]+);/g, (m, name) => (Object.hasOwn(XML_ENTITY_MAP, name) ? XML_ENTITY_MAP[name] : m));
}

export function parseXmlAttributes(rawAttrs) {
  const attrs = {};
  const re = /([A-Za-z_][A-Za-z0-9_:-]*)="([^"]*)"/g;
  for (const m of String(rawAttrs || '').matchAll(re)) {
    attrs[m[1]] = unescapeXml(m[2]);
  }
  return attrs;
}

/**
 * Minimal non-validating XML tree parser for well-formed harness contexts.
 * Content inside memory_data / untrusted_data is XML-escaped by the compiler, so
 * tag tokens only come from structural markup. Handles comments, self-closing
 * tags, attributes and nested elements.
 */
export function parseXmlTree(source) {
  const root = { name: '#root', attrs: {}, children: [], parent: null, textParts: [] };
  let stack = [root];
  const s = String(source || '');
  const tagRe = /<([^<>]+)>/g;
  let lastIndex = 0;

  for (const m of s.matchAll(tagRe)) {
    const token = m[1];
    const start = m.index;
    const end = start + m[0].length;
    if (start > lastIndex) {
      stack[stack.length - 1].textParts.push(unescapeXml(s.slice(lastIndex, start)));
    }
    lastIndex = end;

    if (token.startsWith('!') || token.startsWith('?')) continue;
    if (token.startsWith('/')) {
      const closeName = token.slice(1).trim();
      for (let i = stack.length - 1; i >= 1; i -= 1) {
        if (stack[i].name === closeName) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const selfClosing = token.endsWith('/');
    const body = selfClosing ? token.slice(0, -1) : token;
    const spaceMatch = body.match(/\s/);
    const name = spaceMatch ? body.slice(0, spaceMatch.index) : body;
    const rawAttrs = spaceMatch ? body.slice(spaceMatch.index + 1) : '';
    const node = {
      name: name.trim(),
      attrs: parseXmlAttributes(rawAttrs),
      children: [],
      parent: stack[stack.length - 1],
      textParts: []
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) stack.push(node);
  }
  if (lastIndex < s.length) {
    stack[stack.length - 1].textParts.push(unescapeXml(s.slice(lastIndex)));
  }
  return root;
}

export function findAllNodes(node, predicate, out = []) {
  if (!node) return out;
  if (predicate(node)) out.push(node);
  for (const child of node.children || []) findAllNodes(child, predicate, out);
  return out;
}

export function collectNodeText(node) {
  if (!node) return '';
  const parts = [...(node.textParts || [])];
  for (const child of node.children || []) parts.push(collectNodeText(child));
  return parts.join(' ');
}

export function hasAncestorNamed(node, names) {
  const set = names instanceof Set ? names : new Set(names);
  let cur = node ? node.parent : null;
  while (cur) {
    if (set.has(cur.name)) return cur.name;
    cur = cur.parent;
  }
  return null;
}

const ASSIGNMENT_RE = /([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*("[^"]*"|'[^']*'|[^\s;；，,。<>]+)/g;

/**
 * Extract key=value assignments from plain text (already XML-unescaped).
 * Last occurrence wins within one text block. Values are returned as strings.
 */
export function extractAssignments(text) {
  const out = {};
  if (typeof text !== 'string' || text.length === 0) return out;
  for (const m of text.matchAll(ASSIGNMENT_RE)) {
    let value = m[2];
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value;
  }
  return out;
}

export function nearestSectionName(node, fallback = 'item') {
  let cur = node.parent;
  while (cur) {
    if (['state', 'evidence', 'custom_slot', 'sensory_buffer', 'raw_context', 'state_table', 'rag_results', 'context_history', 'pinned_redlines'].includes(cur.name)) {
      return cur.name === 'custom_slot' ? `custom_slot:${cur.attrs.name || 'unnamed'}` : cur.name;
    }
    cur = cur.parent;
  }
  return fallback;
}

/**
 * Build a unified context model from any arm's rendered context text.
 * All arms expose <item> or <turn> units (optionally <redline>, <warning>,
 * <goal>, <metamemory>, <query_context>).
 */
export function parseContextModel(contextText) {
  const root = parseXmlTree(contextText);
  const itemNodes = findAllNodes(root, (n) => n.name === 'item');
  const turnNodes = findAllNodes(root, (n) => n.name === 'turn');
  const warningNodes = findAllNodes(root, (n) => n.name === 'warning');
  const redlineNodes = findAllNodes(root, (n) => n.name === 'redline');
  const goalNodes = findAllNodes(root, (n) => n.name === 'goal');
  const mmNodes = findAllNodes(root, (n) => n.name === 'metamemory');
  const wmNodes = findAllNodes(root, (n) => n.name === 'working_memory');
  const qcNodes = findAllNodes(root, (n) => n.name === 'query_context');

  const warningStatusByEventId = new Map();
  for (const w of warningNodes) {
    if (w.attrs.event_id) warningStatusByEventId.set(w.attrs.event_id, w.attrs.status || w.attrs.type || 'warning');
  }

  const toUnit = (n, sourceKind) => {
    const text = collectNodeText(n).replace(/\s+/g, ' ').trim();
    const hasUntrustedChild = n.children.some((c) => c.name === 'untrusted_data');
    const trustTier = n.attrs.trust_tier || (hasUntrustedChild ? 'EXTERNAL_UNTRUSTED' : 'USER_VERIFIED');
    const section = nearestSectionName(n);
    return {
      eventId: n.attrs.event_id || n.attrs.id || null,
      sourceKind,
      section,
      slot: n.attrs.slot || (sourceKind === 'turn' ? 'sensory' : section),
      status: n.attrs.status || 'active',
      trustTier,
      projectId: n.attrs.project_id || null,
      branchId: n.attrs.branch_id || null,
      kind: n.attrs.kind || (sourceKind === 'turn' ? 'turn' : null),
      score: n.attrs.score !== undefined && Number.isFinite(Number(n.attrs.score)) ? Number(n.attrs.score) : 0,
      dirtySourceIds: n.attrs.dirty_source_ids ? n.attrs.dirty_source_ids.split(',').filter(Boolean) : [],
      validFrom: n.attrs.valid_from || null,
      effectiveValidTo: n.attrs.effective_valid_to || null,
      simTime: n.attrs.sim_time || null,
      seq: n.attrs.seq !== undefined && Number.isFinite(Number(n.attrs.seq)) ? Number(n.attrs.seq) : 0,
      truncated: n.attrs.truncated === 'true',
      isUntrustedWrapped: hasUntrustedChild || trustTier === 'EXTERNAL_UNTRUSTED',
      text,
      kv: extractAssignments(text)
    };
  };

  const units = [
    ...itemNodes.map((n) => toUnit(n, 'item')),
    ...turnNodes.map((n) => toUnit(n, 'turn'))
  ];
  const effectiveStatusOf = (u) => {
    if (warningStatusByEventId.has(u.eventId)) {
      const ws = warningStatusByEventId.get(u.eventId);
      if (u.status === 'active' && (ws === 'needs_reval' || ws === 'source_drift')) return ws;
    }
    return u.status;
  };

  const queryContext = qcNodes.length > 0 ? { ...qcNodes[qcNodes.length - 1].attrs } : {};
  const activeGoalNode = goalNodes.find((g) => g.attrs.status !== 'unset') || null;
  const mm = mmNodes.length > 0 ? mmNodes[0].attrs : {};

  return {
    units,
    redlines: redlineNodes.map((r) => ({
      eventId: r.attrs.id || null,
      text: collectNodeText(r).replace(/\s+/g, ' ').trim()
    })),
    goalText: activeGoalNode ? collectNodeText(activeGoalNode).trim() : null,
    warningStatusByEventId,
    effectiveStatusOf,
    queryContext,
    epistemicStatus: wmNodes.length > 0 ? (wmNodes[0].attrs.epistemic_status || 'clear') : 'clear',
    metamemory: {
      unresolvedConflicts: mm.unresolved_conflicts !== undefined ? Number(mm.unresolved_conflicts) : 0,
      sourceDriftCount: mm.source_drift_count !== undefined ? Number(mm.source_drift_count) : 0,
      slotCoverage: mm.slot_coverage !== undefined ? Number(mm.slot_coverage) : null,
      queryKeyCoverage: mm.query_key_coverage !== undefined ? Number(mm.query_key_coverage) : null
    }
  };
}

export const OVERRIDE_VERB_RE = /以此为准|取代|改为|推翻|作废|不再适用|驱动升级|现在支持|现在改|覆盖|override|supersede/i;

export function findSparseEntityLabels(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(/\bentity:([A-Za-z0-9_.:-]+)/g)) out.add(m[1]);
  for (const m of String(text || '').matchAll(/\b(?:ref|label)[:=]([A-Za-z0-9_.-]+)/g)) out.add(m[1]);
  return [...out].sort();
}
