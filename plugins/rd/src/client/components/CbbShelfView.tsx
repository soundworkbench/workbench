import {
  Checkbox,
  Table,
  WorkbenchDataTableToolbar,
  WorkbenchFacetedFilter,
} from '@soundworkbench/workbench-kit/patterns';
import { errorText } from '../api/feedback';
import { injectPlmUiStyles } from '../plm/plm-ui.theme';

injectPlmUiStyles();
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { WorkbenchPage } from './WorkbenchPage';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CbbShelfItem, CbbShelfResponse } from '../../shared/types';
import { fetchCbbShelf } from '../api/workbenchApi';
import { CbbTagActionModal, type CbbTagCandidateItem } from '../draft-ebom/index';
import type { PlmDrawerPayload } from '../plm/PlmDetailContent';

export function isTaggableSapCbbItem(item: CbbShelfItem): boolean {
  const code = (item.sapCode ?? '').trim();
  if (!code) return false;
  // Pure standalone Planning Center CBB assets (not yet anchored to a real rd_plm_parts row)
  // must NOT be tagged as SAP materials or they will trigger 404 PART_NOT_FOUND.
  if (
    item.id.startsWith('plan:') ||
    item.dataSource === '规划中心 CBB' ||
    item.category === 'planning_cbb'
  ) {
    return false;
  }
  return true;
}

function toCbbTagCandidate(item: CbbShelfItem): CbbTagCandidateItem {
  return {
    sapCode: item.sapCode,
    name: item.name,
    productType: item.productType,
    distinctFinishedCount: item.distinctFinishedCount,
    linkedPlatforms: item.linkedPlatforms,
  };
}

export type CbbFilterKey = 'ALL' | 'struct_HALB' | 'pcba_semi_HAWA_ROH' | 'planning_cbb';

const CBB_FILTER_OPTIONS: Array<{ key: CbbFilterKey; label: string }> = [
  { key: 'ALL', label: '全部' },
  { key: 'struct_HALB', label: '核心结构/声学件' },
  { key: 'pcba_semi_HAWA_ROH', label: '核心 PCBA / 半成品' },
  { key: 'planning_cbb', label: '规划中心 CBB' },
];

const CBB_PRODUCT_TYPE_LABELS: Record<string, string> = {
  FERT: '成品',
  HALB: '自制半成品',
  HAWA: '外购组件',
  ROH: '原料器件',
};

function cleanCbbCategoryLabel(label?: string): string {
  if (!label) return '—';
  const cleaned = label.replace(/\s*\((?:HALB|HAWA\/ROH|HAWA|ROH)\)\s*/gi, '').trim();
  return cleaned || label;
}

function formatCbbProductType(productType?: string): string {
  if (!productType) return '—';
  return CBB_PRODUCT_TYPE_LABELS[productType.trim().toUpperCase()] ?? productType;
}

export interface CbbShelfViewProps {
  scrolled?: boolean;
  inset?: boolean;
  embedded?: boolean;
  onToggleMobileNav?: () => void;
  onOpenDrawer: (payload: PlmDrawerPayload | null, immediate?: boolean) => void;
  onJumpToBom: (sapCode: string, label?: string, plant?: string) => void;
  onToast?: (msg: string) => void;
}

function preferredDotClass(status: CbbShelfItem['preferredStatus']): string {
  if (status === '核心平台件') return 'rd-dot rd-dot--brand';
  if (status === '高频复用件') return 'rd-dot rd-dot--success';
  if (status === '规划资产') return 'rd-dot rd-dot--info';
  return 'rd-dot rd-dot--neutral';
}

