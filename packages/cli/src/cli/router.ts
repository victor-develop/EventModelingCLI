import { Workspace } from '../workspace/workspace';
import { CLIResult } from '../domain/types';
import { UnsafeProjectPathError } from '../fs-model/path-conventions';
import { WorkspaceLayoutError } from '../workspace/layout';
import type { EventEvolutionAcknowledgement } from '../schema/event-evolution-policy';
import * as cmd from './commands';

export interface ParsedArgs {
  group: string;
  subgroup?: string;
  action?: string;
  positional: string[];
  flags: Record<string, string | boolean>;
}

export interface RouteCommandOptions {
  mutationAcknowledgement?: EventEvolutionAcknowledgement;
}

/** Documented short flags. Anything else starting with one dash stays positional. */
const SHORT_FLAGS: Record<string, string> = { '-m': 'm', '-n': 'n' };

export function parseArgs(args: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let i = 0;
  while (i < args.length) {
    const arg = args[i]!;
    const shortFlag = Object.hasOwn(SHORT_FLAGS, arg) ? SHORT_FLAGS[arg] : undefined;
    if (shortFlag || arg.startsWith('--')) {
      const key = shortFlag ?? arg.slice(2);
      const next = args[i + 1];
      if (next && !next.startsWith('--')) {
        flags[key] = next;
        i += 2;
      } else {
        flags[key] = true;
        i += 1;
      }
    } else {
      positional.push(arg);
      i += 1;
    }
  }

  const group = positional[0] ?? '';
  const subgroup = positional[1];
  const action = positional[2];
  return { group, subgroup, action, positional, flags };
}

function fs(flags: Record<string, string | boolean>, key: string): string {
  const v = flags[key];
  return typeof v === 'string' ? v : '';
}

function fb(flags: Record<string, string | boolean>, key: string): boolean {
  const v = flags[key];
  return v === true || v === 'true' || v === '1';
}

interface DataNodeRoute {
  kind: 'command' | 'event';
  create: (ws: Workspace, id: string, displayName?: string) => CLIResult;
  fieldAdd: (ws: Workspace, id: string, fieldId: string, name: string, type: string, flags: Record<string, unknown>) => CLIResult;
  fieldEdit: (
    ws: Workspace,
    id: string,
    fieldId: string,
    updates: Record<string, unknown>,
    acknowledgement?: EventEvolutionAcknowledgement,
  ) => CLIResult;
  fieldRm: (
    ws: Workspace,
    id: string,
    fieldId: string,
    flags?: Record<string, unknown>,
    acknowledgement?: EventEvolutionAcknowledgement,
  ) => CLIResult;
  schemaInit: (ws: Workspace, id: string) => CLIResult;
  schemaShow: (ws: Workspace, id: string) => CLIResult;
}

const DATA_NODE_ROUTES: Record<'cmd' | 'evt', DataNodeRoute> = {
  cmd: {
    kind: 'command',
    create: cmd.cmdNew,
    fieldAdd: cmd.cmdFieldAdd,
    fieldEdit: cmd.cmdFieldEdit,
    fieldRm: cmd.cmdFieldRm,
    schemaInit: cmd.cmdSchemaInit,
    schemaShow: cmd.cmdSchemaShow,
  },
  evt: {
    kind: 'event',
    create: cmd.evtNew,
    fieldAdd: cmd.evtFieldAdd,
    fieldEdit: cmd.evtFieldEdit,
    fieldRm: cmd.evtFieldRm,
    schemaInit: cmd.evtSchemaInit,
    schemaShow: cmd.evtSchemaShow,
  },
};

function routeDataNodeCommand(
  ws: Workspace,
  route: DataNodeRoute,
  subgroup: string | undefined,
  action: string | undefined,
  positional: string[],
  flags: Record<string, string | boolean>,
  options: RouteCommandOptions,
): CLIResult | null {
  if (subgroup === 'new') return route.create(ws, positional[2] ?? '', fs(flags, 'name') || undefined);
  if (subgroup === 'field') {
    if (action === 'add') return route.fieldAdd(ws, positional[3] ?? '', fs(flags, 'field-id'), fs(flags, 'name'), fs(flags, 'type'), { ...flags });
    const acknowledgement = route.kind === 'event'
      ? acknowledgementForEventMutation(flags, options)
      : undefined;
    if (action === 'edit') return route.fieldEdit(ws, positional[3] ?? '', positional[4] ?? '', { ...flags }, acknowledgement);
    if (action === 'rm') return route.fieldRm(ws, positional[3] ?? '', positional[4] ?? '', { ...flags }, acknowledgement);
  }
  if (subgroup === 'schema') {
    if (action === 'init') return route.schemaInit(ws, positional[3] ?? '');
    if (action === 'show') return route.schemaShow(ws, positional[3] ?? '');
  }
  return null;
}

