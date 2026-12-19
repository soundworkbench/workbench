import type { ActionContext } from '@nocobase/server';
import { sendError } from './auth-helpers';
import { CbbTrlScoreError } from './cbb-trl-score/errors';
import { DrawingPkgError } from './drawing-pkg/drawing-package-helpers';
import { GitVaultError } from './git-vault/errors';
import { IpdServiceError } from './ipd/ipd-error';
import { IpdOpsServiceError } from './ipd-ops/errors';
import { PlmServiceError } from './plm/common';
import { RdServiceError } from './rd-service';
import { SapPlmSyncError } from './sap-plm-service';

export type ResourcerActionHandler = (ctx: ActionContext, next: () => Promise<void>) => Promise<void>;

/**
 * Bypass NocoBase's built-in `dataWrapping` middleware on EVERY rdWorkbench action.
 * Without `ctx.withoutDataWrapping = true`, NocoBase intercepts any `ctx.body` containing a
 * top-level `rows` property (treating it as a Sequelize `{ rows, count }` result) and strips
 * sibling fields such as `bom` and `diffSummary`!
 * Wrapping explicitly as `{ data }` preserves exact NocoBase wire compatibility with `unwrapNocoBaseData`.
 */
export function sendJson(ctx: ActionContext, data: unknown, status?: number): void {
  ctx.withoutDataWrapping = true;
  if (status !== undefined) {
    ctx.status = status;
  }
  ctx.body = { data };
}

export function parseOptionalInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function parseOptionalBoolean(raw: string | undefined): boolean | undefined {
  if (!raw) return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower === '1' || lower === 'true') return true;
  if (lower === '0' || lower === 'false') return false;
  return undefined;
}

export function handleActionError(ctx: ActionContext, error: unknown): void {
  if (
    error instanceof RdServiceError ||
    error instanceof PlmServiceError ||
    error instanceof SapPlmSyncError ||
    error instanceof IpdServiceError ||
    error instanceof IpdOpsServiceError ||
    error instanceof DrawingPkgError ||
    error instanceof GitVaultError ||
    error instanceof CbbTrlScoreError
  ) {
    sendError(ctx, error.status, error.code, error.message, error.details);
    return;
  }
  const message = error instanceof Error ? error.message : '研发工作台服务内部错误';
  sendError(ctx, 500, 'RD_WORKBENCH_INTERNAL_ERROR', message);
}
