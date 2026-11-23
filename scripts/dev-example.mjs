import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDir, '..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const demoStepsPath = path.join(repoRoot, 'examples', 'hotel-booking', 'demo-steps.json');
const apiPort = parsePort(process.env.EM_API_PORT ?? '5198', 'EM_API_PORT');
const viewerPort = parsePort(process.env.EM_VIEWER_PORT ?? '5173', 'EM_VIEWER_PORT');
const keepWorkspace = process.env.EM_EXAMPLE_KEEP_WORKSPACE === '1';
const skipBuild = process.env.EM_EXAMPLE_SKIP_BUILD === '1';

if (apiPort === viewerPort) {
  fail('EM_API_PORT and EM_VIEWER_PORT must be different.');
}

const children = [];
let shuttingDown = false;
let workspaceRoot;

async function main() {
  await Promise.all([
    assertPortAvailable(apiPort, 'API'),
    assertPortAvailable(viewerPort, 'viewer'),
  ]);

  if (!skipBuild) {
    console.log('Building CLI and viewer...');
    await runCommand(npmCommand, ['run', 'build'], repoRoot);
  }

  const cliEntry = path.join(repoRoot, 'packages', 'cli', 'dist', 'cli', 'index.js');
  const routerModule = path.join(repoRoot, 'packages', 'cli', 'dist', 'cli', 'router.js');
  const workspaceModule = path.join(repoRoot, 'packages', 'cli', 'dist', 'workspace', 'workspace.js');
  for (const file of [cliEntry, routerModule, workspaceModule]) {
    if (!fs.existsSync(file)) {
      throw new Error(`Build output is missing: ${file}. Run npm run build first.`);
    }
  }

  workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'em-hotel-example-'));
  const draftId = seedWorkspace(workspaceRoot, { routerModule, workspaceModule });
  console.log(`Prepared workspace: ${workspaceRoot}`);
  console.log(`Open draft: ${draftId}`);

  const api = startChild(
    process.execPath,
    [cliEntry, 'serve', '--port', String(apiPort)],
    workspaceRoot,
    'API',
  );
  const viewer = startChild(
    npmCommand,
    [
      'run',
      'dev',
      '--workspace',
      'apps/viewer',
      '--',
      '--host',
      '127.0.0.1',
      '--port',
      String(viewerPort),
      '--strictPort',
    ],
    repoRoot,
    'viewer',
  );

  await waitForHttp(`http://127.0.0.1:${apiPort}/api/drafts`, 'API', api);
  await waitForHttp(`http://127.0.0.1:${viewerPort}/`, 'viewer', viewer);

  const draftsResponse = await fetch(`http://127.0.0.1:${apiPort}/api/drafts`);
  const draftsBody = await draftsResponse.json();
  if (draftsBody.activeDraftId !== draftId) {
    throw new Error(`API active draft is ${draftsBody.activeDraftId ?? 'none'}, expected ${draftId}.`);
  }

  const viewerUrl = `http://127.0.0.1:${viewerPort}/?focus=ui.form.booking-confirmation&direction=both&hops=4&draft=${draftId}&graph=compare&diff=overlay`;
  console.log('');
  console.log('Hotel booking example is ready.');
  console.log(`  Viewer: ${viewerUrl}`);
  console.log(`  API:    http://127.0.0.1:${apiPort}`);
  console.log(`  Draft:  ${draftId} (open, compare/overlay)`);
  console.log('Press Ctrl+C to stop both services.');
}

function seedWorkspace(root, modules) {
  const { Workspace } = require(modules.workspaceModule);
  const { routeCommand } = require(modules.routerModule);
  const steps = JSON.parse(fs.readFileSync(demoStepsPath, 'utf8'));
  validateSteps(steps);

  const ws = new Workspace(root);
  runSteps(ws, routeCommand, 'base', steps.base);
  runSteps(ws, routeCommand, 'draft', steps.draft);

  const draft = ws.getDraft('draft_002');
  if (!draft || draft.status !== 'open') {
    throw new Error('Expected draft_002 to be open after seeding the example.');
  }
  if (!ws.getNode('ui.form.booking-confirmation')) {
    throw new Error('Expected ui.form.booking-confirmation in the demo draft.');
  }
  if (draft.ops.length === 0) {
    throw new Error('Expected draft_002 to contain changes.');
  }
  return draft.id;
}

