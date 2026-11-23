import { Workspace } from '../../packages/cli/src/workspace/workspace';
import { routeCommand } from '../../packages/cli/src/cli/router';
import * as fs from 'node:fs';
import * as path from 'node:path';
import demoSteps from './demo-steps.json';

let failures = 0;
function assert(condition: boolean, msg: string) {
  if (!condition) {
    console.error(`❌ FAIL: ${msg}`);
    failures++;
  } else {
    console.log(`  ✅ ${msg}`);
  }
}

function run(ws: Workspace, args: string[]): any {
  const result = routeCommand(ws, args);
  if (!result.ok) {
    console.error(`  ⚠️  Command "em ${args.join(' ')}" failed: ${result.error?.code} — ${result.error?.message}`);
    failures++;
    return null;
  }
  return result;
}

function runSteps(ws: Workspace, label: string, steps: string[][]): void {
  console.log(`\n=== ${label} ===`);
  for (const args of steps) {
    const result = run(ws, args);
    assert(result !== null, `em ${args.join(' ')} succeeds`);
  }
}

const tmpDir = fs.mkdtempSync('/tmp/em-hotel-test-');
console.log(`\n📁 Working dir: ${tmpDir}\n`);

const ws = new Workspace(tmpDir);

runSteps(ws, 'Phase 1: Build Base Revision', demoSteps.base);
assert(ws.getManifest()?.id === 'proj_hotel-booking', 'base revision has the expected project');
assert(ws.getManifest()?.headRevisionId === 'rev_001', 'base flow is submitted as rev_001');

runSteps(ws, 'Phase 2: Build Open Demo Draft', demoSteps.draft);
assert(ws.getContext()?.draft?.id === 'draft_002', 'demo draft is draft_002');
assert(ws.getContext()?.draft?.status === 'open', 'demo draft remains open');

{
  const r = run(ws, ['view', 'schema', 'show', 'hotel.view.booking-summary']);
  assert(r !== null, 'view schema show succeeds');
  assert(r?.data?.fields?.length === 3, `BookingSummary has 3 fields (got ${r?.data?.fields?.length})`);
}

{
  const r = run(ws, ['view', 'schema', 'show', 'hotel.view.room-availability']);
  assert(r?.data?.fields?.length === 1, `RoomAvailability has 1 field (got ${r?.data?.fields?.length})`);
}

{
  const r = run(ws, ['story', 'tree']);
  assert(r !== null, 'story tree succeeds');
  assert(r?.data?.tree?.length >= 1, 'story tree has at least 1 root');
}

{
  const r = run(ws, ['ui', 'tree']);
  assert(r !== null, 'ui tree succeeds');
  assert(
    JSON.stringify(r?.data?.tree).includes('ui.form.booking-confirmation'),
    'UI tree includes the booking confirmation form',
  );
}

// ========== PHASE 8: Show, Neighbors, Walk, Trace, Graph ==========
console.log('\n=== Phase 8: Graph Commands ===');

{
  const r = run(ws, ['show', 'hotel.cmd.book-room']);
  assert(r !== null, 'show BookRoom succeeds');
  assert(r?.data?.node?.canonicalId === 'hotel.cmd.book-room', 'show returns correct node');
  assert(r?.data?.relations?.outgoing?.length >= 1, 'BookRoom has at least 1 outgoing edge');
  console.log('  📊 show outgoing edges:', r?.data?.relations?.outgoing);
}

{
  const r = run(ws, ['neighbors', '--node', 'hotel.cmd.book-room', '--direction', 'out']);
  assert(r !== null, 'neighbors out succeeds');
  assert(r?.data?.neighbors?.length >= 1, 'BookRoom has at least 1 neighbor');
  console.log('  📊 neighbors:', r?.data?.neighbors?.map((n: any) => n.nodeId));
}

{
  const r = run(ws, ['neighbors', '--node', 'hotel.evt.room-booked', '--direction', 'in']);
  assert(r !== null, 'neighbors in for RoomBooked succeeds');
  const neighbors = r?.data?.neighbors?.map((n: any) => n.nodeId);
  assert(neighbors?.includes('hotel.cmd.book-room'), 'RoomBooked incoming includes BookRoom');
}

{
  const r = run(ws, ['neighbors', '--node', 'hotel.evt.room-booked', '--direction', 'both']);
  assert(r !== null, 'neighbors both succeeds');
  console.log('  📊 RoomBooked neighbors (both):', r?.data?.neighbors?.map((n: any) => `${n.direction}:${n.nodeId}`));
}

