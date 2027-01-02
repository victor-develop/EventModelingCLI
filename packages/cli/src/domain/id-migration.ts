import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { encodeIdText, isSequentialId } from './ids';
import { mapNodeRefs } from './model-refs';
import type { ModelSnapshot, Node } from './types';

type EntityType = 'node' | 'edge' | 'proposal';

export interface IdChange {
  entityType: EntityType;
  from: string;
  to: string;
  label: string;
}

export interface IdMigrationPlan {
  changes: IdChange[];
  /** How many references to nodes are rewritten. */
  updatedRefCount: number;
  /** Referenced node ids that several nodes have, or had before migration, so the target is unknown. */
  ambiguousRefs: string[];
  /** Old node ids that are referred to but belong to no node. */
  unresolvedRefs: string[];
  /** Same entities in the same order as the input. */
  model: ModelSnapshot;
}

/**
 * Plan replacing sequential and duplicated ids. New ids are derived from the old
 * entity, not random: an entity that is the same on two branches gets the same id
 * on both, and running this again after an interruption continues where it stopped.
 *
 * `isMisfiled` marks an edge or proposal stored under a file name other than its
 * id. It gets a new id too, because it cannot be looked up by the one it has.
 */
export function planIdMigration(
  model: ModelSnapshot,
  isMisfiled: (entity: { id: string }) => boolean = () => false,
): IdMigrationPlan {
  const changes: IdChange[] = [];
  const nodeIds = countIds(model.nodes);
  const names = new Set(model.nodes.map(node => node.canonicalId));

  const newNodeIds = model.nodes.map((node) => {
    if (!needsNewId(node, nodeIds)) return node.id;
    const to = derivedNodeId(node.id, node);
    changes.push({ entityType: 'node', from: node.id, to, label: node.canonicalId });
    return to;
  });

  const ambiguousRefs = new Set<string>();
  const unresolvedRefs = new Set<string>();
  const resolved = new Map<string, string>();
  const resolveRef = (value: string): string => {
    const isOldId = isSequentialId(value);
    // Old ids repeat across branches, so besides the node holding this id, count
    // every migrated node that used to hold it. Guessing would link the wrong one.
    const candidates = newNodeIds.filter((_, index) => {
      const node = model.nodes[index]!;
      return node.id === value || (isOldId && !isSequentialId(node.id) && node.id === derivedNodeId(value, node));
    });
    if (candidates.length > 1) ambiguousRefs.add(value);
    if (candidates.length === 0 && isOldId) unresolvedRefs.add(value);
    return candidates.length === 1 ? candidates[0]! : value;
  };
  let updatedRefCount = 0;
  const mapped = mapNodeRefs(model, (value) => {
    if (names.has(value)) return value;
    if (!resolved.has(value)) resolved.set(value, resolveRef(value));
    const next = resolved.get(value)!;
    if (next !== value) updatedRefCount += 1;
    return next;
  });

  // Identity uses the original references, so it does not depend on which nodes were already migrated.
  const edges = assignIds('edge', model.edges, mapped.edges, changes, isMisfiled, edge => ({
    identity: [edge.projectId, edge.type, edge.fromNodeId, edge.toNodeId, edge.viaNodeId ?? null],
    label: `${edge.type}: ${edge.fromNodeId} -> ${edge.toNodeId}`,
  }));
  const proposals = assignIds('proposal', model.proposals, mapped.proposals, changes, isMisfiled, proposal => ({
    identity: [proposal.storyId],
    label: proposal.storyId,
  }));
  const proposalIdMap = new Map(model.proposals.map((proposal, index) => [proposal.id, proposals[index]!.id]));

  return {
    changes,
    updatedRefCount,
    ambiguousRefs: [...ambiguousRefs].sort(),
    unresolvedRefs: [...unresolvedRefs].sort(),
    model: {
      ...mapped,
      nodes: mapped.nodes.map((node, index) => ({ ...node, id: newNodeIds[index]! })),
      edges,
      proposals: proposals.map(proposal => (proposal.previousProposalId
        ? { ...proposal, previousProposalId: proposalIdMap.get(proposal.previousProposalId) ?? proposal.previousProposalId }
        : proposal)),
    },
  };
}

/**
 * Edges and proposals are stored in files named by id, so two different ones must
 * never get the same id. Ids that stay are reserved before any new id is chosen.
 */
function assignIds<T extends { id: string }>(
  entityType: EntityType,
  originals: T[],
  entities: T[],
  changes: IdChange[],
  isMisfiled: (original: { id: string }) => boolean,
  describe: (original: T) => { identity: unknown[]; label: string },
): T[] {
  const counts = countIds(entities);
  const isChanging = entities.map((entity, index) => needsNewId(entity, counts) || isMisfiled(originals[index]!));
  const taken = new Map<string, T>();
  entities.forEach((entity, index) => {
    if (!isChanging[index]) taken.set(entity.id, entity);
  });
  return entities.map((entity, index) => {
    if (!isChanging[index]) return entity;
    const { identity, label } = describe(originals[index]!);
    const baseId = derivedId(entityType, entity.id, identity);
    let next = { ...entity, id: baseId };
    for (let copy = 2; taken.has(next.id) && !isDeepStrictEqual(taken.get(next.id), next); copy += 1) {
      next = { ...entity, id: `${baseId}_${copy}` };
    }
    taken.set(next.id, next);
    changes.push({ entityType, from: entity.id, to: next.id, label });
    return next;
  });
}

function needsNewId(entity: { id: string }, counts: Map<string, number>): boolean {
  return isSequentialId(entity.id) || counts.get(entity.id) !== 1;
}

function derivedNodeId(oldId: string, node: Node): string {
  return derivedId('node', oldId, [node.projectId, node.canonicalId]);
}

function derivedId(entityType: EntityType, oldId: string, identity: unknown[]): string {
  const digest = createHash('sha256').update(JSON.stringify([entityType, oldId, ...identity])).digest();
  return `${entityType}_${encodeIdText(digest.subarray(0, 20))}`;
}

function countIds(entities: Array<{ id: string }>): Map<string, number> {
  const counts = new Map<string, number>();
  for (const { id } of entities) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}
