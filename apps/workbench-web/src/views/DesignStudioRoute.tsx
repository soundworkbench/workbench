import React, { useSyncExternalStore } from 'react';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { workbenchRegistry } from '../../../../plugins/workbench-shell/src/shared/browser-registry';
import { DesignStudioFrame, parseHttpOrigin } from './DesignStudioFrame';
import './DesignStudioFrame.css';

function subscribeViewer(listener: () => void): () => void {
  return workbenchRegistry.viewerV1?.subscribe(listener) ?? (() => {});
}

function getViewerSnapshot() {
  return workbenchRegistry.viewerV1?.getSnapshot() ?? null;
}

function useDesignStudioOrigin(): string | null {
  const viewer = useSyncExternalStore(subscribeViewer, getViewerSnapshot, () => null);
  const config = viewer?.bootstrap.designStudio;
  if (!config?.enabled) return null;
  return parseHttpOrigin(config.origin);
}

function DesignStudioUnavailable() {
  return (
    <div className="sw-studio-shell" data-sw-design-studio="unavailable">
      <div className="sw-studio-status-card" role="status" aria-live="polite">
        <p className="sw-studio-status-title">设计工坊暂未启用</p>
        <p className="sw-studio-status-desc">
          当前环境尚未配置活体设计工坊服务地址，请联系管理员开启后重试。
        </p>
      </div>
    </div>
  );
}

function DesignStudioRouteContent({ studioOrigin }: { studioOrigin: string | null }) {
  const location = useLocation();
  const params = new URLSearchParams(location.search);
  const artifactId = params.get('artifact') || null;

  return (
    <div className="sw-design-route" data-sw-view="design-studio">
      {studioOrigin ? (
        <DesignStudioFrame expectedOrigin={studioOrigin} artifactId={artifactId} />
      ) : (
        <DesignStudioUnavailable />
      )}
    </div>
  );
}

export default function DesignStudioRoute() {
  const inRouter = useInRouterContext();
  const studioOrigin = useDesignStudioOrigin();

  if (!inRouter) {
    return (
      <div className="sw-design-route" data-sw-view="design-studio">
        {studioOrigin ? (
          <DesignStudioFrame expectedOrigin={studioOrigin} artifactId={null} />
        ) : (
          <DesignStudioUnavailable />
        )}
      </div>
    );
  }

  return <DesignStudioRouteContent studioOrigin={studioOrigin} />;
}