{
  const r = run(ws, ['walk', '--from', 'hotel.cmd.book-room', '--direction', 'forward']);
  assert(r !== null, 'walk forward succeeds');
  assert(r?.data?.subgraph?.branches?.length >= 1 || r?.data?.subgraph?.forwardBranches?.length >= 1, 'walk returns branches');
  console.log('  📊 walk forward branches:', JSON.stringify(r?.data?.subgraph).slice(0, 500));
}

{
  const r = run(ws, ['walk', '--from', 'hotel.view.booking-summary', '--direction', 'backward']);
  assert(r !== null, 'walk backward succeeds');
  console.log('  📊 walk backward branches:', JSON.stringify(r?.data?.subgraph).slice(0, 500));
}

{
  const r = run(ws, ['walk', '--from', 'hotel.cmd.book-room', '--direction', 'both']);
  assert(r !== null, 'walk both succeeds');
}

{
  const r = run(ws, ['trace', '--from', 'hotel.cmd.book-room', '--to', 'hotel.view.booking-summary']);
  assert(r !== null, 'trace succeeds');
  assert(r?.data?.paths?.length >= 1, 'trace finds at least 1 path');
  console.log('  📊 trace paths:', JSON.stringify(r?.data?.paths));
}

{
  const r = run(ws, ['trace', '--from', 'hotel.cmd.cancel-booking', '--to', 'hotel.view.room-availability']);
  assert(r !== null, 'trace CancelBooking -> RoomAvailability succeeds');
  assert(r?.data?.paths?.length >= 1, 'trace finds path CancelBooking -> RoomAvailability');
}

{
  const r = run(ws, ['graph']);
  assert(r !== null, 'graph succeeds');
  assert(r?.data?.graph?.includes('graph TD'), 'graph output contains mermaid header');
  console.log('  📊 graph:\n' + r?.data?.graph);
}

{
  const r = run(ws, ['graph', '--focus', 'hotel.cmd.book-room', '--depth', '2']);
  assert(r !== null, 'graph with focus succeeds');
  console.log('  📊 focused graph:\n' + r?.data?.graph);
}

{
  const r = run(ws, [
    'layout',
    '--focus', 'hotel.view.booking-summary',
    '--direction', 'forward',
    '--hops', '1',
    '--include-truncated-paths',
    '--format', 'json',
  ]);
  assert(r !== null, 'layout from BookingSummary succeeds');
  assert(
    r?.data?.occurrences?.some((occurrence: any) => occurrence.canonicalNodeId === 'ui.form.booking-form'),
    'layout includes the UI form that consumes BookingSummary',
  );
}

{
  const r = run(ws, [
    'layout',
    '--focus', 'ui.form.booking-form',
    '--direction', 'backward',
    '--hops', '2',
    '--format', 'json',
  ]);
  assert(r !== null, 'layout from the UI form succeeds');
  assert(
    r?.data?.occurrences?.some((occurrence: any) => occurrence.canonicalNodeId === 'ui.form.booking-form'),
    'a truncated UI-form focus still renders the focus node',
  );
}

// ========== PHASE 9: Draft Status & Validate ==========
console.log('\n=== Phase 9: Draft Status & Validate ===');

{
  const r = run(ws, ['draft', 'status']);
  assert(r !== null, 'draft status succeeds');
  console.log('  📊 draft summary:', JSON.stringify(r?.data?.summary));
}

{
  const r = run(ws, ['draft', 'diff']);
  assert(r !== null, 'draft diff succeeds');
  console.log('  📊 diff nodes added:', r?.data?.diff?.nodesAdded);
  console.log('  📊 diff edges added:', r?.data?.diff?.edgesAdded);
}

{
  const r = run(ws, ['validate']);
  assert(r !== null, 'validate succeeds');
  console.log('  📊 valid:', r?.data?.valid);
  if (r?.data?.errors?.length > 0) {
    console.log('  ⚠️  validation errors:', JSON.stringify(r?.data?.errors, null, 2));
  }
}

// ========== PHASE 10: Submit & Versions ==========
console.log('\n=== Phase 10: Submit & Versions ===');

{
  const r = run(ws, ['submit', '--m', 'Add-booking-confirmation-v1']);
  assert(r !== null, 'submit succeeds');
  assert(r?.data?.newRevision?.id, 'submit creates a revision');
  console.log('  📊 revision:', r?.data?.newRevision);
}

{
  const r = run(ws, ['versions']);
  assert(r !== null, 'versions succeeds');
  assert(r?.data?.revisions?.length >= 1, 'has at least 1 revision');
  console.log('  📊 revisions:', r?.data?.revisions?.map((rev: any) => rev.id));
}

// ========== PHASE 11: Check generated files ==========
console.log('\n=== Phase 11: Check Generated Files ===');

