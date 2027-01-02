import type { Draft, Edge, EventField, ModelSnapshot, Node } from '../src/domain/types';
import { buildDraftImpactAnalysis } from '../src/drafts/impact';
import { diffModelSnapshots, mergeBaseAndAfterForCompare } from '../src/drafts/projection';
import { buildDiffOverlayForSnapshot, buildViewerDiffChanges } from '../src/drafts/viewer-diff';
import type { VisualizationSnapshot } from '../src/viewer-contract/types';

const node = (id: string, canonicalId: string, kind: Node['kind']): Node => (
  { id, projectId: 'p', kind, canonicalId, displayName: canonicalId, tags: [], domains: [] }
);
const edge = (id: string, type: Edge['type'], fromNodeId: string, toNodeId: string): Edge => (
  { id, projectId: 'p', type, fromNodeId, toNodeId }
);
const field = (fieldId: string): EventField => ({ fieldId, name: fieldId, type: 'string', required: true });

function model(): ModelSnapshot {
  return {
    nodes: [node('n1', 'a.cmd.pay', 'cmd'), node('n2', 'a.evt.paid', 'evt'), node('n3', 'a.view.order', 'viewModel')],
    edges: [
      edge('e1', 'commandCausesEvent', 'a.cmd.pay', 'a.evt.paid'),
      edge('e2', 'eventRefreshesViewModel', 'a.evt.paid', 'a.view.order'),
    ],
    commandSchemas: [],
    eventSchemas: [{ eventNodeId: 'a.evt.paid', version: 1, payload: { fields: [field('x'), field('y')] } }],
    viewModelSchemas: [{
      viewModelNodeId: 'a.view.order',
      fields: [{ fieldId: 'x', name: 'x', type: 'string', nullable: false, source: { eventNodeId: 'a.evt.paid', eventFieldPath: 'x' } }],
    }],
    proposals: [],
  };
}

const rename = (from: string, to: string, value = model()): ModelSnapshot => (
  JSON.parse(JSON.stringify(value).split(`"${from}"`).join(`"${to}"`)) as ModelSnapshot
);
const draftFor = (base: ModelSnapshot): Draft => (
  { id: 'd', projectId: 'p', baseRevisionId: 'r', baseSnapshot: base, status: 'open', message: '', ops: [], proposals: [] }
);
const fieldChanges = (after: ModelSnapshot) => buildViewerDiffChanges(model(), after)
  .flatMap(change => (change.fieldChanges ?? []).map(item => [item.status, item.path]));

