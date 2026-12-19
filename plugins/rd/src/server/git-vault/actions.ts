import type { Database } from '@nocobase/database';
import type { ActionContext } from '@nocobase/server';
import { getQueryString, getRequestBody, sendError } from '../auth-helpers';
import { sendJson, type ResourcerActionHandler } from '../plugin-action-helpers';
import { GitVaultError, resolveGitVaultActor, type GitVaultActor } from './errors';
import {
  commitVaultFile,
  createVaultBranch,
  createVaultMergeRequest,
  decideVaultMergeRequest,
  diffVaultBranch,
  getSpaceOverview,
  getVaultSecurityPosture,
  lockVaultFile,
  publishVaultMergeRequest,
  signoffVaultMergeRequest,
  unlockVaultFile,
  type GitVaultServiceOptions,
} from './service';

export const GIT_VAULT_ACTION_NAMES = [
  'plmVaultSpaceOverview',
  'plmVaultBranchCreate',
  'plmVaultBranchDiff',
  'plmVaultFileLock',
  'plmVaultFileUnlock',
  'plmVaultCommitFile',
  'plmVaultMergeRequestCreate',
  'plmVaultMergeRequestDecide',
  'plmVaultMergeRequestSignoff',
  'plmVaultMergeRequestPublish',
  'plmVaultSecurityPosture',
] as const;

export type GitVaultActionName = (typeof GIT_VAULT_ACTION_NAMES)[number];

function handleGitVaultError(ctx: ActionContext, error: unknown): void {
  if (error instanceof GitVaultError) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  const message = error instanceof Error ? error.message : '受控电子仓版本内核内部错误';
  sendError(ctx, 500, 'GIT_VAULT_INTERNAL_ERROR', message);
}

function wrapAction(
  db: Database,
  fn: (ctx: ActionContext, lookupDb: Database, actor: GitVaultActor) => Promise<unknown>,
  successStatus = 200,
): ResourcerActionHandler {
  return async (ctx, next) => {
    try {
      const lookupDb = (ctx.db as Database | undefined) ?? db;
      const actor = await resolveGitVaultActor(ctx, lookupDb);
      const data = await fn(ctx, lookupDb, actor);
      sendJson(ctx, data, successStatus);
    } catch (err) {
      handleGitVaultError(ctx, err);
    }
    await next();
  };
}

export function createGitVaultActions(
  db: Database,
  opts: GitVaultServiceOptions = {},
): Record<GitVaultActionName, ResourcerActionHandler> {
  return {
    plmVaultSpaceOverview: wrapAction(db, (ctx, lookupDb, actor) =>
      getSpaceOverview(
        lookupDb,
        {
          spaceKey: getQueryString(ctx, 'spaceKey') ?? getQueryString(ctx, 'space_key'),
          tag: getQueryString(ctx, 'tag') ?? getQueryString(ctx, 'baselineTag'),
        },
        actor,
        opts,
      ),
    ),

    plmVaultBranchCreate: wrapAction(
      db,
      (ctx, lookupDb, actor) => createVaultBranch(lookupDb, getRequestBody(ctx), actor, opts),
      201,
    ),

    plmVaultBranchDiff: wrapAction(db, (ctx, lookupDb, actor) =>
      diffVaultBranch(
        lookupDb,
        {
          spaceKey: getQueryString(ctx, 'spaceKey') ?? getQueryString(ctx, 'space_key'),
          sourceBranch: getQueryString(ctx, 'sourceBranch') ?? getQueryString(ctx, 'source_branch'),
          targetBranch: getQueryString(ctx, 'targetBranch') ?? getQueryString(ctx, 'target_branch'),
          tag: getQueryString(ctx, 'tag') ?? getQueryString(ctx, 'baselineTag'),
        },
        actor,
        opts,
      ),
    ),

    plmVaultFileLock: wrapAction(
      db,
      (ctx, lookupDb, actor) => lockVaultFile(lookupDb, getRequestBody(ctx), actor),
      201,
    ),

    plmVaultFileUnlock: wrapAction(db, (ctx, lookupDb, actor) =>
      unlockVaultFile(lookupDb, getRequestBody(ctx), actor),
    ),

    plmVaultCommitFile: wrapAction(
      db,
      (ctx, lookupDb, actor) => commitVaultFile(lookupDb, getRequestBody(ctx), actor, opts),
      201,
    ),

    plmVaultMergeRequestCreate: wrapAction(
      db,
      (ctx, lookupDb, actor) => createVaultMergeRequest(lookupDb, getRequestBody(ctx), actor, opts),
      201,
    ),

    plmVaultMergeRequestDecide: wrapAction(db, (ctx, lookupDb, actor) =>
      decideVaultMergeRequest(lookupDb, getRequestBody(ctx), actor),
    ),

    plmVaultMergeRequestSignoff: wrapAction(db, (ctx, lookupDb, actor) =>
      signoffVaultMergeRequest(lookupDb, getRequestBody(ctx), actor),
    ),

    plmVaultMergeRequestPublish: wrapAction(db, (ctx, lookupDb, actor) =>
      publishVaultMergeRequest(lookupDb, getRequestBody(ctx), actor, opts),
    ),

    plmVaultSecurityPosture: wrapAction(db, (ctx, lookupDb, actor) =>
      getVaultSecurityPosture(
        lookupDb,
        {
          spaceKey: getQueryString(ctx, 'spaceKey') ?? getQueryString(ctx, 'space_key'),
        },
        actor,
        opts,
      ),
    ),
  };
}
