import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { routeCommand } from '../src/cli/router';
import { createEntityId } from '../src/domain/ids';
import { planIdMigration } from '../src/domain/id-migration';
import type { Edge, Node } from '../src/domain/types';
import { currentModelSnapshot, diffModelSnapshots } from '../src/drafts/projection';
import { Workspace } from '../src/workspace/workspace';
import { writeYamlFile } from '../src/fs-model/storage';

const tmpDirs: string[] = [];
afterEach(() => tmpDirs.splice(0).forEach(dir => fs.rmSync(dir, { recursive: true, force: true })));

function project(): { ws: Workspace; em: (...args: string[]) => ReturnType<typeof routeCommand> } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'em-ids-'));
  tmpDirs.push(dir);
  const ws = new Workspace(dir);
  const em = (...args: string[]) => routeCommand(ws, args);
  em('project', 'init', 'Shop');
  return { ws, em };
}

const node = (id: string, canonicalId: string, kind: Node['kind'] = 'cmd'): Node => (
  { id, projectId: 'proj_shop', kind, canonicalId, displayName: canonicalId, tags: [], domains: [] }
);
const edge = (id: string, fromNodeId: string, toNodeId: string, extra: Partial<Edge> = {}): Edge => (
  { id, projectId: 'proj_shop', type: 'commandCausesEvent', fromNodeId, toNodeId, ...extra }
);

function legacyProject() {
  const { ws, em } = project();
  ws.saveNode(node('node_1', 'shop.cmd.pay'));
  ws.saveNode(node('node_2', 'shop.evt.paid', 'evt'));
  ws.saveNode(node('hand-written', 'shop.evt.failed', 'evt'));
  ws.saveEdge(edge('edge_1', 'node_1', 'shop.evt.paid'));
  ws.saveEdge(edge('edge_2', 'shop.cmd.pay', 'shop.evt.failed'));
  return { ws, em };
}

describe('entity ids', () => {
  test('are unique, lower case and sort in creation order', () => {
    const ids = Array.from({ length: 2000 }, () => createEntityId('edge'));
    expect(new Set(ids).size).toBe(ids.length);
    expect([...ids].sort()).toEqual(ids);
    expect(ids[0]).toMatch(/^edge_[0-9a-z]{20}$/);
  });

  test('two copies of one project never create the same id or touch the manifest', () => {
    const [a, b] = [project(), project()];
    for (const { em } of [a, b]) {
      em('draft', 'start', '-n', 'work');
    }
    const manifest = JSON.stringify(a.ws.getManifest());
    for (const { em } of [a, b]) {
      em('cmd', 'new', 'shop.cmd.pay');
      em('evt', 'new', 'shop.evt.paid');
      em('link', 'cmd->evt', 'shop.cmd.pay', 'shop.evt.paid');
    }
    const ids = [a, b].flatMap(({ ws }) => [...ws.listNodes(), ...ws.listEdges()].map(item => item.id));
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    expect(JSON.stringify(a.ws.getManifest())).toBe(manifest);
  });
});

