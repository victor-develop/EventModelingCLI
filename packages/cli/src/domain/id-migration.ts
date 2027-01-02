import { createHash } from 'node:crypto';
import { encodeIdText, isSequentialId } from './ids';
import { mapNodeRefs } from './model-refs';
import type { Edge, ModelSnapshot } from './types';

export interface IdChange {
  entityType: 'node' | 'edge' | 'proposal';
  from: string;
  to: string;
  label: string;
}

export interface IdMigrationPlan {
  changes: IdChange[];
  /** Node ids that several nodes share and something refers to, so the target is unknown. */
  ambiguousRefs: string[];
  /** Same entities in the same order as the input. */
  model: ModelSnapshot;
}

/**
 * Plan replacing sequential and duplicated ids. New ids are derived from the old
 * entity, not random: running this on two branches gives both the same ids, and
 * running it again after an interruption continues where it stopped.
 */
export function planIdMigration(model: ModelSnapshot): IdMigrationPlan {
  const nodeIds = countIds(model.nodes);
  const edgeIds = countIds(model.edges);
  const proposalIds = countIds(model.proposals);
  const names = new Set(model.nodes.map(node => node.canonicalId));
  const changes: IdChange[] = [];
  const next = (
    entityType: IdChange['entityType'],
    entity: { id: string },
    counts: Map<string, number>,
    identity: unknown[],
    label: string,
  ): string => {
    if (!isSequentialId(entity.id) && counts.get(entity.id) === 1) return entity.id;
    const digest = createHash('sha256').update(JSON.stringify([entityType, entity.id, ...identity])).digest();
    const to = `${entityType}_${encodeIdText(digest.subarray(0, 20))}`;
    changes.push({ entityType, from: entity.id, to, label });
    return to;
  };

  const newNodeIds = model.nodes.map(node => (
    next('node', node, nodeIds, [node.projectId, node.canonicalId], node.canonicalId)
  ));
  const nodeIdMap = new Map(model.nodes.map((node, index) => [node.id, newNodeIds[index]!]));
  const ambiguousRefs = new Set<string>();
  const mapped = mapNodeRefs(model, (value) => {
    if (names.has(value)) return value;
    if ((nodeIds.get(value) ?? 0) > 1) ambiguousRefs.add(value);
    return nodeIdMap.get(value) ?? value;
  });

  // Identity uses the original references, so it does not depend on which nodes were already migrated.
  const newEdgeIds = model.edges.map(edge => next(
    'edge',
    edge,
    edgeIds,
    [edge.projectId, edge.type, edge.fromNodeId, edge.toNodeId, edge.viaNodeId ?? null],
    `${edge.type}: ${edge.fromNodeId} -> ${edge.toNodeId}`,
  ));
  keepDistinctEdges(mapped.edges, newEdgeIds, changes);
  const newProposalIds = model.proposals.map(proposal => (
    next('proposal', proposal, proposalIds, [proposal.storyId], proposal.storyId)
  ));
  const proposalIdMap = new Map(model.proposals.map((proposal, index) => [proposal.id, newProposalIds[index]!]));

  return {
    changes,
    ambiguousRefs: [...ambiguousRefs].sort(),
    model: {
      ...mapped,
      nodes: mapped.nodes.map((node, index) => ({ ...node, id: newNodeIds[index]! })),
      edges: mapped.edges.map((edge, index) => ({ ...edge, id: newEdgeIds[index]! })),
      proposals: mapped.proposals.map((proposal, index) => ({
        ...proposal,
        id: newProposalIds[index]!,
        ...(proposal.previousProposalId
          ? { previousProposalId: proposalIdMap.get(proposal.previousProposalId) ?? proposal.previousProposalId }
          : {}),
      })),
    },
  };
}

/** Two edges with the same old id and ends, but different meta, still need two ids. */
function keepDistinctEdges(edges: Edge[], newIds: string[], changes: IdChange[]): void {
  const contentById = new Map<string, string>();
  edges.forEach((edge, index) => {
    const baseId = newIds[index]!;
    const content = JSON.stringify({ ...edge, id: '' });
    let id = baseId;
    for (let copy = 2; contentById.has(id) && contentById.get(id) !== content; copy += 1) id = `${baseId}_${copy}`;
    contentById.set(id, content);
    if (id === baseId) return;
    newIds[index] = id;
    changes.filter(change => change.entityType === 'edge' && change.from === edge.id && change.to === baseId).at(-1)!.to = id;
  });
}

function countIds(entities: Array<{ id: string }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { id } of entities) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
