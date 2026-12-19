import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  StatusPill,
  Table,
  WorkbenchDataTableToolbar,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchFacetedFilter,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ChevronDown,
  ChevronRight,
  Cpu,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { Overlay } from '../ui/Overlay';
import { RdSelect } from '../ui/RdSelect';
import {
  TECH_TREE_STATUSES,
  useTechTreeApi,
  type TechTreeDomainView,
  type TechTreeLinkType,
  type TechTreeNodeKind,
  type TechTreeNormalizedData,
  type TechTreePlatformView,
  type TechTreeSubNodeView,
  type TechTreeTechNodeView,
} from './techTreeApi';

export interface EngTechTreeTabProps {
  apiClient?: APIClientLike | null;
  canWrite?: boolean;
  onJumpToCbb?: (sapCode: string) => void;
  onJumpToTrl?: (techCode: string) => void;
  onToast?: (msg: string) => void;
}

const STATUS_TONE: Record<string, 'ok' | 'warn' | 'info' | 'danger' | 'neutral'> = {
  已成熟: 'ok',
  需迭代: 'warn',
  规划方向: 'info',
  未掌握: 'danger',
  待评价: 'neutral',
};

const STATUS_FILTER_OPTIONS = [
  { value: '已成熟', label: '已成熟' },
  { value: '需迭代', label: '需迭代' },
  { value: '规划方向', label: '规划方向' },
  { value: '未掌握', label: '未掌握' },
  { value: '待评价', label: '待评价' },
] as const;

const LINKAGE_FILTER_OPTIONS = [
  { value: 'has_trl', label: '已关联 TRL 1–9' },
  { value: 'trl_risk', label: 'TRL 低于 NPI 要求' },
  { value: 'has_cbb', label: '已关联 CBB 货架' },
  { value: 'no_trl', label: '待关联 TRL' },
] as const;

type DrawerState =
  | {
      mode: 'node';
      nodeKind: TechTreeNodeKind;
      domainCode: string;
      parentCode?: string;
      existing?: {
        nodeCode: string;
        displayName: string;
        statuses: string[];
        trlTechCode: string | null;
        ownerRole: string;
        summary: string;
        lockVersion: number;
      };
    }
  | {
      mode: 'platform';
      existing?: TechTreePlatformView;
    }
  | {
      mode: 'links';
      tech: TechTreeTechNodeView;
    };

