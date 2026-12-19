import { WorkbenchPageHeader } from '@soundworkbench/workbench-kit/patterns';
import { TabList } from '../ui/TabList';
import React, { useId, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import type { AccessProfileMeResponse } from '../../shared/access-control/index';
import { AccessAuditLogsView } from './AccessAuditLogsView';
import {
  AccessControlProvider,
  useHasAccessControlProvider,
  useWorkbenchCapabilities,
} from './AccessControlContext';
import { useAccessControlAuth } from './accessControlApi';
import {
  bannerStyle,
  panelRootStyle,
  pillStyle,
  segmentBtnStyle,
  segmentedBarStyle,
} from './accessControlStyles';
import { MembersRolesView } from './MembersRolesView';
import { RoleMatrixView } from './RoleMatrixView';
import { TrialAllowlistView } from './TrialAllowlistView';

export type AccessControlTabKey = 'members' | 'allowlist' | 'matrix' | 'audit';

export interface AccessControlPanelProps {
  apiClient?: APIClientLike | null;
  initialTab?: AccessControlTabKey;
  section?: 'access' | 'audit';
  onToggleMobileNav?: () => void;
  initialProfile?: AccessProfileMeResponse | null;
}

export const ACCESS_CONTROL_TABS: ReadonlyArray<{ key: AccessControlTabKey; label: string }> = [
  { key: 'members', label: '成员角色' },
  { key: 'allowlist', label: '试用白名单' },
  { key: 'matrix', label: '权限矩阵' },
  { key: 'audit', label: '操作审计' },
];

const AccessControlPanelInner: React.FC<{
  apiClient?: APIClientLike | null;
  initialTab: AccessControlTabKey;
  section?: AccessControlPanelProps['section'];
  onToggleMobileNav?: () => void;
}> = ({ apiClient, initialTab, section, onToggleMobileNav }) => {
  useAccessControlAuth(apiClient);
  const { loading, userId, primaryRoleLabel, isAdmin, capabilities, error } =
    useWorkbenchCapabilities();

  const tabsId = useId();
  const [activeTab, setActiveTab] = useState<AccessControlTabKey>(section ? 'members' : initialTab);
  const [auditRefreshSignal, setAuditRefreshSignal] = useState(0);

  const handleMutated = () => {
    setAuditRefreshSignal((n) => n + 1);
  };

  if (section === 'audit') {
    return <AccessAuditLogsView canManageAccess={capabilities.canManageAccess} />;
  }

  const tabs = section ? ACCESS_CONTROL_TABS.filter(tab => tab.key !== 'audit') : ACCESS_CONTROL_TABS;
  return (
    <section style={section ? { display: 'grid', gap: 16, minWidth: 0 } : panelRootStyle} data-testid="access-control-panel">
      {!section && <WorkbenchPageHeader title="权限与成员治理台"
        description="管理成员角色、试用白名单和权限审计记录。"
        actions={<>
          {onToggleMobileNav && <button type="button" className="ops-icon-btn ops-mobile-toggle"
            aria-label="展开导航菜单" onClick={onToggleMobileNav}>☰</button>}
          <span style={pillStyle(isAdmin ? 'primary' : 'neutral')} data-testid="current-role-badge">
            {loading ? '正在核验角色...' : `当前角色：${primaryRoleLabel}`}
          </span>
          {!loading && !capabilities.canManageAccess && (
            <span style={pillStyle('warning')}>只读保护态</span>
          )}
        </>}
      />}

      {error && (
        <div style={bannerStyle('warning')}>
          角色能力核验未就绪，系统已按 fail-closed 策略收敛为只读态：{error}
        </div>
      )}

      <nav aria-label="权限治理子页签" style={{ display: 'flex' }}>
        <TabList aria-label="权限治理视图" style={segmentedBarStyle}>
          {tabs.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                id={`${tabsId}-${tab.key}`}
                aria-controls={`${tabsId}-panel`}
                data-testid={`access-tab-${tab.key}`}
                style={segmentBtnStyle(active)}
                onClick={() => setActiveTab(tab.key)}
              >
                {tab.label}
              </button>
            );
          })}
        </TabList>
      </nav>

      <div role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-${activeTab}`}>
        {activeTab === 'members' && (
          <MembersRolesView
            currentUserId={userId}
            canManageAccess={capabilities.canManageAccess}
            onMutated={handleMutated}
          />
        )}
        {activeTab === 'allowlist' && (
          <TrialAllowlistView
            canManageAccess={capabilities.canManageAccess}
            onMutated={handleMutated}
          />
        )}
        {activeTab === 'matrix' && <RoleMatrixView />}
        {activeTab === 'audit' && (
          <AccessAuditLogsView
            canManageAccess={capabilities.canManageAccess}
            refreshSignal={auditRefreshSignal}
          />
        )}
      </div>
    </section>
  );
};

export const AccessControlPanel: React.FC<AccessControlPanelProps> = ({
  apiClient,
  initialTab = 'members',
  initialProfile, onToggleMobileNav, section,
}) => {
  const hasProvider = useHasAccessControlProvider();
  if (hasProvider && !initialProfile) {
    return <AccessControlPanelInner apiClient={apiClient} initialTab={initialTab} section={section} onToggleMobileNav={onToggleMobileNav} />;
  }
  return (
    <AccessControlProvider apiClient={apiClient} initialProfile={initialProfile ?? null}>
      <AccessControlPanelInner apiClient={apiClient} initialTab={initialTab} section={section} onToggleMobileNav={onToggleMobileNav} />
    </AccessControlProvider>
  );
};
