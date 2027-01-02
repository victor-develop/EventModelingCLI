import {
  Occurrence,
  DisplayEdge,
  DisplayNodeKind,
  LayoutConfig,
  DEFAULT_LAYOUT_CONFIG,
} from './types';

const ANCHOR_STAGE_MAP: Record<DisplayNodeKind, number> = {
  role: 0,
  shared: 0,
  cmd: 1,
  evt: 2,
  viewModel: 3,
};

const STAGE_OFFSET: Record<DisplayNodeKind, number> = {
  role: 0,
  shared: 0,
  cmd: 1,
  evt: 2,
  viewModel: 3,
};

interface EdgeOccLink {
  fromOccId: string;
  toOccId: string;
  displayEdge?: DisplayEdge;
  kind?: string;
}

export function assignStages(
  occurrences: Occurrence[],
  edgeOccLinks: EdgeOccLink[],
  anchorOccId: string,
  config: LayoutConfig = DEFAULT_LAYOUT_CONFIG,
): Occurrence[] {
  const result = occurrences.map(o => ({ ...o }));
  const byId = new Map(result.map(o => [o.occurrenceId, o]));

  const anchor = byId.get(anchorOccId);
  if (!anchor) return result;

  for (const occ of result) {
    occ.stageIndex = ANCHOR_STAGE_MAP[occ.nodeKind] ?? 0;
  }

  const anchorBase = ANCHOR_STAGE_MAP[anchor.nodeKind] ?? 0;
  for (const occ of result) {
    if (occ.canonicalNodeId === anchor.canonicalNodeId) {
      occ.stageIndex = anchorBase;
    }
  }

  // Flows loop (event -> view -> UI -> command). Links that close a loop cannot
  // point right, so leave them out; otherwise every pass pushes the loop further.
  const forwardLinks = withoutLoopLinks(result, edgeOccLinks, anchorOccId);
  for (let iteration = 0; iteration < result.length; iteration++) {
    let changed = false;
    for (const link of forwardLinks) {
      const from = byId.get(link.fromOccId);
      const to = byId.get(link.toOccId);
      if (!from || !to) continue;
      const nextStage = from.stageIndex + 1;
      if (to.stageIndex < nextStage) {
        to.stageIndex = nextStage;
        changed = true;
      }
    }
    if (!changed) break;
  }

  for (const occ of result) {
    occ.x = occ.stageIndex * config.stageGap;
  }

  return result;
}

/** Drop links that lead back to a node already on the current depth-first path. */
function withoutLoopLinks(
  occurrences: Occurrence[],
  links: EdgeOccLink[],
  anchorOccId: string,
): EdgeOccLink[] {
  const outgoing = new Map<string, EdgeOccLink[]>();
  for (const link of links) {
    const group = outgoing.get(link.fromOccId);
    if (group) group.push(link);
    else outgoing.set(link.fromOccId, [link]);
  }

  const loopLinks = new Set<EdgeOccLink>();
  const state = new Map<string, 'onPath' | 'done'>();
  for (const startId of [anchorOccId, ...occurrences.map(occ => occ.occurrenceId)]) {
    if (state.has(startId)) continue;
    state.set(startId, 'onPath');
    const path = [{ id: startId, next: 0 }];
    while (path.length > 0) {
      const current = path[path.length - 1]!;
      const link = outgoing.get(current.id)?.[current.next];
      if (!link) {
        state.set(current.id, 'done');
        path.pop();
        continue;
      }
      current.next += 1;
      const seen = state.get(link.toOccId);
      if (seen === 'onPath') loopLinks.add(link);
      if (!seen) {
        state.set(link.toOccId, 'onPath');
        path.push({ id: link.toOccId, next: 0 });
      }
    }
  }
  return links.filter(link => !loopLinks.has(link));
}
