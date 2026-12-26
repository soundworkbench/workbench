import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAPIClient } from '../nocobase-compat';
import './DesignStudioFrame.css';

export const DESIGN_STUDIO_FRAME_NAME = 'cbs-design-studio-frame';
export const DESIGN_STUDIO_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-downloads allow-popups';

interface StudioTicketPayload {
  ticket: string;
  exchangeUrl: string;
  studioOrigin: string;
  artifactId?: string | null;
}

export interface DesignStudioFrameProps {
  expectedOrigin: string;
  artifactId: string | null;
}

type FrameStatus =
  | { phase: 'loading' }
  | { phase: 'ready'; studioOrigin: string }
  | { phase: 'expired'; message: string }
  | { phase: 'error'; message: string };

interface PendingSubmission {
  ticket: string;
  exchangeUrl: string;
  artifactId: string | null;
  seq: number;
}

export function parseHttpOrigin(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.username || parsed.password) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function extractTicketPayload(
  raw: unknown,
  expectedOrigin: string,
): StudioTicketPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate =
    'ticket' in raw
      ? (raw as Record<string, unknown>)
      : 'data' in raw && raw.data && typeof raw.data === 'object'
        ? (raw.data as Record<string, unknown>)
        : null;
  if (!candidate) return null;

  const ticket = typeof candidate.ticket === 'string' ? candidate.ticket.trim() : '';
  const exchangeUrl = typeof candidate.exchangeUrl === 'string' ? candidate.exchangeUrl.trim() : '';
  const studioOrigin = typeof candidate.studioOrigin === 'string' ? candidate.studioOrigin.trim() : '';
  if (!ticket || !exchangeUrl) return null;

  const exchangeOrigin = parseHttpOrigin(exchangeUrl);
  if (!exchangeOrigin || exchangeOrigin !== expectedOrigin) return null;

  const normalizedStudioOrigin = studioOrigin ? parseHttpOrigin(studioOrigin) : expectedOrigin;
  if (!normalizedStudioOrigin || normalizedStudioOrigin !== expectedOrigin) return null;

  const artifactId =
    typeof candidate.artifactId === 'string' && candidate.artifactId.trim()
      ? candidate.artifactId.trim()
      : null;

  return {
    ticket,
    exchangeUrl,
    studioOrigin: normalizedStudioOrigin,
    artifactId,
  };
}

function isAbortError(err: unknown): boolean {
  return (
    (typeof DOMException !== 'undefined' && err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function DesignStudioFrame({
  expectedOrigin,
  artifactId,
}: DesignStudioFrameProps) {
  const apiClient = useAPIClient();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);
  const autoRetryCountRef = useRef(0);
  const seqRef = useRef(0);
  const lastSubmittedSeqRef = useRef(0);
  const activeOriginRef = useRef<string>(expectedOrigin);

  const [status, setStatus] = useState<FrameStatus>({ phase: 'loading' });
  const [submission, setSubmission] = useState<PendingSubmission | null>(null);

  const requestTicket = useCallback(
    async (reason: 'initial' | 'auto_retry' | 'manual_retry') => {
      if (reason === 'manual_retry') {
        autoRetryCountRef.current = 0;
      }

      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      inFlightRef.current = true;
      setStatus({ phase: 'loading' });

      try {
        const res = await apiClient.request<unknown>({
          url: 'workbenchShell:studioTicket',
          method: 'post',
          data: { artifactId: artifactId || null },
          skipNotify: true,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        const payload = extractTicketPayload(res.data, expectedOrigin);
        if (!payload) {
          inFlightRef.current = false;
          setStatus({
            phase: 'error',
            message: '活体设计工坊票据校验失败，请稍后重试。',
          });
          return;
        }

        activeOriginRef.current = payload.studioOrigin;
        seqRef.current += 1;
        setSubmission({
          ticket: payload.ticket,
          exchangeUrl: payload.exchangeUrl,
          artifactId: artifactId || null,
          seq: seqRef.current,
        });
        setStatus({ phase: 'ready', studioOrigin: payload.studioOrigin });
      } catch (err) {
        if (controller.signal.aborted || isAbortError(err)) return;
        setStatus({
          phase: 'error',
          message:
            reason === 'auto_retry'
              ? '工坊会话已过期，自动续期失败，请点击重试重新连接。'
              : '无法连接到活体设计工坊，请稍后重试。',
        });
      } finally {
        if (controllerRef.current === controller) {
          inFlightRef.current = false;
        }
      }
    },
    [apiClient, artifactId, expectedOrigin],
  );

  useEffect(() => {
    autoRetryCountRef.current = 0;
    activeOriginRef.current = expectedOrigin;
    void requestTicket('initial');
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      inFlightRef.current = false;
    };
  }, [expectedOrigin, artifactId, requestTicket]);

  useEffect(() => {
    if (!submission || submission.seq === lastSubmittedSeqRef.current) return;
    const form = formRef.current;
    if (!form) return;
    lastSubmittedSeqRef.current = submission.seq;
    form.submit();
  }, [submission]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const studioOrigin = activeOriginRef.current;
      if (event.origin !== studioOrigin) return;
      const frameWindow = iframeRef.current?.contentWindow;
      if (!frameWindow || event.source !== frameWindow) return;

      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if ((data as { type?: unknown }).type !== 'studio:session_expired') return;

      if (inFlightRef.current) return;
      if (autoRetryCountRef.current < 1) {
        autoRetryCountRef.current += 1;
        void requestTicket('auto_retry');
        return;
      }

      setStatus({
        phase: 'expired',
        message: '工坊会话已过期，请点击下方按钮重新连接。',
      });
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
    };
  }, [requestTicket]);

  const showFrame = status.phase === 'ready';

  return (
    <div className="sw-studio-shell" data-sw-design-studio="active">
      {submission ? (
        <form
          ref={formRef}
          className="sw-studio-hidden-form"
          method="POST"
          action={submission.exchangeUrl}
          target={DESIGN_STUDIO_FRAME_NAME}
          data-sw-studio-form="true"
        >
          <input type="hidden" name="ticket" value={submission.ticket} />
          {submission.artifactId ? (
            <input type="hidden" name="artifactId" value={submission.artifactId} />
          ) : null}
        </form>
      ) : null}

      {status.phase === 'loading' ? (
        <div className="sw-studio-status-card" role="status" aria-live="polite">
          <p className="sw-studio-status-title">正在连接活体设计工坊…</p>
          <p className="sw-studio-status-desc">正在校验会话票据并准备嵌入式工坊视图。</p>
        </div>
      ) : null}

      {status.phase === 'error' || status.phase === 'expired' ? (
        <div className="sw-studio-status-card" role="alert">
          <p className="sw-studio-status-title">
            {status.phase === 'expired' ? '工坊会话已过期' : '活体设计工坊暂时不可用'}
          </p>
          <p className="sw-studio-status-desc">{status.message}</p>
          <div className="sw-studio-actions">
            <button
              type="button"
              className="sw-studio-action-btn"
              onClick={() => void requestTicket('manual_retry')}
            >
              重新连接
            </button>
          </div>
        </div>
      ) : null}

      <iframe
        ref={iframeRef}
        className="sw-studio-frame"
        name={DESIGN_STUDIO_FRAME_NAME}
        title="活体设计工坊"
        sandbox={DESIGN_STUDIO_SANDBOX}
        data-hidden={showFrame ? 'false' : 'true'}
      />
    </div>
  );
}

export default DesignStudioFrame;