const projectDir = path.join(tmpDir, 'projects', 'hotel-booking');
assert(fs.existsSync(projectDir), 'project dir exists');
assert(fs.existsSync(path.join(projectDir, 'mp.yaml')), 'mp.yaml (manifest) exists');
assert(fs.existsSync(path.join(projectDir, 'nodes')), 'nodes dir exists');
assert(fs.existsSync(path.join(projectDir, 'edges')), 'edges dir exists');
assert(fs.existsSync(path.join(projectDir, 'view-model-schemas')), 'view-model-schemas dir exists');
assert(fs.existsSync(path.join(projectDir, 'revisions')), 'revisions dir exists');

const nodeFiles = fs.readdirSync(path.join(projectDir, 'nodes'));
console.log(`  📁 node files (${nodeFiles.length}):`, nodeFiles);
assert(nodeFiles.length >= 10, `expected >=10 node files, got ${nodeFiles.length}`);
assert(nodeFiles.includes('ui.page.booking-page.yaml'), 'UI page node file exists');
assert(nodeFiles.includes('ui.form.booking-form.yaml'), 'UI form node file exists');
assert(nodeFiles.includes('ui.form.booking-confirmation.yaml'), 'Booking confirmation node file exists');

const edgeFiles = fs.readdirSync(path.join(projectDir, 'edges'));
console.log(`  📁 edge files (${edgeFiles.length}):`, edgeFiles);
assert(edgeFiles.length >= 8, `expected >=8 edge files, got ${edgeFiles.length}`);

const bookRoomYaml = fs.readFileSync(path.join(projectDir, 'nodes', 'hotel.cmd.book-room.yaml'), 'utf-8');
assert(bookRoomYaml.includes('kind: cmd'), 'BookRoom YAML has kind: cmd');
assert(bookRoomYaml.includes('canonicalId: hotel.cmd.book-room'), 'BookRoom YAML has correct canonicalId');
console.log('  📄 hotel.cmd.book-room.yaml:\n' + bookRoomYaml.split('\n').map(l => '    ' + l).join('\n'));

const vmSchemaDir = path.join(projectDir, 'view-model-schemas');
const schemaFiles = fs.readdirSync(vmSchemaDir);
console.log(`  📁 view-model-schema files (${schemaFiles.length}):`, schemaFiles);

const bookingSchema = fs.readFileSync(path.join(vmSchemaDir, 'hotel.view.booking-summary.schema.yaml'), 'utf-8');
assert(bookingSchema.includes('booking_id'), 'schema has booking_id field');
assert(bookingSchema.includes('guest_name'), 'schema has guest_name field');
assert(bookingSchema.includes('room_number'), 'schema has room_number field');
console.log('  📄 BookingSummary schema:\n' + bookingSchema.split('\n').map(l => '    ' + l).join('\n'));

const revFiles = fs.readdirSync(path.join(projectDir, 'revisions'));
console.log(`  📁 revision files (${revFiles.length}):`, revFiles);
assert(revFiles.length >= 1, 'has at least 1 revision file');

const contextYaml = fs.readFileSync(path.join(tmpDir, '.mp-cache', 'context.yaml'), 'utf-8');
assert(contextYaml.includes('proj_hotel-booking'), 'context has project reference');
console.log('  📄 context.yaml:\n' + contextYaml.split('\n').map(l => '    ' + l).join('\n'));

// ========== PHASE 12: Review ==========
console.log('\n=== Phase 12: Review ===');

{
  const r = run(ws, ['review', 'impact', 'evt', 'hotel.evt.room-booked']);
  assert(r !== null, 'review impact evt succeeds');
  console.log('  📊 RoomBooked impact:', JSON.stringify(r?.data, null, 2));
  assert(r?.data?.affectedViewModels?.length >= 1, 'RoomBooked affects at least 1 viewModel');
  assert(
    r?.data?.affectedViewModels?.includes('hotel.view.booking-summary') ||
    r?.data?.affectedViewModels?.includes('hotel.view.room-availability'),
    'RoomBooked affects BookingSummary or RoomAvailability'
  );
}

{
  const r = run(ws, ['review', 'impact', 'field', 'hotel.view.booking-summary', 'booking_id']);
  assert(r !== null, 'review impact field succeeds');
  console.log('  📊 booking_id field impact:', JSON.stringify(r?.data, null, 2));
}

// ========== CLEANUP ==========
console.log('\n=== Summary ===');
if (failures === 0) {
  console.log('🎉 All checks passed! Hotel booking event model is complete and correct.');
} else {
  console.error(`\n❌ ${failures} failure(s) found.`);
  process.exit(1);
}

if (process.env.EM_KEEP_SMOKE_WORKSPACE === '1') {
  console.log(`\nWorkspace kept at: ${tmpDir}`);
} else {
  fs.rmSync(tmpDir, { recursive: true });
}
