import React from 'react';
import type { APIClientLike } from '@nocobase/client';
import { Button, Skeleton, Tabs, TabsContent, TabsList, TabsTrigger } from '@soundworkbench/workbench-kit/patterns';
import { hasRdGovernanceRole } from '../../shared/shell-domain';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { deferPanel } from '../deferPanel';
import { WorkbenchPage } from './WorkbenchPage';
import { ADMIN_TABS, isAdminTab } from './workbenchNavigation';

const AccessControlPanel = deferPanel(() => import('../access-control/AccessControlPanel').then(m => m.AccessControlPanel));
const ConfigCenter = deferPanel(() => import('../admin-config/ConfigCenter').then(m => m.ConfigCenter));
const SunsetCommand = deferPanel(() => import('../wave4-readiness/index').then(m => m.SunsetCommand));
const EscalationCenterPanel = deferPanel(() => import('../collab-ops/index').then(m => m.EscalationCenterPanel));

export const adminPanels = {
  admin: AccessControlPanel,
  access: AccessControlPanel,
  config: ConfigCenter,
  audit: AccessControlPanel,
  sunset: SunsetCommand,
  escalation: EscalationCenterPanel,
};

interface AdminPageProps {
  apiClient: APIClientLike | null;
  tab?: string;
  navigatePath: (path: string) => void;
  inset: boolean;
  scrolled: boolean;
  onToggleMobileNav?: () => void;
}

export function AdminPage({ apiClient, tab, navigatePath, ...page }: AdminPageProps) {
  const { loading, roles, capabilities, userId } = useWorkbenchCapabilities();
  const canManageAccess = capabilities.canManageAccess === true;
  const active = isAdminTab(tab) ? tab : canManageAccess ? 'access' : 'sunset';
  const restricted = active === 'access' || active === 'audit';

  return (
    <WorkbenchPage {...page} title="工作台管理">
      {loading ? (
        <section className="rd-overview-loading" aria-busy="true" aria-label="正在核验治理访问权限">
          <Skeleton /><Skeleton />
        </section>
      ) : !hasRdGovernanceRole(roles) && !canManageAccess ? (
        <section className="rd-forbidden-card" role="alert" data-governance-forbidden="admin">
          <h2 style={{ fontSize: 16, fontWeight: 600 }}>无权限访问（403）</h2>
          <p style={{ fontSize: 14, color: 'var(--muted-foreground)' }}>仅管理员与治理角色可访问工作台管理。</p>
          <Button variant="outline" data-governance-return="true" onClick={() => navigatePath('/rd/biz/overview')}>
            返回产品工作台
          </Button>
        </section>
      ) : (
        <Tabs
          value={active}
          onValueChange={key => navigatePath(`/rd/admin?tab=${key}`)}
          style={{ display: 'grid', gap: 16, minWidth: 0 }}
        >
          <div style={{ overflowX: 'auto' }}>
            <TabsList aria-label="工作台管理" data-variant="pill">
              {Object.entries(ADMIN_TABS).map(([key, label]) => (
                <TabsTrigger key={key} value={key}>{label}</TabsTrigger>
              ))}
            </TabsList>
          </div>
          <TabsContent key={active} value={active} style={{ minWidth: 0 }}>
            {restricted && (canManageAccess
              ? <AccessControlPanel apiClient={apiClient} section={active} />
              : <p role="status">仅权限管理员可访问。</p>)}
            {active === 'config' && (canManageAccess
              ? <ConfigCenter key={userId} />
              : <p role="status">仅权限管理员可访问。</p>)}
            {active === 'sunset' && <SunsetCommand key={userId} apiClient={apiClient} />}
            {active === 'escalation' && <EscalationCenterPanel />}
          </TabsContent>
        </Tabs>
      )}
    </WorkbenchPage>
  );
}
