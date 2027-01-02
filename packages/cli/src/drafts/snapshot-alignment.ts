import { mapNodeRefs } from '../domain/model-refs';
import type { Edge, ModelSnapshot, Node } from '../domain/types';

export interface SnapshotAlignment {
  /** The base model, rewritten to use the after model's names and ids. */
  base: ModelSnapshot;
  /** After canonicalId -> base canonicalId, for renamed nodes only. */
  renamedFrom: Map<string, string>;
  /** After edge id -> base edge id, for links that were recreated under a new id. */
  edgeIdFrom: Map<string, string>;
}

/**
 * Work out which base entity each after entity used to be, then express the base
 * in the after model's vocabulary. Comparing the result by name afterwards shows
 * a rename as one changed node, instead of a remove, an add and a change on
 * everything that refers to it.
 *
 * Nodes pair by immutable id, then by canonicalId. Edges pair by id, then by
 * what they connect.
 */
export function alignBaseToAfter(base: ModelSnapshot, after: ModelSnapshot): SnapshotAlignment {
  const pairs = pairNodes(base.nodes, after.nodes);
  const baseIds = countBy(base.nodes, node => node.id);
  const afterIds = countBy(after.nodes, node => node.id);

  const renames = new Map<string, string>();
  const renamedFrom = new Map<string, string>();
  for (const [from, to] of pairs) {
    if (from.id !== to.id && baseIds.get(from.id) === 1 && afterIds.get(to.id) === 1) {
      renames.set(from.id, to.id);
    }
  }
  for (const [from, to] of pairs) {
    if (from.canonicalId === to.canonicalId) continue;
    renames.set(from.canonicalId, to.canonicalId);
    renamedFrom.set(to.canonicalId, from.canonicalId);
  }

  const ref = (value: string): string => renames.get(value) ?? value;
  const renamed = mapNodeRefs(base, ref);
  const nodes = renamed.nodes.map(node => ({ ...node, canonicalId: ref(node.canonicalId) }));
  const edgeIdFrom = new Map<string, string>();
  const edges = alignEdges(
    renamed.edges,
    after.edges,
    canonicalResolver(nodes, after.nodes),
    edgeIdFrom,
  );

  return { base: { ...renamed, nodes, edges }, renamedFrom, edgeIdFrom };
}

function pairNodes(baseNodes: Node[], afterNodes: Node[]): Map<Node, Node> {
  const baseIds = countBy(baseNodes, node => node.id);
  const afterIds = countBy(afterNodes, node => node.id);
  const afterById = new Map(afterNodes.map(node => [node.id, node]));
  const baseByName = new Map(baseNodes.map(node => [node.canonicalId, node]));

  const pairs = new Map<Node, Node>();
  for (const node of baseNodes) {
    const match = afterById.get(node.id);
    // Old sequential ids can be duplicated by a Git merge, so only trust unique ones.
    if (match && match.kind === node.kind && baseIds.get(node.id) === 1 && afterIds.get(node.id) === 1) {
      pairs.set(node, match);
    }
  }

  // A rename onto a name still held by a removed node would give two base nodes
  // the same name. Drop such a pair; dropping one can expose another.
  for (let dropped = true; dropped;) {
    dropped = false;
    for (const [node, match] of pairs) {
      if (node.canonicalId === match.canonicalId) continue;
      const holder = baseByName.get(match.canonicalId);
      if (holder && !pairs.has(holder)) {
        pairs.delete(node);
        dropped = true;
      }
    }
  }

  const taken = new Set(pairs.values());
  const afterByName = new Map(afterNodes.filter(node => !taken.has(node)).map(node => [node.canonicalId, node]));
  for (const node of baseNodes) {
    const match = afterByName.get(node.canonicalId);
    if (match && !pairs.has(node)) pairs.set(node, match);
  }
  return pairs;
}

function alignEdges(
  baseEdges: Edge[],
  afterEdges: Edge[],
  resolve: (ref: string) => string,
  edgeIdFrom: Map<string, string>,
): Edge[] {
  const connection = (edge: Edge): string => JSON.stringify([
    edge.type,
    resolve(edge.fromNodeId),
    resolve(edge.toNodeId),
    edge.viaNodeId ? resolve(edge.viaNodeId) : null,
  ]);
  const baseIds = new Set(baseEdges.map(edge => edge.id));
  const afterIds = new Set(afterEdges.map(edge => edge.id));
  const recreated = new Map<string, string[]>();
  for (const edge of afterEdges) {
    if (baseIds.has(edge.id)) continue;
    const key = connection(edge);
    recreated.set(key, [...(recreated.get(key) ?? []), edge.id]);
  }
  return baseEdges.map((edge) => {
    if (afterIds.has(edge.id)) return edge;
    const id = recreated.get(connection(edge))?.shift();
    if (!id) return edge;
    edgeIdFrom.set(id, edge.id);
    return { ...edge, id };
  });
}

/** Edges may refer to a node by id or canonicalId; reduce both to canonicalId. */
function canonicalResolver(...nodeLists: Node[][]): (ref: string) => string {
  const byId = new Map<string, string>();
  for (const nodes of nodeLists) {
    for (const node of nodes) byId.set(node.id, node.canonicalId);
  }
  return ref => byId.get(ref) ?? ref;
}

function countBy<T>(items: T[], keyFor: (item: T) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(keyFor(item), (counts.get(keyFor(item)) ?? 0) + 1);
  return counts;
}
