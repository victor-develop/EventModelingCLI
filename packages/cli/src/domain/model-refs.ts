import type { ModelSnapshot } from './types';

/** Hand-edited YAML can lack a list; leave it as it is, so validation can report it. */
function mapList<T>(list: T[], fn: (item: T) => T): T[] {
  return Array.isArray(list) ? list.map(fn) : list;
}

/**
 * Rewrite every reference to a node, by id or canonicalId, across a model.
 * An entity's own id and canonicalId are left alone, and so are `meta` and text.
 */
export function mapNodeRefs(model: ModelSnapshot, ref: (value: string) => string): ModelSnapshot {
  return {
    nodes: model.nodes.map(node => ({
      ...node,
      ...(node.role ? { role: ref(node.role) } : {}),
      ...(node.ownerRole ? { ownerRole: ref(node.ownerRole) } : {}),
      ...(node.parentCanonicalId ? { parentCanonicalId: ref(node.parentCanonicalId) } : {}),
    })),
    edges: model.edges.map(edge => ({
      ...edge,
      fromNodeId: ref(edge.fromNodeId),
      toNodeId: ref(edge.toNodeId),
      ...(edge.viaNodeId ? { viaNodeId: ref(edge.viaNodeId) } : {}),
    })),
    commandSchemas: model.commandSchemas.map(schema => ({ ...schema, commandNodeId: ref(schema.commandNodeId) })),
    eventSchemas: model.eventSchemas.map(schema => ({ ...schema, eventNodeId: ref(schema.eventNodeId) })),
    viewModelSchemas: model.viewModelSchemas.map(schema => ({
      ...schema,
      viewModelNodeId: ref(schema.viewModelNodeId),
      fields: mapList(schema.fields, field => (field?.source?.eventNodeId
        ? { ...field, source: { ...field.source, eventNodeId: ref(field.source.eventNodeId) } }
        : field)),
    })),
    proposals: model.proposals.map(proposal => ({
      ...proposal,
      storyId: ref(proposal.storyId),
      candidateRootCommandIds: mapList(proposal.candidateRootCommandIds, ref),
      resolvedSubgraph: proposal.resolvedSubgraph && {
        ...proposal.resolvedSubgraph,
        coreNodes: mapList(proposal.resolvedSubgraph.coreNodes, ref),
        interfaceNodes: mapList(proposal.resolvedSubgraph.interfaceNodes, ref),
        boundaryNodes: mapList(proposal.resolvedSubgraph.boundaryNodes, ref),
      },
      overrides: mapList(proposal.overrides, override => (
        override ? { ...override, path: mapList(override.path, ref) } : override
      )),
    })),
  };
}