describe('matching entities between two snapshots', () => {
  test('a rename is one change', () => {
    const changes = buildViewerDiffChanges(model(), rename('a.evt.paid', 'a.evt.settled'));
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      entityType: 'node',
      status: 'changed',
      targetNodeId: 'a.evt.settled',
      changedFields: ['canonicalId', 'displayName'],
      before: { canonicalId: 'a.evt.paid' },
      after: { canonicalId: 'a.evt.settled' },
    });
    expect(changes[0]!.title).toContain('renamed from a.evt.paid');
  });

  test('a renamed role does not change the nodes it owns', () => {
    const base = model();
    base.nodes.push(node('n4', 'role.buyer', 'role'), { ...node('n5', 'ui.pay', 'ui.screen'), ownerRole: 'role.buyer' });
    expect(buildViewerDiffChanges(base, rename('role.buyer', 'role.customer', base))).toHaveLength(1);
  });

  test('compare graph draws a renamed node once and keeps removed links attached', () => {
    const after = rename('a.evt.paid', 'a.evt.settled');
    after.edges = after.edges.filter(item => item.id !== 'e2');
    const merged = mergeBaseAndAfterForCompare(model(), after);
    expect(merged.nodes.map(item => item.canonicalId)).toEqual(['a.cmd.pay', 'a.evt.settled', 'a.view.order']);
    expect(merged.edges.find(item => item.id === 'e2')).toMatchObject({ fromNodeId: 'a.evt.settled' });
  });

  test('two nodes can swap names', () => {
    const after = rename('tmp', 'a.cmd.pay', rename('a.cmd.pay', 'a.cmd.charge', rename('a.cmd.charge', 'tmp', withCharge())));
    const diff = diffModelSnapshots(withCharge(), after);
    expect(diff.nodes.map(change => change.status)).toEqual(['changed', 'changed']);
    expect(diff.edges).toEqual([]);
  });

  test('taking over the name of a removed node never merges the two', () => {
    const after = withCharge();
    after.nodes = after.nodes.filter(item => item.id !== 'n9');
    const diff = diffModelSnapshots(withCharge(), rename('a.cmd.pay', 'a.cmd.charge', after));
    expect(diff.nodes.map(change => [change.id, change.status])).toEqual([
      ['a.cmd.charge', 'changed'],
      ['a.cmd.pay', 'removed'],
    ]);
  });

  test('duplicated ids fall back to matching by name', () => {
    const withDuplicate = model();
    withDuplicate.nodes.push(node('n2', 'a.evt.failed', 'evt'));
    expect(diffModelSnapshots(model(), withDuplicate).nodes.map(change => [change.id, change.status]))
      .toEqual([['a.evt.failed', 'added']]);
    expect(diffModelSnapshots(withDuplicate, withDuplicate).nodes).toEqual([]);
  });

  test('deleting and recreating the same link is no change', () => {
    const after = model();
    after.edges[0]!.id = 'e9';
    expect(buildViewerDiffChanges(model(), after)).toEqual([]);
    expect(mergeBaseAndAfterForCompare(model(), after).edges).toHaveLength(2);
  });

  test('link changes are titled by what they connect', () => {
    const after = model();
    after.edges.pop();
    expect(buildViewerDiffChanges(model(), after).map(change => change.title)).toEqual(['a.evt.paid → a.view.order link removed']);
  });

  test('a removed link is attributed to the node that had it, whatever its name is now', () => {
    const settled = rename('a.cmd.pay', 'a.cmd.settle');
    settled.edges = settled.edges.filter(item => item.id !== 'e1');
    const removed = buildViewerDiffChanges(model(), settled).find(change => change.entityType === 'edge');
    expect(removed).toMatchObject({ targetNodeId: 'a.cmd.settle', title: 'a.cmd.settle → a.evt.paid link removed' });

    const base = withCharge();
    base.nodes[0]!.displayName = 'Payer';
    base.nodes[3]!.displayName = 'Charger';
    const swapped: ModelSnapshot = JSON.parse(JSON.stringify(base));
    swapped.nodes[0]!.canonicalId = 'a.cmd.charge';
    swapped.nodes[3]!.canonicalId = 'a.cmd.pay';
    swapped.edges.shift();
    expect(buildViewerDiffChanges(base, swapped).find(change => change.entityType === 'edge')!.title)
      .toBe('Payer → a.evt.paid link removed');
  });

  test('the base graph does not mark a node because a new node took its old name', () => {
    const after = withCharge();
    after.nodes[0]!.canonicalId = 'a.cmd.charge';
    after.nodes[3]!.canonicalId = 'a.cmd.other';
    after.nodes.push(node('n10', 'a.cmd.pay', 'cmd'));
    const snapshot = {
      draft: { graph: 'base' }, domainNodes: { 'a.cmd.pay': {}, 'a.cmd.charge': {} }, domainEdges: {}, occurrences: [], renderedEdges: [],
    } as unknown as VisualizationSnapshot;
    const overlay = buildDiffOverlayForSnapshot({ baseSnapshot: withCharge(), afterSnapshot: after, snapshot });
    expect(overlay.nodesByCanonicalId['a.cmd.pay']).toEqual({ status: 'changed', changeIds: ['node:a.cmd.charge'] });
    expect(overlay.hiddenChanges.map(change => change.id)).toContain('node:a.cmd.pay');
  });

  test('incomplete hand-written entities do not break the diff or impact', () => {
    const base = model();
    base.viewModelSchemas = [{ viewModelNodeId: 'a.view.order' }] as never;
    base.proposals = [{ id: 'p1', storyId: 's' }] as never;
    expect(buildViewerDiffChanges(base, rename('a.evt.paid', 'a.evt.settled', base))).toHaveLength(1);
    expect(() => buildDraftImpactAnalysis(draftFor(base))).not.toThrow();
  });

  test('a second parallel link is still an addition', () => {
    const after = model();
    after.edges.push({ ...after.edges[0]!, id: 'e9' });
    expect(diffModelSnapshots(model(), after).edges.map(change => [change.id, change.status])).toEqual([['e9', 'added']]);
  });

  test('the base graph marks a renamed node under its old name', () => {
    const snapshot = {
      draft: { graph: 'base' }, domainNodes: { 'a.evt.paid': {} }, domainEdges: {}, occurrences: [], renderedEdges: [],
    } as unknown as VisualizationSnapshot;
    const overlay = buildDiffOverlayForSnapshot({ baseSnapshot: model(), afterSnapshot: rename('a.evt.paid', 'a.evt.settled'), snapshot });
    expect(Object.keys(overlay.nodesByCanonicalId)).toEqual(['a.evt.paid']);
    expect(overlay.visibleChanges).toHaveLength(1);
  });

  test('impact follows a renamed node in both graphs', () => {
    const base = model();
    const renamed = { ...base.nodes[1]!, canonicalId: 'a.evt.settled' };
    const timestamp = '2027-01-01T00:00:00.000Z';
    const draft = draftFor(base);
    draft.ops = [
      { version: 2, op: 'remove', entityType: 'node', entityId: 'a.evt.paid', timestamp, after: null },
      { version: 2, op: 'add', entityType: 'node', entityId: 'a.evt.settled', timestamp, after: renamed },
      ...rename('a.evt.paid', 'a.evt.settled').edges.map(item => (
        { version: 2 as const, op: 'edit', entityType: 'edge' as const, entityId: item.id, timestamp, after: item }
      )),
    ];
    const impact = buildDraftImpactAnalysis(draft);
    const affected = Object.values(impact.affectedNodes).flat().map(item => (item as { canonicalId: string }).canonicalId);
    expect(affected.sort()).toEqual(['a.cmd.pay', 'a.evt.settled', 'a.view.order']);
  });
});

describe('matching schema fields', () => {
  test('inserting in front adds one field', () => {
    const after = model();
    after.eventSchemas[0]!.payload.fields.unshift(field('new'));
    expect(fieldChanges(after)).toEqual([['added', 'payload.fields[0]']]);
  });

  test('removing the first field removes one field', () => {
    const after = model();
    after.eventSchemas[0]!.payload.fields.shift();
    expect(fieldChanges(after)).toEqual([['removed', 'payload.fields[0]']]);
  });

  test('reordering is reported as order, not as edits', () => {
    const after = model();
    after.eventSchemas[0]!.payload.fields.reverse();
    expect(fieldChanges(after)).toEqual([['changed', 'payload.fields order']]);
  });

  test('renaming a field keeps its identity', () => {
    const after = model();
    after.eventSchemas[0]!.payload.fields[1]!.name = 'amount';
    expect(fieldChanges(after)).toEqual([['changed', 'payload.fields[1].name']]);
  });
});

function withCharge(): ModelSnapshot {
  const value = model();
  value.nodes.push(node('n9', 'a.cmd.charge', 'cmd'));
  return value;
}
