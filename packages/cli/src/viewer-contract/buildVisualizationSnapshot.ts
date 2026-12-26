import { buildGraph, resolveNodeId, walkGraph } from '../graph/graph-builder';
import type { Graph } from '../graph/graph-builder';
import { EVENT_MODELING_EDGE_TYPES, toEventModelingEdges } from '../domain/event-modeling-edges';
import type { Edge, ModelSnapshot, Node } from '../domain/types';
import type { LayoutState } from '../layout/types';
import { LayoutEngine } from '../layout/layout-engine';
import type { Workspace } from '../workspace/workspace';
import {
  createLaneDescriptors,
  createLaneDescriptorsFromOccurrences,
  createVisibleLaneMap,
} from './lanePolicy';
import {
  computeVisibleSwimlaneRects,
  normalizeOccurrencesForViewer,
  normalizeRenderedEdgesForViewer,
} from './normalize';
import {
  applyTruncatedPathPolicy,
  buildEnvelopeFromWalkBranches,
  buildWalkEnvelope,
  collectDomainEdges,
  collectDomainNodes,
} from './envelope';
import { resolveNodeLaneMap } from './laneAssignment';
import { redactDiffValue } from './redaction';
import type { SnapshotDirection, VisualizationSnapshot } from './types';
import { VisualizationSnapshotError } from './types';

export function buildVisualizationSnapshot(args: {
  workspace: Workspace;
  modelSnapshot?: ModelSnapshot;
  projectName?: string;
  focus: string;
  direction?: SnapshotDirection;
  hops?: number;
  includeTruncatedPaths?: boolean;
}): VisualizationSnapshot {
  const manifest = args.workspace.getManifest();
  if (!manifest) {
    throw new VisualizationSnapshotError(
      'NO_PROJECT',
      'No active project. Run em project init or em project open.',
      400,
    );
  }

  const nodes = args.modelSnapshot?.nodes ?? args.workspace.listNodes();
  const edges = args.modelSnapshot?.edges ?? args.workspace.listEdges();
  const projectName = args.projectName ?? manifest.name;
  const domainGraph = buildGraph(nodes, edges);
  const graph = buildGraph(nodes, toEventModelingEdges(edges));
  const allDomainNodes = collectCanonicalGraphNodes(domainGraph);
  const nodeLaneMap = resolveNodeLaneMap(domainGraph);
  const resolvedFocus = resolveNodeId(domainGraph, args.focus);
  if (!resolvedFocus) {
    throw new VisualizationSnapshotError(
      'NOT_FOUND',
      `Focus node not found: ${args.focus}`,
      404,
      { focus: args.focus },
    );
  }

  const direction = args.direction ?? 'both';
  const hops = args.hops ?? 2;
  const includeTruncatedPaths = args.includeTruncatedPaths ?? false;
  const unfilteredEnvelope = buildWalkEnvelope({
    graph,
    focusNodeId: resolvedFocus,
    direction,
    hops,
    laneMap: nodeLaneMap,
  });
  const { envelope: walkedEnvelope, hiddenPathCount } = applyTruncatedPathPolicy({
    envelope: unfilteredEnvelope,
    graph,
    focusNodeId: resolvedFocus,
    includeTruncatedPaths,
  });
  // Keep the requested node visible when truncation removes every reachable path.
  const envelope = walkedEnvelope.branches.length > 0
    ? walkedEnvelope
    : buildEnvelopeFromWalkBranches({
        graph,
        focusNodeId: resolvedFocus,
        branches: [{
          path: [{
            nodeId: resolvedFocus,
            nodeKind: graph.nodes.get(resolvedFocus)!.kind,
          }],
        }],
        laneMap: nodeLaneMap,
      });

  if (envelope.branches.length === 0) {
    const emptyLayoutState = createEmptyLayoutState();
    const laneDescriptors = createLaneDescriptors({ lanes: [], domainNodes: allDomainNodes });
    return redactSnapshotDomainData({
      focusNodeId: resolvedFocus,
      projectName,
      walkAvailability: {},
      truncation: {
        includeTruncatedPaths,
        hiddenPathCount,
      },
      layoutState: emptyLayoutState,
      occurrences: [],
      renderedEdges: [],
      swimlaneRects: computeVisibleSwimlaneRects([]),
      laneDescriptors,
      domainNodes: collectDomainNodes({ envelope, graph: domainGraph, focusNodeId: resolvedFocus }),
      domainEdges: {},
      laneMap: createVisibleLaneMap(laneDescriptors),
    });
  }

  const engine = new LayoutEngine();
  const layoutState = engine.initLayout(envelope);
  const coreOccurrences = Object.values(layoutState.occurrences);
  const coreEdges = Object.values(layoutState.displayEdges);
  const occurrences = normalizeOccurrencesForViewer(coreOccurrences);
  const laneDescriptors = createLaneDescriptorsFromOccurrences(occurrences, allDomainNodes);

  return redactSnapshotDomainData({
    focusNodeId: resolvedFocus,
    projectName,
    walkAvailability: buildWalkAvailability(graph, occurrences),
    truncation: {
      includeTruncatedPaths,
      hiddenPathCount,
    },
    layoutState,
    occurrences,
    renderedEdges: normalizeRenderedEdgesForViewer(coreEdges),
    swimlaneRects: computeVisibleSwimlaneRects(coreOccurrences),
    laneDescriptors,
    domainNodes: collectDomainNodes({ envelope, graph: domainGraph, focusNodeId: resolvedFocus }),
    domainEdges: collectDomainEdges({ envelope, graph: domainGraph }),
    laneMap: createVisibleLaneMap(laneDescriptors),
  });
}

function buildWalkAvailability(
  graph: Graph,
  occurrences: VisualizationSnapshot['occurrences'],
): VisualizationSnapshot['walkAvailability'] {
  return Object.fromEntries(occurrences.map((occurrence) => [
    occurrence.occurrenceId,
    {
      backward: walkGraph(
        graph,
        occurrence.canonicalNodeId,
        'backward',
        EVENT_MODELING_EDGE_TYPES,
        1,
      ).branches.length > 0,
      forward: walkGraph(
        graph,
        occurrence.canonicalNodeId,
        'forward',
        EVENT_MODELING_EDGE_TYPES,
        1,
      ).branches.length > 0,
    },
  ]));
}

function redactSnapshotDomainData(snapshot: VisualizationSnapshot): VisualizationSnapshot {
  return {
    ...snapshot,
    domainNodes: redactDiffValue(snapshot.domainNodes) as Record<string, Node>,
    domainEdges: redactDiffValue(snapshot.domainEdges) as Record<string, Edge>,
  };
}

function collectCanonicalGraphNodes(graph: Graph): Record<string, Node> {
  const result: Record<string, Node> = {};
  for (const node of graph.nodes.values()) {
    result[node.canonicalId] = node;
  }
  return result;
}

function createEmptyLayoutState(): LayoutState {
  return {
    occurrences: {},
    displayEdges: {},
    stageBuckets: {},
    laneRows: {},
    locks: {},
    frontierHandles: {},
    viewport: {
      minStage: 0,
      maxStage: 0,
      zoom: 1,
      centerX: 0,
      centerY: 0,
    },
    swimlaneRects: [],
  };
}