function runSteps(ws, routeCommand, label, steps) {
  console.log(`Seeding ${label} example data...`);
  for (const args of steps) {
    const result = routeCommand(ws, args);
    if (!result.ok) {
      throw new Error(
        `Example step failed: em ${args.join(' ')} (${result.error?.code ?? 'UNKNOWN'}: ${result.error?.message ?? 'Unknown error'})`,
      );
    }
  }
}

function validateSteps(steps) {
  if (!steps || !Array.isArray(steps.base) || !Array.isArray(steps.draft)) {
    throw new Error(`${demoStepsPath} must define base and draft command arrays.`);
  }
  for (const args of [...steps.base, ...steps.draft]) {
    if (!Array.isArray(args) || args.length === 0 || args.some(arg => typeof arg !== 'string')) {
      throw new Error(`${demoStepsPath} contains an invalid command.`);
    }
  }
}

function parsePort(value, name) {
  if (!/^\d+$/.test(value)) {
    fail(`${name} must be an integer port.`);
  }
  const port = Number(value);
  if (port < 1 || port > 65535) {
    fail(`${name} must be between 1 and 65535.`);
  }
  return port;
}

function assertPortAvailable(port, label) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', error => {
      const envName = label === 'API' ? 'EM_API_PORT' : 'EM_VIEWER_PORT';
      reject(new Error(`${label} port ${port} is already in use. Set ${envName} to another port.`, { cause: error }));
    });
    server.listen({ host: '127.0.0.1', port }, () => {
      server.close(resolve);
    });
  });
}

function runCommand(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: process.env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', code => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} ${args.join(' ')} exited with code ${code ?? 'unknown'}.`));
      }
    });
  });
}

function startChild(command, args, cwd, label) {
  const child = spawn(command, args, {
    cwd,
    env: {
      ...process.env,
      EM_API_PORT: String(apiPort),
    },
    stdio: 'inherit',
    detached: process.platform !== 'win32',
  });
  children.push(child);
  child.once('error', error => {
    void shutdown(1, `${label} failed to start: ${error.message}`);
  });
  child.once('exit', (code, signal) => {
    if (!shuttingDown) {
      void shutdown(code ?? 1, `${label} exited unexpectedly (${signal ?? `code ${code}`}).`);
    }
  });
  return child;
}

async function waitForHttp(url, label, child) {
  const deadline = Date.now() + 20_000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`${label} exited before becoming ready.`);
    }
    try {
      const response = await fetch(url);
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(250);
  }
  throw new Error(`${label} did not become ready at ${url}: ${lastError instanceof Error ? lastError.message : 'timeout'}`);
}

async function stopChildren() {
  const running = children.filter(child => child.exitCode === null && !child.killed);
  await Promise.all(running.map(child => new Promise(resolve => {
    const timeout = setTimeout(() => {
      signalChild(child, 'SIGKILL');
      resolve();
    }, 2_000);
    timeout.unref();
    child.once('exit', () => {
      clearTimeout(timeout);
      resolve();
    });
    signalChild(child, 'SIGTERM');
  })));
}

function signalChild(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === 'win32') {
      child.kill(signal);
    } else {
      process.kill(-child.pid, signal);
    }
  } catch {
    child.kill(signal);
  }
}

async function shutdown(code, message) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (message) console.error(`\n${message}`);
  await stopChildren();
  if (workspaceRoot && !keepWorkspace) {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  } else if (workspaceRoot) {
    console.log(`Workspace kept at: ${workspaceRoot}`);
  }
  process.exit(code);
}

function fail(message) {
  console.error(`Error: ${message}`);
  process.exit(1);
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

process.once('SIGINT', () => {
  void shutdown(130);
});
process.once('SIGTERM', () => {
  void shutdown(143);
});

void main().catch(error => {
  void shutdown(1, error instanceof Error ? error.message : String(error));
});