export function CbbShelfView({
  scrolled = false,
  inset,
  embedded = false,
  onToggleMobileNav,
  onOpenDrawer,
  onJumpToBom,
  onToast,
}: CbbShelfViewProps) {
  const swrScopeKey = useSwrScopeKey();
  const initialCached = getCached<CbbShelfResponse>(swrScopeKey, 'eng:cbb-shelf');
  const [data, setData] = useState<CbbShelfResponse | null>(initialCached ?? null);
  const [loading, setLoading] = useState<boolean>(!initialCached);
  const hasDataRef = useRef(Boolean(initialCached));
  hasDataRef.current = Boolean(data);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [filterKey, setFilterKey] = useState<CbbFilterKey>('ALL');
  const [query, setQuery] = useState<string>('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checkedSapCodes, setCheckedSapCodes] = useState<Set<string>>(() => new Set());
  const [tagModalItems, setTagModalItems] = useState<CbbTagCandidateItem[] | null>(null);

  const loadShelf = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) {
        setRefreshing(true);
      } else if (!hasDataRef.current) {
        setLoading(true);
      }
      setErrorMsg(null);
      try {
        const res = await swrFetch(
          swrScopeKey,
          'eng:cbb-shelf',
          ({ forceRefresh: isForce }) => fetchCbbShelf(isForce),
          { forceRefresh },
        );
        setData(res);
        if (forceRefresh) {
          onToast?.(`已刷新 CBB 货架数据（共 ${res.summary.totalModules} 项复用模组）`);
        }
      } catch (err) {
        setErrorMsg(errorText(err, 'CBB 货架数据加载失败'));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [onToast, swrScopeKey],
  );

  useEffect(() => {
    void loadShelf(false);
  }, [loadShelf]);

  const filteredItems = useMemo(() => {
    const items = data?.items ?? [];
    const q = query.trim().toLowerCase();
    return items.filter((item) => {
      if (filterKey === 'struct_HALB' && item.category !== 'struct_HALB') return false;
      if (filterKey === 'pcba_semi_HAWA_ROH' && item.category !== 'pcba_semi_HAWA_ROH') {
        return false;
      }
      if (
        filterKey === 'planning_cbb' &&
        !item.inPlanningCatalog &&
        item.category !== 'planning_cbb'
      ) {
        return false;
      }
      if (q) {
        const parentsText = item.sampleParents.map((p) => `${p.sapCode} ${p.name}`).join(' ');
        const hay =
          `${item.sapCode} ${item.name} ${item.productType} ${item.planningCbbId ?? ''} ${item.categoryLabel} ${item.note ?? ''} ${parentsText}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, filterKey, query]);

  const openTagModalForItems = useCallback((items: CbbShelfItem[]) => {
    const valid = items.filter(isTaggableSapCbbItem).map(toCbbTagCandidate);
    if (valid.length === 0) {
      onToast?.('纯规划资产尚未绑定 SAP 物料，仅支持对已锚定 SAP 料号的 CBB 模组执行认领回标');
      return;
    }
    setTagModalItems(valid);
  }, [onToast]);

  const toggleCheckedSap = useCallback((sapCode: string) => {
    setCheckedSapCodes((prev) => {
      const next = new Set(prev);
      if (next.has(sapCode)) next.delete(sapCode);
      else next.add(sapCode);
      return next;
    });
  }, []);

  const taggableFilteredItems = useMemo(
    () => filteredItems.filter(isTaggableSapCbbItem),
    [filteredItems],
  );

  const allFilteredChecked =
    taggableFilteredItems.length > 0 &&
    taggableFilteredItems.every((it) => checkedSapCodes.has(it.sapCode));

  const toggleCheckAllFiltered = useCallback(() => {
    if (allFilteredChecked) {
      setCheckedSapCodes(new Set());
    } else {
      setCheckedSapCodes(new Set(taggableFilteredItems.map((it) => it.sapCode)));
    }
  }, [allFilteredChecked, taggableFilteredItems]);

  const openDetailDrawer = useCallback(
    (item: CbbShelfItem) => {
      setSelectedId(item.id);
      onOpenDrawer({
        swapKey: `cbb:${item.id}`,
        title: item.name,
        subtitle: `${item.sapCode} · ${cleanCbbCategoryLabel(item.categoryLabel)} · ${item.dataSource}`,
        body: (
          <div className="plm-drawer-stack" data-cbb-detail={item.sapCode}>
            <div className="cs-node-row">
              <div className="cs-node-head">
                <span className="cs-node-name">CBB 模组属性</span>
                <span className="rd-status-pill">
                  <i className={preferredDotClass(item.preferredStatus)} aria-hidden="true" />
                  {item.preferredStatus}
                </span>
              </div>
              <div className="cs-deliv-row">
                <span className="plm-muted">SAP 料号</span>
                <strong className="plm-code">{item.sapCode}</strong>
              </div>
              <div className="cs-deliv-row">
                <span className="plm-muted">物料类型 / 分类</span>
                <span>
                  {formatCbbProductType(item.productType)} · {cleanCbbCategoryLabel(item.categoryLabel)}
                </span>
              </div>
              <div className="cs-deliv-row">
                <span className="plm-muted">数据来源</span>
                <span>{item.dataSource}</span>
              </div>
              <div className="cs-deliv-row">
                <span className="plm-muted">示例复用统计</span>
                <strong>
                  复用 {item.distinctFinishedCount} 款成品 · 涉及 {item.distinctBomCount} 个 BOM
                </strong>
              </div>
              {item.planningCbbId && (
                <div className="cs-deliv-row">
                  <span className="plm-muted">规划中心资产编号</span>
                  <span className="plm-code">
                    {item.planningCbbId}
                    {item.planningStatus ? `（${item.planningStatus}）` : ''}
                  </span>
                </div>
              )}
              {item.linkedPlatforms && item.linkedPlatforms.length > 0 && (
                <div className="cs-deliv-row">
                  <span className="plm-muted">关联硬件平台</span>
                  <span>{item.linkedPlatforms.join('、')}</span>
                </div>
              )}
              {item.note && (
                <div className="cs-node-meta" style={{ marginTop: 6 }}>
                  {item.note}
                </div>
              )}
            </div>

            <div className="cs-node-row">
              <div className="cs-node-head">
                <span className="cs-node-name">
                  复用成品清单（前 {item.sampleParents.length} 款 / 共{' '}
                  {item.distinctFinishedCount} 款）
                </span>
              </div>
              {item.sampleParents.length === 0 ? (
                <div className="cs-node-meta">
                  暂无直接关联的成品 BOM 记录（可能为规划中心预置资产或尚未展开至顶层成品）。
                </div>
              ) : (
                <div className="plm-compact-list">
                  {item.sampleParents.map((parent) => (
                    <div className="plm-compact-row" key={parent.sapCode}>
                      <div className="plm-compact-main">
                        <div className="plm-compact-title">
                          <span className="plm-code">{parent.sapCode}</span>
                          <span>{parent.name}</span>
                        </div>
                        {parent.plant && (
                          <div className="plm-compact-sub">工厂 {parent.plant}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="cs-btn cs-btn--secondary plm-btn-xs"
                        data-cbb-jump-ebom={parent.sapCode}
                        onClick={() => {
                          onOpenDrawer(null, true);
                          onJumpToBom(parent.sapCode, parent.name, parent.plant);
                        }}
                      >
                        查看 EBOM ↗
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ),
        footer: (
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            {isTaggableSapCbbItem(item) ? (
              <button
                type="button"
                className="cs-btn cs-btn--secondary"
                data-cbb-drawer-tag-btn={item.sapCode}
                onClick={() => openTagModalForItems([item])}
              >
                认领打标
              </button>
            ) : (
              <span className="plm-muted" style={{ fontSize: 12 }}>
                纯规划资产尚未绑定 SAP 物料
              </span>
            )}
            {item.sampleParents.length > 0 && (
              <button
                type="button"
                className="cs-btn cs-btn--primary"
                onClick={() => {
                  const first = item.sampleParents[0]!;
                  onOpenDrawer(null, true);
                  onJumpToBom(first.sapCode, first.name, first.plant);
                }}
              >
                打开代表成品 EBOM ↗
              </button>
            )}
          </div>
        ),
      });
    },
    [onJumpToBom, onOpenDrawer, openTagModalForItems],
  );

  const summary = data?.summary;
  const headerActions = (
    <>
      <button
        type="button"
        className="cs-btn cs-btn--secondary"
        id="btnBatchTagCbb"
        data-cbb-batch-tag-btn="true"
        disabled={loading || taggableFilteredItems.length === 0}
        onClick={() => {
          const selected = taggableFilteredItems.filter((it) =>
            checkedSapCodes.has(it.sapCode),
          );
          openTagModalForItems(selected.length > 0 ? selected : taggableFilteredItems.slice(0, 50));
        }}
      >
        {checkedSapCodes.size > 0
          ? `批量认领打标 (${checkedSapCodes.size})`
          : '认领打标 / 导出 JSON'}
      </button>
      <button
        type="button"
        className="cs-btn cs-btn--secondary"
        id="btnRefreshCbbShelf"
        disabled={refreshing || loading}
        onClick={() => void loadShelf(true)}
      >
        {refreshing ? '刷新穿透中…' : '刷新穿透'}
      </button>
    </>
  );

  const categoryFilterOptions = useMemo(
    () => CBB_FILTER_OPTIONS.filter((opt) => opt.key !== 'ALL').map((opt) => ({
      value: opt.key,
      label: opt.label,
    })),
    [],
  );

  const body = (
    <>
      {errorMsg && (
        <div className="plm-error-bar" role="alert">
          <span>CBB 货架加载失败：{errorMsg}</span>
          <button
            type="button"
            className="cs-btn cs-btn--secondary plm-btn-sm"
            onClick={() => void loadShelf(true)}
          >
            重试
          </button>
        </div>
      )}

      {/* Top KPI Summary Strip (uniform 1px borders, zero colored left-border bars) */}
      <section className="rd-kpi-strip" aria-label="CBB 复用概览">
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">已发现 CBB 模组</span>
          <strong className="rd-kpi-val">{summary?.totalModules ?? 0}</strong>
          <span className="rd-kpi-sub">
            结构件 {summary?.structHalbCount ?? 0} · PCBA/半成品 {summary?.pcbaSemiCount ?? 0}
          </span>
        </div>
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">跨成品复用件</span>
          <strong className="rd-kpi-val">{summary?.crossProductReusedCount ?? 0}</strong>
          <span className="rd-kpi-sub">同时被 ≥2 款成品引用</span>
        </div>
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">规划中心已纳管 CBB</span>
          <strong className="rd-kpi-val">{summary?.planningCbbCount ?? 0}</strong>
          <span className="rd-kpi-sub">自动按 CBB-SAP 料号双源融合</span>
        </div>
        <div className="rd-kpi-card">
          <span className="rd-kpi-label">头部复用硬件平台</span>
          <div className="rd-kpi-chips">
            {(summary?.topPlatforms ?? []).slice(0, 3).map((tp) => (
              <span key={tp.sapCode} className="rd-mini-chip" title={tp.name}>
                <span className="plm-code">{tp.sapCode}</span>
                <span>({tp.distinctFinishedCount})</span>
              </span>
            ))}
            {(!summary?.topPlatforms || summary.topPlatforms.length === 0) && (
              <span className="rd-kpi-sub">等待 SAP BOM 实时数据</span>
            )}
          </div>
        </div>
      </section>

      <section className="cs-sheet-panel cs-enter" data-cbb-panel="true">
        <WorkbenchDataTableToolbar
          search={{
            id: 'cbbSearch',
            placeholder: '搜索 SAP 料号、模块名或适用成品…',
            'aria-label': '搜索 CBB 货架',
            value: query,
            onChange: (e) => setQuery(e.target.value),
          }}
          filters={
            <WorkbenchFacetedFilter
              title="CBB 分类"
              options={categoryFilterOptions}
              value={filterKey === 'ALL' ? [] : [filterKey]}
              onChange={(next) =>
                setFilterKey((next[next.length - 1] ?? 'ALL') as CbbFilterKey)
              }
            />
          }
          actions={embedded ? headerActions : undefined}
          onReset={
            filterKey !== 'ALL' || query.trim()
              ? () => {
                  setFilterKey('ALL');
                  setQuery('');
                }
              : undefined
          }
        />

          <Table className="cs-table" data-cbb-table="true">
            <thead>
              <tr>
                <th style={{ width: 34, textAlign: 'center' }}>
                  <Checkbox
                    aria-label="全选当前筛选 CBB 物料"
                    data-cbb-select-all="true"
                    checked={allFilteredChecked}
                    onCheckedChange={toggleCheckAllFiltered}
                  />
                </th>
                <th>SAP 料号</th>
                <th>模块名称</th>
                <th>分类</th>
                <th>来源</th>
                <th>复用成品数</th>
                <th>涉及 BOM 数</th>
                <th>优选状态</th>
                <th style={{ width: 92 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading && !data ? (
                <tr>
                  <td colSpan={9} className="plm-empty">
                    正在穿透计算 SAP BOM 硬件复用模组…
                  </td>
                </tr>
              ) : filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={9} className="plm-empty">
                    {(data?.items.length ?? 0) === 0
                      ? '暂无示例 CBB 复用模组数据，请确认 SAP BOM 已完成同步'
                      : '当前筛选条件下暂无匹配的 CBB 模组'}
                  </td>
                </tr>
              ) : (
                filteredItems.map((item) => {
                  const isSelected = selectedId === item.id;
                  const isTaggable = isTaggableSapCbbItem(item);
                  const isChecked = isTaggable && checkedSapCodes.has(item.sapCode);
                  const unanchoredHint = '纯规划资产尚未绑定 SAP 物料，暂不支持回标';
                  return (
                    <tr
                      key={item.id}
                      className={`is-click ${isSelected ? 'plm-row-selected' : ''}`}
                      data-cbb-row={item.sapCode}
                      onClick={() => openDetailDrawer(item)}
                    >
                      <td
                        style={{ textAlign: 'center' }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Checkbox
                          aria-label={`选择 ${item.sapCode}`}
                          data-cbb-check={item.sapCode}
                          checked={isChecked}
                          disabled={!isTaggable}
                          title={isTaggable ? undefined : unanchoredHint}
                          onCheckedChange={() => {
                            if (isTaggable) toggleCheckedSap(item.sapCode);
                          }}
                        />
                      </td>
                      <td>
                        <span className="plm-code">{item.sapCode}</span>
                        {item.planningCbbId && (
                          <small className="plm-muted" style={{ display: 'block', fontSize: 11 }}>
                            {item.planningCbbId}
                          </small>
                        )}
                      </td>
                      <td>
                        <strong className="plm-part-name" title={item.name}>
                          {item.name}
                        </strong>
                        {item.sampleParents.length > 0 && (
                          <small className="plm-muted" style={{ display: 'block', marginTop: 2 }}>
                            代表成品：{item.sampleParents.slice(0, 3).map((p) => p.sapCode).join('、')}
                            {item.distinctFinishedCount > 3 ? ` 等 ${item.distinctFinishedCount} 款` : ''}
                          </small>
                        )}
                      </td>
                      <td className="rd-col-nowrap">{cleanCbbCategoryLabel(item.categoryLabel)}</td>
                      <td className="rd-col-nowrap"><span className="plm-muted">{item.dataSource}</span></td>
                      <td className="plm-qty">
                        <strong>{item.distinctFinishedCount}</strong>
                      </td>
                      <td className="plm-qty">{item.distinctBomCount}</td>
                      <td>
                        <span className="rd-status-pill">
                          <i className={preferredDotClass(item.preferredStatus)} aria-hidden="true" />
                          {item.preferredStatus}
                        </span>
                      </td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          className="cs-btn cs-btn--secondary plm-btn-xs"
                          data-cbb-row-tag={item.sapCode}
                          disabled={!isTaggable}
                          title={isTaggable ? '认领并回标 SAP 物料复用等级' : unanchoredHint}
                          onClick={() => openTagModalForItems([item])}
                        >
                          {isTaggable ? '认领打标' : '待绑料号'}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </Table>
        </section>

        <CbbTagActionModal
          open={tagModalItems !== null && tagModalItems.length > 0}
          items={tagModalItems ?? []}
          onClose={() => setTagModalItems(null)}
          onTagged={() => {
            setCheckedSapCodes(new Set());
            invalidateSwr('eng:cbb-shelf');
            onToast?.('已完成 CBB 物料认领与复用等级回标');
            void loadShelf(true);
          }}
          onExported={(payload) => {
            onToast?.(`已导出标准规划 CBB 目录 JSON（共 ${payload.totalCount} 项）`);
          }}
        />
    </>
  );

  if (embedded) {
    return (
      <div className="rd-module-root" data-cbb-shelf="true">
        {body}
      </div>
    );
  }

  return (
    <div className="rd-module-root" data-cbb-shelf="true">
      <WorkbenchPage
        inset={inset}
        scrolled={scrolled}
        onToggleMobileNav={onToggleMobileNav}
        group="规划"
        title="CBB 货架"
        actions={headerActions}
      >
        {body}
      </WorkbenchPage>
    </div>
  );
}