function acknowledgementForEventMutation(
  flags: Record<string, string | boolean>,
  options: RouteCommandOptions,
): EventEvolutionAcknowledgement | undefined {
  if (flags['suppress-warning'] === true) return { source: 'suppress-warning' };
  return options.mutationAcknowledgement;
}

export function routeCommand(ws: Workspace, rawArgs: string[], options: RouteCommandOptions = {}): CLIResult {
  try {
    return routeCommandInner(ws, rawArgs, options);
  } catch (error) {
    if (error instanceof WorkspaceLayoutError) {
      return {
        ok: false,
        command: `em ${rawArgs.join(' ')}`,
        data: {},
        warnings: [],
        error: {
          code: error.code,
          message: error.message,
          details: error.targetPath ? { path: error.targetPath } : undefined,
        },
      };
    }
    if (error instanceof UnsafeProjectPathError) {
      return {
        ok: false,
        command: `em ${rawArgs.join(' ')}`,
        data: {},
        warnings: [],
        error: { code: 'UNSAFE_PROJECT_PATH', message: error.message },
      };
    }
    throw error;
  }
}

function routeCommandInner(ws: Workspace, rawArgs: string[], options: RouteCommandOptions): CLIResult {
  const args = parseArgs(rawArgs);
  const { group, subgroup, action, positional, flags } = args;

  switch (group) {
    case 'project': {
      if (subgroup === 'init') return cmd.projectInit(ws, positional.slice(2).join(' '), fs(flags, 'path') || undefined);
      if (subgroup === 'open') return cmd.projectOpen(ws, positional[2] ?? '', fs(flags, 'path') || undefined);
      if (subgroup === 'migrate-ids') return cmd.projectMigrateIds(ws, fb(flags, 'apply'));
      if (subgroup === 'migrate') return cmd.projectMigrate(ws, fs(flags, 'path'));
      break;
    }
    case 'ctx': return cmd.ctx(ws);
    case 'draft': {
      if (subgroup === 'start') return cmd.draftStart(ws, fs(flags, 'n'));
      if (subgroup === 'status') return cmd.draftStatus(ws);
      if (subgroup === 'diff') return cmd.draftDiff(ws, fs(flags, 'format') || 'json');
      break;
    }
    case 'submit': return cmd.submit(ws, fs(flags, 'm'));
    case 'versions': return cmd.versions(ws);
    case 'checkout': return cmd.checkout(ws, positional[1] ?? '');
    case 'cmd':
    case 'evt': {
      const result = routeDataNodeCommand(ws, DATA_NODE_ROUTES[group], subgroup, action, positional, flags, options);
      if (result) return result;
      break;
    }
    case 'view': {
      if (subgroup === 'new') return cmd.viewNew(ws, positional[2] ?? '', fs(flags, 'name') || undefined);
      if (subgroup === 'field') {
        if (action === 'add') return cmd.viewFieldAdd(ws, positional[3] ?? '', fs(flags, 'field-id'), fs(flags, 'name'), fs(flags, 'type'), fs(flags, 'from-event'), fs(flags, 'path'), !!flags['nullable']);
        if (action === 'edit') return cmd.viewFieldEdit(ws, positional[3] ?? '', positional[4] ?? '', { ...flags });
        if (action === 'rm') return cmd.viewFieldRm(ws, positional[3] ?? '', positional[4] ?? '');
      }
      if (subgroup === 'schema' && action === 'show') return cmd.viewSchemaShow(ws, positional[3] ?? '');
      break;
    }
    case 'proc': {
      if (subgroup === 'new') return cmd.procNew(ws, positional[2] ?? '', fs(flags, 'owner-role') || undefined);
      if (subgroup === 'bind-view') return cmd.procBindView(ws, fs(flags, 'proc'), fs(flags, 'view'), fs(flags, 'fields') ? fs(flags, 'fields').split(',') : undefined);
      break;
    }
    case 'trigger': {
      if (subgroup === 'new') return cmd.triggerNew(ws, positional[2] ?? '');
      if (subgroup === 'issues-cmd') return cmd.triggerIssuesCmd(ws, fs(flags, 'trigger'), fs(flags, 'cmd'));
      break;
    }
    case 'role': {
      if (subgroup === 'add') return cmd.roleAdd(ws, positional[2] ?? '', fs(flags, 'name') || undefined);
      if (subgroup === 'issues-cmd') return cmd.roleIssuesCmd(ws, fs(flags, 'role'), fs(flags, 'via'), fs(flags, 'cmd'));
      break;
    }
    case 'story': {
      if (subgroup === 'add') return cmd.storyAdd(ws, positional[2] ?? '', fs(flags, 'title'), fs(flags, 'parent') || undefined, fs(flags, 'role') || undefined);
      if (subgroup === 'tree') return cmd.storyTree(ws);
      if (subgroup === 'bind') return cmd.storyBind(ws, fs(flags, 'story'), fs(flags, 'cmd'));
      if (subgroup === 'suggest-bind') return cmd.storySuggestBind(ws, fs(flags, 'story'), fs(flags, 'from-cmd') ? fs(flags, 'from-cmd').split(',') : [], (fs(flags, 'mode') || 'full') as 'core' | 'full');
      if (subgroup === 'revise-bind') return cmd.storyReviseBind(ws, fs(flags, 'proposal'), fs(flags, 'op'), { ...flags });
      if (subgroup === 'confirm-bind') return cmd.storyConfirmBind(ws, fs(flags, 'story'), fs(flags, 'proposal'));
      break;
    }
    case 'ui': {
      if (subgroup === 'add') return cmd.uiAdd(ws, positional[2] ?? '', fs(flags, 'name'), fs(flags, 'parent') || undefined, fs(flags, 'owner-role') || undefined);
      if (subgroup === 'tree') return cmd.uiTree(ws);
      if (subgroup === 'bind-view') return cmd.uiBindView(ws, fs(flags, 'ui'), fs(flags, 'view'), fs(flags, 'fields') ? fs(flags, 'fields').split(',') : undefined);
      break;
    }
    case 'link': {
      if (subgroup === 'cmd->evt') return cmd.linkCmdEvt(ws, positional[2] ?? '', positional[3] ?? '');
      if (subgroup === 'evt->view') return cmd.linkEvtView(ws, positional[2] ?? '', positional[3] ?? '');
      if (subgroup === 'evt->proc') return cmd.linkEvtProcessor(ws, positional[2] ?? '', positional[3] ?? '');
      break;
    }
    case 'show': return cmd.show(ws, positional[1] ?? '');
    case 'neighbors': return cmd.neighbors(ws, fs(flags, 'node'), fs(flags, 'direction') || 'both', fs(flags, 'edge-type') ? fs(flags, 'edge-type').split(',') : undefined, flags['limit'] ? Number(flags['limit']) : undefined);
    case 'walk': return cmd.walk(ws, fs(flags, 'from'), fs(flags, 'direction') || 'forward', fs(flags, 'edge-type') ? fs(flags, 'edge-type').split(',') : undefined, flags['max-hops'] ? Number(flags['max-hops']) : undefined, flags['limit'] ? Number(flags['limit']) : undefined);
    case 'trace': return cmd.trace(ws, fs(flags, 'from'), fs(flags, 'to'), flags['max-hops'] ? Number(flags['max-hops']) : undefined);
    case 'graph': return cmd.graph(ws, fs(flags, 'focus') || undefined, flags['depth'] ? Number(flags['depth']) : undefined, fs(flags, 'format') || 'mermaid');
    case 'layout': return cmd.layout(
      ws,
      fs(flags, 'focus'),
      fs(flags, 'direction') || 'both',
      flags['hops'] ? Number(flags['hops']) : flags['max-hops'] ? Number(flags['max-hops']) : undefined,
      fs(flags, 'format') || 'legacy',
      fb(flags, 'include-truncated-paths') || fb(flags, 'includeTruncatedPaths'),
    );
    case 'validate': return cmd.emValidate(ws);
    case 'roots': return cmd.roots(ws);
    case 'review': {
      if (subgroup === 'impact') {
        if (action === 'draft') return cmd.reviewImpactDraft(ws, positional[3] || undefined);
        if (action === 'evt') return cmd.reviewImpactEvt(ws, positional[3] ?? '');
        if (action === 'field') return cmd.reviewImpactField(ws, positional[3] ?? '', positional[4] ?? '');
      }
      return cmd.emReview(ws);
    }
  }

  return {
    ok: false,
    command: rawArgs.join(' '),
    data: {},
    warnings: [],
    error: { code: 'UNKNOWN_COMMAND', message: `Unknown command: em ${rawArgs.join(' ')}` },
  };
}