export const EngTechTreeTab: React.FC<EngTechTreeTabProps> = ({
  apiClient,
  canWrite: canWriteProp,
  onJumpToCbb,
  onJumpToTrl,
  onToast,
}) => {
  const api = useTechTreeApi(apiClient);
  const swrScopeKey = useSwrScopeKey();
  const { capabilities } = useWorkbenchCapabilities();
  const canWrite = canWriteProp ?? capabilities.canWriteWorkbench;

  const cachedTree = getCached<TechTreeNormalizedData>(swrScopeKey, 'eng:tech-tree');
  const [tree, setTree] = useState<TechTreeNormalizedData | null>(() => cachedTree ?? null);
  const [loading, setLoading] = useState(!cachedTree);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasTreeRef = useRef(Boolean(cachedTree));
  hasTreeRef.current = Boolean(tree);

  const [query, setQuery] = useState('');
  const [selectedDomains, setSelectedDomains] = useState<string[]>([]);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([]);
  const [selectedLinkages, setSelectedLinkages] = useState<string[]>([]);
  const [collapsedDomains, setCollapsedDomains] = useState<Record<string, boolean>>({});
  const [collapsedTechs, setCollapsedTechs] = useState<Record<string, boolean>>({});

  // SSOT Edit Drawer state
  const [drawer, setDrawer] = useState<DrawerState | null>(null);
  const [drawerBusy, setDrawerBusy] = useState(false);
  const [drawerError, setDrawerError] = useState<string | null>(null);

  // Node form fields
  const [nodeCodeInput, setNodeCodeInput] = useState('');
  const [nodeKindInput, setNodeKindInput] = useState<TechTreeNodeKind>('technology');
  const [nodeDomainInput, setNodeDomainInput] = useState('');
  const [nodeParentInput, setNodeParentInput] = useState('');
  const [nodeNameInput, setNodeNameInput] = useState('');
  const [nodeStatusesInput, setNodeStatusesInput] = useState<string[]>([]);
  const [nodeTrlCodeInput, setNodeTrlCodeInput] = useState('');
  const [nodeOwnerInput, setNodeOwnerInput] = useState('研发架构师');
  const [nodeSummaryInput, setNodeSummaryInput] = useState('');

  // Platform form fields
  const [platCodeInput, setPlatCodeInput] = useState('');
  const [platNameInput, setPlatNameInput] = useState('');
  const [platScopeInput, setPlatScopeInput] = useState('');
  const [platOwnerInput, setPlatOwnerInput] = useState('系统架构师');

  // Link mutation fields
  const [linkTypeInput, setLinkTypeInput] = useState<TechTreeLinkType>('tech_cbb');
  const [linkTargetInput, setLinkTargetInput] = useState('');
  const [linkNoteInput, setLinkNoteInput] = useState('');

  const loadTree = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else if (!hasTreeRef.current) setLoading(true);
      setError(null);
      try {
        const res = await swrFetch(
          swrScopeKey,
          'eng:tech-tree',
          ({ forceRefresh: force }) => api.getTechTree(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        );
        setTree(res);
      } catch (err) {
        setError(errorText(err, '无法加载技术树权威数据'));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [api, swrScopeKey],
  );

  useEffect(() => {
    void loadTree(false);
  }, [loadTree]);

  const domains = useMemo(() => tree?.domains ?? [], [tree]);
  const parentTechnologies = domains.find((d) => d.nodeCode === nodeDomainInput)?.technologies ?? [];
  const platforms = useMemo(() => tree?.platforms ?? [], [tree]);

  const domainFilterOptions = useMemo(
    () =>
      domains.map((d) => ({
        value: d.nodeCode,
        label: d.displayName,
        count: d.technologies.length,
      })),
    [domains],
  );

  const statusFilterOptions = useMemo(() => {
    const allTechs = domains.flatMap((d) => d.technologies);
    return STATUS_FILTER_OPTIONS.map((opt) => ({
      value: opt.value,
      label: opt.label,
      count: allTechs.filter((t) => {
        const st = t.statuses.length > 0 ? t.statuses : ['待评价'];
        return st.includes(opt.value);
      }).length,
    }));
  }, [domains]);

  const linkageFilterOptions = useMemo(() => {
    const allTechs = domains.flatMap((d) => d.technologies);
    return LINKAGE_FILTER_OPTIONS.map((opt) => ({
      value: opt.value,
      label: opt.label,
      count: allTechs.filter((t) => {
        if (opt.value === 'has_trl') return Boolean(t.trlSummary || t.trlTechCode);
        if (opt.value === 'trl_risk') return Boolean(t.trlSummary?.npiBlocked);
        if (opt.value === 'has_cbb') return t.cbbLinks.length > 0;
        return !t.trlSummary && !t.trlTechCode;
      }).length,
    }));
  }, [domains]);

  const filteredDomains = useMemo<TechTreeDomainView[]>(() => {
    const needle = query.trim().toLowerCase();
    return domains
      .filter((d) => selectedDomains.length === 0 || selectedDomains.includes(d.nodeCode))
      .map((domain) => {
        const domainMatchesQuery =
          !needle ||
          domain.displayName.toLowerCase().includes(needle) ||
          domain.nodeCode.toLowerCase().includes(needle);

        const matchedTechs = domain.technologies.flatMap((tech) => {
          const techStatuses = tech.statuses.length > 0 ? tech.statuses : ['待评价'];
          if (
            selectedStatuses.length > 0 &&
            !techStatuses.some((s) => selectedStatuses.includes(s))
          ) {
            return [];
          }
          if (selectedLinkages.length > 0) {
            const matchLinkage = selectedLinkages.some((key) => {
              if (key === 'has_trl') return Boolean(tech.trlSummary || tech.trlTechCode);
              if (key === 'trl_risk') return Boolean(tech.trlSummary?.npiBlocked);
              if (key === 'has_cbb') return tech.cbbLinks.length > 0;
              return !tech.trlSummary && !tech.trlTechCode;
            });
            if (!matchLinkage) return [];
          }

          if (!needle || domainMatchesQuery) return [tech];

          const techHay = [
            tech.displayName,
            tech.nodeCode,
            tech.trlTechCode ?? '',
            tech.ownerRole,
            tech.summary,
            ...tech.cbbLinks.map((c) => `${c.sapCode} ${c.name ?? ''}`),
          ]
            .join(' ')
            .toLowerCase();
          if (techHay.includes(needle)) return [tech];

          const matchedSubs = tech.subtechnologies.filter((sub) =>
            [sub.displayName, sub.nodeCode, sub.summary].join(' ').toLowerCase().includes(needle),
          );
          return matchedSubs.length > 0 ? [{ ...tech, subtechnologies: matchedSubs }] : [];
        });

        return { ...domain, technologies: matchedTechs };
      })
      .filter((d) => d.technologies.length > 0 || (!selectedStatuses.length && !selectedLinkages.length && !query.trim()));
  }, [domains, query, selectedDomains, selectedStatuses, selectedLinkages]);

  const filteredPlatforms = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return platforms;
    return platforms.filter((p) =>
      [p.displayName, p.platformCode, p.technicalScope, ...p.technologies]
        .join(' ')
        .toLowerCase()
        .includes(needle),
    );
  }, [platforms, query]);

  const hasActiveFilters = Boolean(
    query.trim() || selectedDomains.length || selectedStatuses.length || selectedLinkages.length,
  );

  const resetFilters = () => {
    setQuery('');
    setSelectedDomains([]);
    setSelectedStatuses([]);
    setSelectedLinkages([]);
  };

  const openNodeDrawer = (state: Extract<DrawerState, { mode: 'node' }>) => {
    setDrawer(state);
    setDrawerError(null);
    setNodeKindInput(state.nodeKind);
    setNodeDomainInput(state.domainCode);
    setNodeParentInput(state.parentCode ?? '');
    setNodeCodeInput(state.existing?.nodeCode ?? '');
    setNodeNameInput(state.existing?.displayName ?? '');
    setNodeStatusesInput(state.existing?.statuses ?? []);
    setNodeTrlCodeInput(state.existing?.trlTechCode ?? '');
    setNodeOwnerInput(state.existing?.ownerRole ?? '研发架构师');
    setNodeSummaryInput(state.existing?.summary ?? '');
  };

  const openPlatformDrawer = (existing?: TechTreePlatformView) => {
    setDrawer({ mode: 'platform', existing });
    setDrawerError(null);
    setPlatCodeInput(existing?.platformCode ?? '');
    setPlatNameInput(existing?.displayName ?? '');
    setPlatScopeInput(existing?.technicalScope ?? '');
    setPlatOwnerInput(existing?.ownerRole ?? '系统架构师');
  };

  const openLinksDrawer = (tech: TechTreeTechNodeView) => {
    setDrawer({ mode: 'links', tech });
    setDrawerError(null);
    setLinkTypeInput('tech_cbb');
    setLinkTargetInput('');
    setLinkNoteInput('');
  };

  const refreshAfterMutation = async (msg: string) => {
    invalidateSwr('eng:tech-tree');
    onToast?.(msg);
    await loadTree(true);
  };

  const handleNodeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawer || drawer.mode !== 'node') return;
    const code = nodeCodeInput.trim();
    const name = nodeNameInput.trim();
    const domainCode = nodeKindInput === 'domain' ? code : nodeDomainInput.trim();
    if (!code || !name || !domainCode) {
      setDrawerError('节点编码、名称与所属技术领域均为必填项。');
      return;
    }
    if (nodeKindInput === 'subtechnology' &&
        !parentTechnologies.some((tech) => tech.nodeCode === nodeParentInput)) {
      setDrawerError('请选择所属技术领域下的核心技术。');
      return;
    }
    setDrawerBusy(true);
    setDrawerError(null);
    try {
      await api.upsertNode({
        node_code: code,
        node_kind: nodeKindInput,
        domain_code: domainCode,
        parent_code: nodeKindInput === 'domain' ? null : nodeKindInput === 'technology' ? domainCode : nodeParentInput,
        display_name: name,
        statuses: nodeStatusesInput,
        trl_tech_code: nodeKindInput === 'technology' ? nodeTrlCodeInput.trim() || null : null,
        owner_role: nodeOwnerInput.trim() || '研发架构师',
        summary: nodeSummaryInput.trim(),
        ...(drawer.existing ? { expected_lock_version: drawer.existing.lockVersion } : {}),
      });
      setDrawer(null);
      await refreshAfterMutation(`已保存技术树节点 ${name}`);
    } catch (err) {
      setDrawerError(errorText(err, '保存技术树节点失败'));
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleSyncFromPlanning = async () => {
    setRefreshing(true);
    setError(null);
    try {
      await api.syncFromPlanning();
      await refreshAfterMutation('已从规划基线同步技术树');
    } catch (err) {
      setError(errorText(err, '从规划基线同步技术树失败'));
    } finally {
      setRefreshing(false);
    }
  };

  const handlePlatformSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawer || drawer.mode !== 'platform') return;
    if (!platCodeInput.trim() || !platNameInput.trim()) {
      setDrawerError('平台编码和平台名称为必填项。');
      return;
    }
    setDrawerBusy(true);
    setDrawerError(null);
    try {
      await api.upsertPlatform({
        platform_code: platCodeInput.trim(),
        display_name: platNameInput.trim(),
        technical_scope: platScopeInput.trim(),
        owner_role: platOwnerInput.trim() || '系统架构师',
        ...(drawer.existing ? { expected_lock_version: drawer.existing.lockVersion } : {}),
      });
      setDrawer(null);
      await refreshAfterMutation(`已保存技术平台 ${platNameInput.trim()}`);
    } catch (err) {
      setDrawerError(errorText(err, '保存技术平台失败'));
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleAddLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drawer || drawer.mode !== 'links') return;
    if (!linkTargetInput.trim()) {
      setDrawerError('请输入目标 SAP 料号、产品编码或平台编码。');
      return;
    }
    setDrawerBusy(true);
    setDrawerError(null);
    try {
      await api.linkCbb({
        operation: 'link',
        link_type: linkTypeInput,
        source_code: linkTypeInput === 'platform_tech' ? linkTargetInput.trim() : drawer.tech.nodeCode,
        target_code: linkTypeInput === 'platform_tech' ? drawer.tech.nodeCode : linkTargetInput.trim(),
        note: linkNoteInput.trim(),
      });
      setLinkTargetInput('');
      setLinkNoteInput('');
      setDrawer(null);
      await refreshAfterMutation('已更新技术树关联关系');
    } catch (err) {
      setDrawerError(errorText(err, '新增关联失败'));
    } finally {
      setDrawerBusy(false);
    }
  };

  const handleRemoveLink = async (
    linkType: TechTreeLinkType,
    sourceCode: string,
    targetCode: string,
  ) => {
    setDrawerBusy(true);
    setDrawerError(null);
    try {
      await api.linkCbb({
        operation: 'unlink',
        link_type: linkType,
        source_code: sourceCode,
        target_code: targetCode,
      });
      setDrawer(null);
      await refreshAfterMutation('已移除技术树关联关系');
    } catch (err) {
      setDrawerError(errorText(err, '移除关联失败'));
    } finally {
      setDrawerBusy(false);
    }
  };

  const toggleStatusChoice = (st: string) => {
    setNodeStatusesInput((prev) =>
      prev.includes(st) ? prev.filter((item) => item !== st) : [...prev, st],
    );
  };

  const renderTrlBadge = (tech: TechTreeTechNodeView) => {
    if (tech.trlSummary) {
      const { currentTrl, targetTrlForNpi, npiBlocked } = tech.trlSummary;
      const tone = npiBlocked ? 'danger' : currentTrl >= 7 ? 'ok' : 'info';
      const label = `TRL ${currentTrl} / 目标 ${targetTrlForNpi}`;
      return (
        <button
          type="button"
          className="rd-tt-link-pill-btn"
          data-tech-trl-badge={tech.nodeCode}
          onClick={() => onJumpToTrl?.(tech.trlSummary!.techCode || tech.nodeCode)}
        >
          <StatusPill tone={tone}>{label}</StatusPill>
        </button>
      );
    }
    if (tech.trlTechCode) {
      return (
        <button
          type="button"
          className="rd-tt-link-pill-btn"
          data-tech-trl-badge={tech.nodeCode}
          onClick={() => onJumpToTrl?.(tech.trlTechCode!)}
        >
          <StatusPill tone="info">TRL {tech.trlTechCode}</StatusPill>
        </button>
      );
    }
    return <StatusPill tone="neutral">未关联 TRL</StatusPill>;
  };

  const renderCbbBadges = (tech: TechTreeTechNodeView) => {
    if (tech.cbbLinks.length === 0) {
      return <StatusPill tone="neutral">未绑定 CBB</StatusPill>;
    }
    return (
      <div className="rd-tt-badge-wrap">
        {tech.cbbLinks.map((cbb) => (
          <button
            key={cbb.sapCode}
            type="button"
            className="rd-tt-link-pill-btn"
            data-tech-cbb-badge={cbb.sapCode}
            onClick={() => onJumpToCbb?.(cbb.sapCode)}
          >
            <StatusPill tone="ok">
              CBB {cbb.sapCode}
              {cbb.distinctFinishedCount ? ` · 复用 ${cbb.distinctFinishedCount}` : ''}
            </StatusPill>
          </button>
        ))}
      </div>
    );
  };

  return (
    <div className="rd-tt-container" data-eng-tech-tree="true">
      {/* Compact SSOT KPI Summary Strip */}
      <div className="rd-tt-summary-strip">
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">技术领域</span>
          <span className="rd-kpi-val" data-tt-metric="domains">
            {tree?.totalDomains ?? 0}
          </span>
        </div>
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">核心技术 / 子技术</span>
          <span className="rd-kpi-val" data-tt-metric="technologies">
            {tree?.totalTechnologies ?? 0}
          </span>
          <span className="rd-kpi-sub">含 {tree?.totalSubtechnologies ?? 0} 项子技术</span>
        </div>
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">技术平台</span>
          <span className="rd-kpi-val" data-tt-metric="platforms">
            {tree?.totalPlatforms ?? 0}
          </span>
        </div>
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">TRL / CBB 联动</span>
          <span className="rd-kpi-val" data-tt-metric="linked">
            {tree?.trlLinkedCount ?? 0} / {tree?.cbbLinkedCount ?? 0}
          </span>
          <span className="rd-kpi-sub">TRL 评估已挂接 / CBB 货架已绑定</span>
        </div>
      </div>

      {/* Main Tech Tree Sheet Card with >= 16px Toolbar Padding */}
      <section className="rd-eng-sheet" data-tech-tree-sheet="true">
        <WorkbenchDataTableToolbar
          className="rd-tt-toolbar"
          search={{
            'aria-label': '搜索技术树',
            placeholder: '搜索领域、技术、CBB 或平台',
            value: query,
            onChange: (e) => setQuery(e.target.value),
          }}
          filters={
            <>
              <WorkbenchFacetedFilter
                title="技术领域"
                options={domainFilterOptions}
                value={selectedDomains}
                onChange={setSelectedDomains}
              />
              <WorkbenchFacetedFilter
                title="掌握状态"
                options={statusFilterOptions}
                value={selectedStatuses}
                onChange={setSelectedStatuses}
              />
              <WorkbenchFacetedFilter
                title="联动状态"
                options={linkageFilterOptions}
                value={selectedLinkages}
                onChange={setSelectedLinkages}
              />
            </>
          }
          actions={
            <div className="rd-tt-toolbar-actions">
              <Button
                size="sm"
                variant="outline"
                aria-label="刷新技术树"
                title="刷新"
                disabled={loading || refreshing}
                onClick={() => void loadTree(true)}
              >
                <RefreshCw size={13} aria-hidden="true" />
              </Button>
              {canWrite && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={loading || refreshing}
                    data-tech-tree-sync-planning="true"
                    onClick={() => void handleSyncFromPlanning()}
                  >
                    <span>规划同步</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    data-tech-tree-add-platform="true"
                    onClick={() => openPlatformDrawer()}
                  >
                    <Cpu size={13} aria-hidden="true" />
                    <span>新增平台</span>
                  </Button>
                  <Button
                    size="sm"
                    data-tech-tree-add-node="true"
                    onClick={() =>
                      openNodeDrawer({
                        mode: 'node',
                        nodeKind: domains.length > 0 ? 'technology' : 'domain',
                        domainCode: domains[0]?.nodeCode ?? '',
                      })
                    }
                  >
                    <Plus size={14} aria-hidden="true" />
                    <span>新增技术节点</span>
                  </Button>
                </>
              )}
            </div>
          }
          hasActiveFilters={hasActiveFilters}
          onReset={resetFilters}
        />

        {loading ? (
          <WorkbenchLoading message="正在加载研发技术树…" />
        ) : error ? (
          <WorkbenchError message={error} retryLabel="重试" onRetry={() => void loadTree(true)} />
        ) : filteredDomains.length === 0 ? (
          <WorkbenchEmpty message="当前筛选条件下暂无技术树节点" />
        ) : (
          <Table aria-label="研发技术树层级表" className="rd-tt-table">
            <thead>
              <tr>
                <th>技术层级节点</th>
                <th>掌握状态</th>
                <th>TRL 1–9 联动</th>
                <th>CBB 货架与产品联动</th>
                {canWrite && <th>维护操作</th>}
              </tr>
            </thead>
            <tbody>
              {filteredDomains.map((domain) => {
                const domainCollapsed = Boolean(collapsedDomains[domain.nodeCode]);
                return (
                  <React.Fragment key={domain.nodeCode}>
                    <tr className="rd-tt-domain-row" data-tech-domain={domain.nodeCode}>
                      <td>
                        <button
                          type="button"
                          className="rd-tt-branch-btn"
                          aria-expanded={!domainCollapsed}
                          onClick={() =>
                            setCollapsedDomains((prev) => ({
                              ...prev,
                              [domain.nodeCode]: !domainCollapsed,
                            }))
                          }
                        >
                          {domainCollapsed ? (
                            <ChevronRight size={15} aria-hidden="true" />
                          ) : (
                            <ChevronDown size={15} aria-hidden="true" />
                          )}
                          <strong>{domain.displayName}</strong>
                          <span className="rd-eng-mono">{domain.nodeCode}</span>
                        </button>
                      </td>
                      <td>
                        <StatusPill tone="neutral">{domain.technologies.length} 项核心技术</StatusPill>
                      </td>
                      <td>
                        <span className="rd-eng-card-sub">{domain.ownerRole}</span>
                      </td>
                      <td>
                        <span className="rd-eng-card-sub">{domain.summary || '—'}</span>
                      </td>
                      {canWrite && (
                        <td>
                          <div className="rd-tt-row-actions">
                            <Button
                              size="sm"
                              variant="ghost"
                              data-add-tech-in-domain={domain.nodeCode}
                              onClick={() =>
                                openNodeDrawer({
                                  mode: 'node',
                                  nodeKind: 'technology',
                                  domainCode: domain.nodeCode,
                                })
                              }
                            >
                              <Plus size={12} aria-hidden="true" />
                              <span>核心技术</span>
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              data-edit-tech-node={domain.nodeCode}
                              onClick={() =>
                                openNodeDrawer({
                                  mode: 'node',
                                  nodeKind: 'domain',
                                  domainCode: domain.nodeCode,
                                  existing: {
                                    nodeCode: domain.nodeCode,
                                    displayName: domain.displayName,
                                    statuses: [],
                                    trlTechCode: null,
                                    ownerRole: domain.ownerRole,
                                    summary: domain.summary,
                                    lockVersion: domain.lockVersion,
                                  },
                                })
                              }
                            >
                              <Pencil size={12} aria-hidden="true" />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>

                    {!domainCollapsed &&
                      domain.technologies.map((tech) => {
                        const techKey = `${domain.nodeCode}/${tech.nodeCode}`;
                        const techCollapsed = Boolean(collapsedTechs[techKey]);
                        const hasSubs = tech.subtechnologies.length > 0;
                        const displayStatuses =
                          tech.statuses.length > 0 ? tech.statuses : ['待评价'];

                        return (
                          <React.Fragment key={techKey}>
                            <tr className="rd-tt-tech-row" data-tech-node={tech.nodeCode}>
                              <td>
                                <div className="rd-tt-indent-1">
                                  {hasSubs ? (
                                    <button
                                      type="button"
                                      className="rd-tt-branch-btn"
                                      aria-expanded={!techCollapsed}
                                      onClick={() =>
                                        setCollapsedTechs((prev) => ({
                                          ...prev,
                                          [techKey]: !techCollapsed,
                                        }))
                                      }
                                    >
                                      {techCollapsed ? (
                                        <ChevronRight size={14} aria-hidden="true" />
                                      ) : (
                                        <ChevronDown size={14} aria-hidden="true" />
                                      )}
                                      <span>{tech.displayName}</span>
                                    </button>
                                  ) : (
                                    <span className="rd-tt-leaf-name">{tech.displayName}</span>
                                  )}
                                  <div className="rd-tt-submeta">
                                    <span className="rd-eng-mono">{tech.nodeCode}</span>
                                    <span>· {tech.ownerRole}</span>
                                    {hasSubs && <span>· {tech.subtechnologies.length} 项子技术</span>}
                                  </div>
                                </div>
                              </td>
                              <td>
                                <div className="rd-tt-badge-wrap">
                                  {displayStatuses.map((st) => (
                                    <StatusPill key={st} tone={STATUS_TONE[st] ?? 'neutral'}>
                                      {st}
                                    </StatusPill>
                                  ))}
                                </div>
                              </td>
                              <td>{renderTrlBadge(tech)}</td>
                              <td>
                                <div className="rd-tt-linkage-cell">
                                  {renderCbbBadges(tech)}
                                  <StatusPill tone="neutral">
                                    关联产品 {tech.productCount}
                                  </StatusPill>
                                </div>
                              </td>
                              {canWrite && (
                                <td>
                                  <div className="rd-tt-row-actions">
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      data-link-tech-node={tech.nodeCode}
                                      onClick={() => openLinksDrawer(tech)}
                                    >
                                      <Link2 size={12} aria-hidden="true" />
                                      <span>关联</span>
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      data-add-subtech-for={tech.nodeCode}
                                      onClick={() =>
                                        openNodeDrawer({
                                          mode: 'node',
                                          nodeKind: 'subtechnology',
                                          domainCode: domain.nodeCode,
                                          parentCode: tech.nodeCode,
                                        })
                                      }
                                    >
                                      <Plus size={12} aria-hidden="true" />
                                      <span>子技术</span>
                                    </Button>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      data-edit-tech-node={tech.nodeCode}
                                      onClick={() =>
                                        openNodeDrawer({
                                          mode: 'node',
                                          nodeKind: 'technology',
                                          domainCode: domain.nodeCode,
                                          existing: {
                                            nodeCode: tech.nodeCode,
                                            displayName: tech.displayName,
                                            statuses: tech.statuses,
                                            trlTechCode: tech.trlTechCode,
                                            ownerRole: tech.ownerRole,
                                            summary: tech.summary,
                                            lockVersion: tech.lockVersion,
                                          },
                                        })
                                      }
                                    >
                                      <Pencil size={12} aria-hidden="true" />
                                    </Button>
                                  </div>
                                </td>
                              )}
                            </tr>

                            {hasSubs &&
                              !techCollapsed &&
                              tech.subtechnologies.map((sub: TechTreeSubNodeView) => (
                                <tr
                                  key={`${techKey}/${sub.nodeCode}`}
                                  className="rd-tt-sub-row"
                                  data-tech-subnode={sub.nodeCode}
                                >
                                  <td>
                                    <div className="rd-tt-indent-2">
                                      <span className="rd-tt-sub-name">{sub.displayName}</span>
                                      <span className="rd-eng-mono">{sub.nodeCode}</span>
                                    </div>
                                  </td>
                                  <td>
                                    <div className="rd-tt-badge-wrap">
                                      {sub.statuses.length > 0 ? (
                                        sub.statuses.map((st) => (
                                          <StatusPill key={st} tone={STATUS_TONE[st] ?? 'neutral'}>
                                            {st}
                                          </StatusPill>
                                        ))
                                      ) : (
                                        <span className="rd-eng-card-sub">承接上级状态</span>
                                      )}
                                    </div>
                                  </td>
                                  <td>
                                    <span className="rd-eng-card-sub">—</span>
                                  </td>
                                  <td>
                                    <span className="rd-eng-card-sub">{sub.summary || '—'}</span>
                                  </td>
                                  {canWrite && (
                                    <td>
                                      <Button
                                        size="sm"
                                        variant="ghost"
                                        data-edit-tech-node={sub.nodeCode}
                                        onClick={() =>
                                          openNodeDrawer({
                                            mode: 'node',
                                            nodeKind: 'subtechnology',
                                            domainCode: domain.nodeCode,
                                            parentCode: tech.nodeCode,
                                            existing: {
                                              nodeCode: sub.nodeCode,
                                              displayName: sub.displayName,
                                              statuses: sub.statuses,
                                              trlTechCode: null,
                                              ownerRole: sub.ownerRole,
                                              summary: sub.summary,
                                              lockVersion: sub.lockVersion,
                                            },
                                          })
                                        }
                                      >
                                        <Pencil size={12} aria-hidden="true" />
                                        <span>编辑</span>
                                      </Button>
                                    </td>
                                  )}
                                </tr>
                              ))}
                          </React.Fragment>
                        );
                      })}
                  </React.Fragment>
                );
              })}
            </tbody>
          </Table>
        )}
      </section>

      {/* 7 Technology Platforms Card Grid */}
      <section className="rd-eng-card" data-tech-platforms-section="true">
        <div className="rd-eng-card-head">
          <div>
            <h2 className="rd-eng-card-title">技术平台（{filteredPlatforms.length} 个）</h2>
            <p className="rd-eng-card-sub">
              聚合跨领域核心技术并支撑产品线复用的共享技术平台，支持与核心技术及产品主档双向溯源。
            </p>
          </div>
          {canWrite && (
            <Button size="sm" variant="outline" onClick={() => openPlatformDrawer()}>
              <Plus size={13} aria-hidden="true" />
              <span>新增平台</span>
            </Button>
          )}
        </div>

        {filteredPlatforms.length === 0 ? (
          <WorkbenchEmpty message="暂无技术平台记录" />
        ) : (
          <div className="rd-tt-platform-grid">
            {filteredPlatforms.map((plat) => (
              <article
                key={plat.platformCode}
                className="rd-tt-platform-card"
                data-tech-platform-card={plat.platformCode}
              >
                <div className="rd-eng-linked-item-top">
                  <strong className="rd-eng-linked-item-name">{plat.displayName}</strong>
                  <span className="rd-eng-mono">{plat.platformCode}</span>
                </div>
                {plat.technicalScope && (
                  <p className="rd-eng-card-sub" style={{ margin: 0 }}>
                    {plat.technicalScope}
                  </p>
                )}
                <div className="rd-tt-badge-wrap">
                  {plat.technologies.length > 0 ? (
                    plat.technologies.map((techLabel) => (
                      <StatusPill key={techLabel} tone="info">
                        {techLabel}
                      </StatusPill>
                    ))
                  ) : (
                    <StatusPill tone="neutral">暂未绑定核心技术</StatusPill>
                  )}
                </div>
                <div className="rd-eng-linked-item-top">
                  <span className="rd-eng-card-sub">
                    负责角色：{plat.ownerRole} · 关联产品 {plat.productCount}
                  </span>
                  {canWrite && (
                    <Button
                      size="sm"
                      variant="ghost"
                      data-edit-tech-platform={plat.platformCode}
                      onClick={() => openPlatformDrawer(plat)}
                    >
                      <Pencil size={12} aria-hidden="true" />
                      <span>编辑</span>
                    </Button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      {/* Authorized Tech Tree SSOT Maintenance Drawer */}
      {canWrite && drawer && (
        <Overlay
          aria-label="技术树权威数据维护"
          className="rd-eng-drawer-backdrop"
          dismissOnBackdrop
          onRequestClose={() => !drawerBusy && setDrawer(null)}
        >
          <div className="rd-eng-drawer" data-tech-tree-drawer={drawer.mode}>
            <div
              className="cs-sheet-head"
              data-sheet-header-variant="ghost-b"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                paddingBottom: 12,
                borderBottom: '1px solid var(--border, var(--sw-border))',
              }}
            >
              <div
                className="cs-sheet-head-top"
                data-sheet-header-row="controls"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div
                  className="cs-sheet-sub"
                  style={{ fontSize: 12, color: 'var(--muted-foreground, var(--sw-muted-text))' }}
                >
                  {drawer.mode === 'node'
                    ? '技术树节点维护'
                    : drawer.mode === 'platform'
                      ? '技术平台维护'
                      : '技术联动关系维护'}
                </div>
                <div
                  className="cs-sheet-head-controls"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}
                >
                  <button
                    type="button"
                    className="cs-sheet-close-btn"
                    aria-label="关闭抽屉"
                    disabled={drawerBusy}
                    onClick={() => setDrawer(null)}
                    style={{
                      width: 28,
                      height: 28,
                      padding: 0,
                      border: 0,
                      borderRadius: 6,
                      background: 'transparent',
                      color: 'var(--muted-foreground, var(--sw-muted-text))',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer',
                    }}
                  >
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="15" height="15" aria-hidden="true">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                </div>
              </div>
              <h2
                className="cs-sheet-title"
                style={{ margin: 0, width: '100%', fontSize: 16, fontWeight: 600, lineHeight: 1.35 }}
              >
                {drawer.mode === 'node'
                  ? drawer.existing
                    ? '编辑技术树节点'
                    : '新增技术树节点'
                  : drawer.mode === 'platform'
                    ? drawer.existing
                      ? '编辑技术平台'
                      : '新增技术平台'
                    : `管理技术联动关系（${drawer.tech.displayName}）`}
              </h2>
              <p className="rd-eng-card-sub" style={{ margin: 0 }}>
                写入受并发版本校验与事务审计保护，实时同步至技术成熟度与平台货架。
              </p>
            </div>

            {drawerError && (
              <div className="rd-eng-banner" data-tone="danger" role="alert">
                {drawerError}
              </div>
            )}

            {drawer.mode === 'node' && (
              <form className="rd-tt-form" onSubmit={handleNodeSubmit}>
                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">节点层级</span>
                  <RdSelect
                    aria-label="技术节点层级"
                    value={nodeKindInput}
                    disabled={Boolean(drawer.existing)}
                    onValueChange={(next) => {
                      setNodeKindInput(next as TechTreeNodeKind);
                      setNodeParentInput('');
                    }}
                    options={[
                      { value: 'domain', label: '技术领域（Domain）' },
                      { value: 'technology', label: '核心技术（Technology）' },
                      { value: 'subtechnology', label: '子技术（Sub-technology）' },
                    ]}
                  />
                </label>

                {nodeKindInput !== 'domain' && (
                  <label className="rd-eng-field">
                    <span className="rd-eng-field-label">所属技术领域 *</span>
                    <RdSelect
                      aria-label="所属技术领域"
                      value={nodeDomainInput}
                      onValueChange={(next) => {
                        setNodeDomainInput(next);
                        setNodeParentInput('');
                      }}
                      options={[
                        { value: '', label: '请选择技术领域' },
                        ...domains.map((d) => ({
                          value: d.nodeCode,
                          label: `${d.displayName} (${d.nodeCode})`,
                        })),
                      ]}
                    />
                  </label>
                )}

                {nodeKindInput === 'subtechnology' && (
                  <label className="rd-eng-field">
                    <span className="rd-eng-field-label">所属核心技术 *</span>
                    <RdSelect
                      aria-label="所属核心技术"
                      required
                      value={nodeParentInput}
                      onValueChange={setNodeParentInput}
                      options={[
                        { value: '', label: parentTechnologies.length ? '请选择核心技术' : '请先在该领域新增核心技术' },
                        ...parentTechnologies.map((tech) => ({
                          value: tech.nodeCode,
                          label: `${tech.displayName} (${tech.nodeCode})`,
                        })),
                      ]}
                    />
                  </label>
                )}

                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">节点编码 *</span>
                  <input
                    className="rd-tt-input"
                    aria-label="技术节点编码"
                    placeholder="例如 T-BEAMFORMING"
                    value={nodeCodeInput}
                    onChange={(e) => setNodeCodeInput(e.target.value)}
                    disabled={Boolean(drawer.existing)}
                    required
                  />
                </label>

                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">节点名称 *</span>
                  <input
                    className="rd-tt-input"
                    aria-label="技术节点名称"
                    placeholder="例如 声学波束成形算法"
                    value={nodeNameInput}
                    onChange={(e) => setNodeNameInput(e.target.value)}
                    required
                  />
                </label>

                {nodeKindInput !== 'domain' && (
                  <div className="rd-eng-field">
                    <span className="rd-eng-field-label">掌握状态（可多选）</span>
                    <div className="rd-tt-badge-wrap">
                      {TECH_TREE_STATUSES.map((st) => {
                        const active = nodeStatusesInput.includes(st);
                        return (
                          <Button
                            key={st}
                            type="button"
                            size="sm"
                            variant={active ? 'default' : 'outline'}
                            aria-pressed={active}
                            onClick={() => toggleStatusChoice(st)}
                          >
                            {st}
                          </Button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {nodeKindInput === 'technology' && (
                  <label className="rd-eng-field">
                    <span className="rd-eng-field-label">关联 TRL 技术编码（可选）</span>
                    <input
                      className="rd-tt-input"
                      aria-label="关联 TRL 技术编码"
                      placeholder="例如 TRL-TECH-001"
                      value={nodeTrlCodeInput}
                      onChange={(e) => setNodeTrlCodeInput(e.target.value)}
                    />
                  </label>
                )}

                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">负责角色</span>
                  <input
                    className="rd-tt-input"
                    aria-label="技术负责角色"
                    value={nodeOwnerInput}
                    onChange={(e) => setNodeOwnerInput(e.target.value)}
                  />
                </label>

                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">技术说明</span>
                  <textarea
                    className="rd-tt-textarea"
                    aria-label="技术说明"
                    value={nodeSummaryInput}
                    onChange={(e) => setNodeSummaryInput(e.target.value)}
                  />
                </label>

                <div className="rd-tt-form-actions">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={drawerBusy}
                    onClick={() => setDrawer(null)}
                  >
                    取消
                  </Button>
                  <Button type="submit" disabled={drawerBusy} data-submit-tech-node="true">
                    {drawerBusy ? '保存中…' : '保存节点'}
                  </Button>
                </div>
              </form>
            )}

            {drawer.mode === 'platform' && (
              <form className="rd-tt-form" onSubmit={handlePlatformSubmit}>
                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">平台编码 *</span>
                  <input
                    className="rd-tt-input"
                    aria-label="技术平台编码"
                    placeholder="例如 PLAT-ACOUSTIC-DSP"
                    value={platCodeInput}
                    onChange={(e) => setPlatCodeInput(e.target.value)}
                    disabled={Boolean(drawer.existing)}
                    required
                  />
                </label>
                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">平台名称 *</span>
                  <input
                    className="rd-tt-input"
                    aria-label="技术平台名称"
                    placeholder="例如 高速声学阵列信号处理平台"
                    value={platNameInput}
                    onChange={(e) => setPlatNameInput(e.target.value)}
                    required
                  />
                </label>
                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">技术覆盖范围</span>
                  <textarea
                    className="rd-tt-textarea"
                    aria-label="技术平台范围"
                    value={platScopeInput}
                    onChange={(e) => setPlatScopeInput(e.target.value)}
                  />
                </label>
                <label className="rd-eng-field">
                  <span className="rd-eng-field-label">负责角色</span>
                  <input
                    className="rd-tt-input"
                    aria-label="平台负责角色"
                    value={platOwnerInput}
                    onChange={(e) => setPlatOwnerInput(e.target.value)}
                  />
                </label>
                <div className="rd-tt-form-actions">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={drawerBusy}
                    onClick={() => setDrawer(null)}
                  >
                    取消
                  </Button>
                  <Button type="submit" disabled={drawerBusy} data-submit-tech-platform="true">
                    {drawerBusy ? '保存中…' : '保存平台'}
                  </Button>
                </div>
              </form>
            )}

            {drawer.mode === 'links' && (
              <div className="rd-tt-form">
                <div className="rd-eng-field">
                  <span className="rd-eng-field-label">已绑定 CBB 料号</span>
                  {drawer.tech.cbbLinks.length === 0 ? (
                    <span className="rd-eng-card-sub">暂无绑定 CBB</span>
                  ) : (
                    <div className="rd-tt-badge-wrap">
                      {drawer.tech.cbbLinks.map((cbb) => (
                        <Button
                          key={cbb.sapCode}
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={drawerBusy}
                          onClick={() =>
                            void handleRemoveLink('tech_cbb', drawer.tech.nodeCode, cbb.sapCode)
                          }
                        >
                          <span>{cbb.sapCode}</span>
                          <Trash2 size={12} aria-hidden="true" />
                        </Button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="rd-eng-field">
                  <span className="rd-eng-field-label">已关联产品编码</span>
                  {drawer.tech.linkedProducts.length === 0 ? (
                    <span className="rd-eng-card-sub">暂无关联产品</span>
                  ) : (
                    <div className="rd-tt-badge-wrap">
                      {drawer.tech.linkedProducts.map((pc) => (
                        <Button
                          key={pc}
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={drawerBusy}
                          onClick={() =>
                            void handleRemoveLink('tech_product', drawer.tech.nodeCode, pc)
                          }
                        >
                          <span>{pc}</span>
                          <Trash2 size={12} aria-hidden="true" />
                        </Button>
                      ))}
                    </div>
                  )}
                </div>

                <form className="rd-tt-form" onSubmit={handleAddLink}>
                  <label className="rd-eng-field">
                    <span className="rd-eng-field-label">新增关联类型</span>
                    <RdSelect
                      aria-label="关联类型"
                      value={linkTypeInput}
                      onValueChange={(next) => setLinkTypeInput(next as TechTreeLinkType)}
                      options={[
                        { value: 'tech_cbb', label: '绑定 CBB 货架料号（tech_cbb）' },
                        { value: 'tech_product', label: '关联产品主档编码（tech_product）' },
                        { value: 'platform_tech', label: '归属技术平台编码（platform_tech）' },
                      ]}
                    />
                  </label>
                  <label className="rd-eng-field">
                    <span className="rd-eng-field-label">目标编码 *</span>
                    <input
                      className="rd-tt-input"
                      aria-label="关联目标编码"
                      placeholder={
                        linkTypeInput === 'tech_cbb'
                          ? '例如 20010088'
                          : linkTypeInput === 'tech_product'
                            ? '例如 PRD-IM-01'
                            : '例如 PLAT-01'
                      }
                      value={linkTargetInput}
                      onChange={(e) => setLinkTargetInput(e.target.value)}
                      required
                    />
                  </label>
                  <label className="rd-eng-field">
                    <span className="rd-eng-field-label">备注（可选）</span>
                    <input
                      className="rd-tt-input"
                      aria-label="关联备注"
                      value={linkNoteInput}
                      onChange={(e) => setLinkNoteInput(e.target.value)}
                    />
                  </label>
                  <div className="rd-tt-form-actions">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={drawerBusy}
                      onClick={() => setDrawer(null)}
                    >
                      关闭
                    </Button>
                    <Button type="submit" disabled={drawerBusy} data-submit-tech-link="true">
                      {drawerBusy ? '提交中…' : '添加关联'}
                    </Button>
                  </div>
                </form>
              </div>
            )}
          </div>
        </Overlay>
      )}
    </div>
  );
};