describe('em project migrate-ids', () => {
  test('previews by default, then rewrites ids and references', () => {
    const { ws, em } = legacyProject();
    const before = JSON.stringify(currentModelSnapshot(ws));

    const preview = em('project', 'migrate-ids');
    expect(preview.data).toMatchObject({ applied: false, changeCount: 4 });
    expect(JSON.stringify(currentModelSnapshot(ws))).toBe(before);

    expect(em('project', 'migrate-ids', '--apply').data).toMatchObject({ applied: true, changeCount: 4 });
    const pay = ws.getNode('shop.cmd.pay')!;
    expect(pay.id).toMatch(/^node_[0-9a-z]{20}$/);
    expect(ws.getNode('shop.evt.failed')!.id).toBe('hand-written');
    expect(ws.listEdges()).toHaveLength(2);
    expect(ws.listEdges().map(item => item.fromNodeId).sort()).toEqual([pay.id, 'shop.cmd.pay'].sort());
    for (const item of ws.listEdges()) expect(ws.getEdge(item.id)).toEqual(item);
    expect(em('project', 'migrate-ids', '--apply').data).toMatchObject({ applied: false, changeCount: 0 });
  });

  test('gives the same result on two branches', () => {
    const [a, b] = [legacyProject(), legacyProject()];
    a.em('project', 'migrate-ids', '--apply');
    b.em('project', 'migrate-ids', '--apply');
    expect(currentModelSnapshot(a.ws)).toEqual(currentModelSnapshot(b.ws));
  });

  test('finishes after an interruption at any write', () => {
    const expected = legacyProject();
    expected.em('project', 'migrate-ids', '--apply');
    for (let writes = 0; writes < 4; writes += 1) {
      const { ws, em } = legacyProject();
      const original = fs.writeFileSync;
      let left = writes;
      const spy = jest.spyOn(require('node:fs'), 'writeFileSync').mockImplementation((...args: unknown[]) => {
        if (left === 0) {
          original(args[0] as string, ''); // what a full disk leaves behind
          throw new Error('disk full');
        }
        left -= 1;
        return (original as (...a: unknown[]) => void)(...args);
      });
      try {
        expect(() => ws.migrateIds(true)).toThrow('disk full');
      } finally {
        spy.mockRestore();
      }
      expect(em('project', 'migrate-ids', '--apply').ok).toBe(true);
      expect(currentModelSnapshot(ws)).toEqual(currentModelSnapshot(expected.ws));
    }
  });

  test('repairs ids duplicated by a merge, and validate reports them', () => {
    const { ws, em } = legacyProject();
    ws.saveNode(node('node_2', 'shop.evt.refunded', 'evt'));
    expect((em('validate').data.errors as Array<{ code: string }>).map(e => e.code)).toContain('EMV-002');
    expect(em('project', 'migrate-ids', '--apply').ok).toBe(true);
    expect((em('validate').data.errors as Array<{ code: string }>).map(e => e.code)).not.toContain('EMV-002');
  });

  test('refuses when a reference could mean several nodes', () => {
    const { ws, em } = legacyProject();
    ws.saveNode(node('node_1', 'shop.cmd.cancel'));
    const before = JSON.stringify(currentModelSnapshot(ws));
    expect(em('project', 'migrate-ids', '--apply').error).toMatchObject({ code: 'AMBIGUOUS_NODE_ID', details: { nodeIds: ['node_1'], files: ['edges/edge_1.yaml'] } });
    expect(JSON.stringify(currentModelSnapshot(ws))).toBe(before);
  });

  test('keeps proposals that share an id and story but differ', () => {
    const { ws, em } = legacyProject();
    const proposal = (root: string) => ({
      id: 'proposal_001', storyId: 's', mode: 'core', candidateRootCommandIds: [root], overrides: [],
      resolvedSubgraph: { coreNodes: [], interfaceNodes: [], boundaryNodes: [] },
    });
    const dir = path.join(ws.getProjectDir()!, 'proposals');
    writeYamlFile(path.join(dir, 'proposal_001.yaml'), proposal('a'));
    writeYamlFile(path.join(dir, 'proposal_001-theirs.yaml'), proposal('b'));
    expect(em('project', 'migrate-ids', '--apply').ok).toBe(true);
    expect(ws.listProposals().map(item => item.candidateRootCommandIds[0]).sort()).toEqual(['a', 'b']);
  });

  test('finishes an interrupted run over duplicated edges', () => {
    const files = (ws: Workspace) => path.join(ws.getProjectDir()!, 'edges');
    const setup = (id: string) => {
      const made = project();
      writeYamlFile(path.join(files(made.ws), `${id}.yaml`), edge(id, 'a', 'b'));
      writeYamlFile(path.join(files(made.ws), `${id}-theirs.yaml`), edge(id, 'a', 'b', { meta: { note: 'x' } }));
      return made;
    };
    for (const id of ['edge_1', 'custom']) {
      const expected = setup(id);
      expected.em('project', 'migrate-ids', '--apply');
      expect(expected.ws.listEdges()).toHaveLength(2);

      for (const [method, calls] of [['renameSync', 2], ['unlinkSync', 2]] as const) {
        for (let done = 0; done < calls; done += 1) {
          const { ws, em } = setup(id);
          const original = fs[method] as (...args: unknown[]) => void;
          let left = done;
          const spy = jest.spyOn(require('node:fs'), method).mockImplementation((...args: unknown[]) => {
            if (left === 0) throw new Error('killed');
            left -= 1;
            return original(...args);
          });
          try {
            expect(() => ws.migrateIds(true)).toThrow('killed');
          } finally {
            spy.mockRestore();
          }
          expect(em('project', 'migrate-ids', '--apply').ok).toBe(true);
          expect(ws.listEdges()).toEqual(expected.ws.listEdges());
          for (const item of ws.listEdges()) expect(ws.getEdge(item.id)).toEqual(item);
        }
      }
    }
  });

  test('merging an unmigrated branch keeps its edge and repairs its references', () => {
    const { ws, em } = legacyProject();
    em('project', 'migrate-ids', '--apply');
    const migrated = ws.listEdges().map(item => item.id);
    ws.saveEdge(edge('edge_1', 'node_1', 'shop.evt.paid', { meta: { note: 'branch' } }));
    ws.saveEdge(edge('edge_3', 'node_1', 'node_99'));

    const result = em('project', 'migrate-ids', '--apply');

    expect(result.ok).toBe(true);
    expect(result.warnings.join()).toContain('node_99');
    expect(ws.listEdges()).toHaveLength(4);
    for (const id of migrated) expect(ws.getEdge(id)!.meta).toBeUndefined();
    const pay = ws.getNode('shop.cmd.pay')!.id;
    expect(ws.listEdges().filter(item => item.fromNodeId === pay)).toHaveLength(3);
  });

  test('does not guess when an old id belonged to nodes on two branches', () => {
    for (const secondIsMigrated of [true, false]) {
      const { ws, em } = project();
      ws.saveNode(node('node_7', 'shop.cmd.refund'));
      em('project', 'migrate-ids', '--apply');
      ws.saveNode(node('node_7', 'shop.cmd.apple'));
      if (secondIsMigrated) em('project', 'migrate-ids', '--apply');
      ws.saveEdge(edge('edge_9', 'node_7', 'shop.evt.x'));
      const before = JSON.stringify(currentModelSnapshot(ws));
      expect(em('project', 'migrate-ids', '--apply').error).toMatchObject({
        code: 'AMBIGUOUS_NODE_ID',
        details: { nodeIds: ['node_7'], files: ['edges/edge_9.yaml'] },
      });
      expect(JSON.stringify(currentModelSnapshot(ws))).toBe(before);
    }
  });

  test('stops on an empty file or a duplicated canonical id', () => {
    const { ws, em } = legacyProject();
    const copy = path.join(ws.getProjectDir()!, 'nodes', 'copy.yaml');
    fs.writeFileSync(copy, '');
    expect(em('project', 'migrate-ids').error?.code).toBe('WORKSPACE_FILE_INVALID');
    fs.writeFileSync(copy, '<<<<<<< HEAD\nid: a\n=======\nid: b\n>>>>>>> x\n');
    expect(em('project', 'migrate-ids').error?.code).toBe('WORKSPACE_FILE_INVALID');
    writeYamlFile(copy, node('node_7', 'shop.cmd.pay'));
    expect(em('project', 'migrate-ids', '--apply').error?.code).toBe('DUPLICATE_CANONICAL_ID');
  });

  test('keeps edges that share an id and ends but differ in meta', () => {
    const edges = [edge('edge_1', 'a', 'b'), edge('edge_1', 'a', 'b', { meta: { note: 'x' } })];
    const plan = planIdMigration({ nodes: [], edges, commandSchemas: [], eventSchemas: [], viewModelSchemas: [], proposals: [] });
    expect(new Set(plan.model.edges.map(item => item.id)).size).toBe(2);
    expect(plan.changes.map(change => change.to)).toEqual(plan.model.edges.map(item => item.id));
  });

  test('moves an edge whose file name does not match its id', () => {
    const { ws, em } = legacyProject();
    writeYamlFile(path.join(ws.getProjectDir()!, 'edges', 'edge_1-theirs.yaml'), edge('edge_1', 'shop.cmd.pay', 'shop.evt.failed'));
    em('project', 'migrate-ids', '--apply');
    expect(ws.listEdges()).toHaveLength(3);
    for (const item of ws.listEdges()) expect(ws.getEdge(item.id)).toEqual(item);
  });

  test('needs the draft closed, and duplicate ids do not stop it from being submitted', () => {
    const { ws, em } = legacyProject();
    ws.saveNode(node('node_2', 'shop.evt.refunded', 'evt'));
    em('draft', 'start', '-n', 'work');
    expect(em('project', 'migrate-ids', '--apply').error?.code).toBe('DRAFT_OPEN');
    const submitted = em('submit', '-m', 'done');
    expect(submitted.ok).toBe(true);
    expect(submitted.warnings.join()).toContain('node_2');
    expect(em('project', 'migrate-ids', '--apply').ok).toBe(true);
  });

  test('a migrated model still pairs with the old one, without touching links', () => {
    const { ws, em } = legacyProject();
    const before = currentModelSnapshot(ws);
    em('project', 'migrate-ids', '--apply');
    const diff = diffModelSnapshots(before, currentModelSnapshot(ws));
    expect(diff.edges).toEqual([]);
    expect(diff.nodes.map(change => change.status)).toEqual(['changed', 'changed']);
  });
});

describe('short flags', () => {
  test.each([['-m'], ['--m']])('em submit %s keeps the message', (flag) => {
    const { ws, em } = legacyProject();
    em('draft', 'start', '-n', 'Add refunds');
    expect(ws.getContext()!.draft!.message).toBe('Add refunds');
    expect(em('submit', flag, 'Refunds done').ok).toBe(true);
    expect(ws.listRevisions()[0]!.message).toBe('Refunds done');
  });
});
