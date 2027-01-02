import type { ModelSnapshot } from './types';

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
      fields: schema.fields.map(field => (field.source?.eventNodeId
        ? { ...field, source: { ...field.source, eventNodeId: ref(field.source.eventNodeId) } }
        : field)),
    })),
    proposals: model.proposals.map(proposal => ({
      ...proposal,
      storyId: ref(proposal.storyId),
      candidateRootCommandIds: proposal.candidateRootCommandIds.map(ref),
      resolvedSubgraph: {
        coreNodes: proposal.resolvedSubgraph.coreNodes.map(ref),
        interfaceNodes: proposal.resolvedSubgraph.interfaceNodes.map(ref),
        boundaryNodes: proposal.resolvedSubgraph.boundaryNodes.map(ref),
      },
      overrides: proposal.overrides.map(override => ({ ...override, path: override.path.map(ref) })),
    })),
  };
}
