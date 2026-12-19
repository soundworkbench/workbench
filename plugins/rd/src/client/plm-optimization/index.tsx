import React, { useEffect, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Alert, Button, EmptyState, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
  WorkbenchDataCard, WorkbenchFacetFilterBar, WorkbenchPagination, type WorkbenchColumn,
} from '@soundworkbench/workbench-kit/patterns';
import { hasFinancialViewRole } from '../../shared/access-control/types';
import { RD_PART_MASTER_EDIT_ROLES } from '../../shared/part-master';
import { BOM_SUBSTITUTE_WRITE_ROLES } from '../../shared/bom-substitute';
import { useWorkbenchCapabilities, useWorkbenchRoleAccess } from '../access-control/AccessControlContext';
import { errorText } from '../api/feedback';
import { requestAction } from '../api/workbenchApi';
import { Overlay } from '../ui/Overlay';
import { useViewer } from '../viewer';

type Props = { mode: 'normalization' | 'deadstock'; client?: APIClientLike | null };
type Member = { sap_code: string; name: string; decision?: 'Preferred' | 'NRND'; lifecycle: string };
type Cluster = { cluster_key: string; category: string; spec: string; members: Member[]; version: string };
type Stock = {
  sap_code: string; name: string; aging_days: number | null; bom_usage_count: number;
  total_stock_qty: string; unrestricted_qty: string; quality_qty: string; lock_version: number;
  unit_cost?: string; stock_value?: string; currency?: string;
};
type Target = {
  bom_row_id: string; component: string; name: string; parent: string; plant: string;
  qty: number; version: string; savings?: string; currency?: string; lock_version: number;
};
type Summary = {
  total: number; aged180: number; aged365: number; zeroBom: number; canViewFinancials: boolean;
  valuations?: { currency: string; totalDeadstockValue: number; substitutableValue: number }[];
};
type List<T> = { items: T[]; total: number; canViewFinancials: boolean };
const pageSize = 20;
const DECISION_LABELS: Record<string, string> = {
  Preferred: '优选',
  NRND: '慎用',
};
const LIFECYCLE_LABELS: Record<string, string> = {
  Active: '在用',
  NRND: '慎用',
  Obsolete: '已停产',
  LastTimeBuy: '末次采购',
};
const formatDecision = (decision?: string) => (decision ? (DECISION_LABELS[decision] ?? decision) : '');
const formatLifecycle = (lifecycle: string) => LIFECYCLE_LABELS[lifecycle] ?? lifecycle;
const money = (value?: string | number, currency?: string, maxFractionDigits = 2) => {
  if (value == null || !currency) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';
  return currency + ' ' + num.toLocaleString('zh-CN', { maximumFractionDigits: maxFractionDigits });
};

function useData<T>(client: Props['client'], action: string, params: Record<string, unknown>, revision: number) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const query = JSON.stringify(params);
  useEffect(() => {
    if (!action) return;
    const controller = new AbortController();
    setError('');
    setData(undefined);
    requestAction<T>({ client, action, params: JSON.parse(query), signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setData(result.data); })
      .catch(e => { if (!controller.signal.aborted) setError(errorText(e)); });
    return () => controller.abort();
  }, [action, query, client, revision]);
  return { data, error, loading: !data && !error };
}

function Pager({ total, page, change }: { total: number; page: number; change: (page: number) => void }) {
  return <WorkbenchPagination label="物料分页" previous="上一页" next="下一页" alwaysShow
    pageSize={pageSize} total={total} offset={(page-1)*pageSize}
    nextOffset={page*pageSize < total ? page*pageSize : null} onChange={offset => change(offset/pageSize+1)} />;
}

function GovernanceDrawer({ row, client, financial, close, saved }: {
  row: Cluster | Stock; client: Props['client']; financial: boolean; close: () => void; saved: () => void;
}) {
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [page,setPage] = useState(1);
  const [selection,select] = useState('');
  const stock = 'sap_code' in row;
  const edit = useWorkbenchRoleAccess(stock ? BOM_SUBSTITUTE_WRITE_ROLES : RD_PART_MASTER_EDIT_ROLES);
  const targets = useData<List<Target>>(client,stock ? 'plmDeadstockList' : '',
    { sap_code:stock ? row.sap_code : undefined,page,pageSize },0);
  const target = targets.data?.items.find(item => item.bom_row_id === selection);
  const title = stock ? 'BOM 替代' : '归一优选';
  const drawerSubtitle = stock ? `${row.sap_code} · 呆滞库存替代` : `${row.category} · 器件归一优选`;
  const drawerHeading = stock ? `${row.name || row.sap_code}` : row.spec;
  async function submit() {
    if (!edit || busy || !selection || (stock && !target)) return;
    setBusy(true);
    setError('');
    try {
      await requestAction({client, method:'POST',action:stock ? 'plmDeadstockSubstitute' : 'plmNormalizationApply',
        data:stock ? { sap_code:row.sap_code,bom_row_id:selection,version:target?.version,expected_lock_version:row.lock_version }
          : { cluster_key:row.cluster_key,version:row.version,preferred_sap_code:selection } });
      saved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return <Overlay drawer aria-label={title} onRequestClose={close} canClose={() => !busy}
    style={{position:'fixed',inset:0,display:'flex',justifyContent:'flex-end',background:'var(--sw-scrim, rgb(0 0 0 / 35%))'}}>
    <section style={{width:'min(580px,100%)',display:'flex',flexDirection:'column',overflow:'hidden',background:'var(--sw-surface)',color:'var(--sw-text)'}}>
      <header
        className="cs-sheet-head"
        data-sheet-header-variant="ghost-b"
        style={{display:'flex',flexDirection:'column',gap:6,padding:'14px 20px',borderBottom:'1px solid var(--border, var(--sw-border))'}}
      >
        <div
          className="cs-sheet-head-top"
          data-sheet-header-row="controls"
          style={{display:'flex',alignItems:'center',justifyContent:'space-between',gap:12}}
        >
          <div className="cs-sheet-sub" title={drawerSubtitle} style={{fontSize:12,color:'var(--muted-foreground, var(--sw-muted-text))'}}>
            {drawerSubtitle}
          </div>
          <div className="cs-sheet-head-controls" style={{display:'inline-flex',alignItems:'center',gap:6,flexShrink:0}}>
            <button
              type="button"
              className="cs-sheet-close-btn"
              aria-label="关闭"
              disabled={busy}
              onClick={close}
              style={{width:28,height:28,padding:0,border:0,borderRadius:6,background:'transparent',color:'var(--muted-foreground, var(--sw-muted-text))',display:'inline-flex',alignItems:'center',justifyContent:'center',cursor:'pointer'}}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="15" height="15" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
        <h2 className="cs-sheet-title" style={{margin:0,width:'100%',fontSize:16,fontWeight:600,lineHeight:1.35}}>
          {drawerHeading}
        </h2>
      </header>
      <div style={{flex:1,overflow:'auto',padding:'16px 20px'}}>
      {stock ? <>
        <p>{row.sap_code} · {row.name} · 可用 {row.unrestricted_qty}</p>
        <p>选择同规格在用 BOM 行，按 1∶1 建立局部替代关系。SAP 原始清单与库存保持不变。</p>
        {targets.loading && <p role="status">正在核对 BOM…</p>}
        {targets.error && <p role="alert">{targets.error}</p>}
        {targets.data?.items.length === 0 && <p>暂无可替代的在用 BOM 行。</p>}
        {targets.data?.items.map(t => <label key={t.bom_row_id} style={{display:'block',paddingBlock:12}}>
          <input type="radio" name="target" disabled={busy} checked={selection===t.bom_row_id}
            onChange={() => select(t.bom_row_id)} /> {t.parent} / 行 {t.bom_row_id} · {t.component} {t.name}
          <div>工厂 {t.plant || '—'} · 用量 {t.qty}</div>
          {financial && targets.data?.canViewFinancials && <div>预计节省（单套采购） {money(t.savings,t.currency)}</div>}
        </label>)}
        {targets.data && targets.data.total>pageSize && <Pager total={targets.data.total} page={page}
          change={n => { setPage(n); select(''); }} />}
      </> : <>
        <p>{row.category} · {row.spec}</p>
        <p>选中一项作为优选，其余标记为慎用。</p>
        {row.members.map(m => <label key={m.sap_code} style={{display:'block',paddingBlock:12}}>
          <input type="radio" name="preferred" checked={selection===m.sap_code} onChange={() => select(m.sap_code)}
            disabled={busy || ['NRND','Obsolete','LastTimeBuy'].includes(m.lifecycle)} />
          {' '}{m.sap_code} · {m.name} · {formatLifecycle(m.lifecycle)}{m.decision ? ` · ${formatDecision(m.decision)}` : ''}
        </label>)}
      </>}
      {error && <p role="alert">{error}</p>}
      {edit && <Button disabled={busy || !selection || (stock && !target)} onClick={submit}>
        {busy ? '正在保存…' : stock ? '确认替代' : '确认优选'}
      </Button>}
      </div>
    </section>
  </Overlay>;
}

function Panel({ mode,client,canView }: Props & { canView: boolean }) {
  const stock = mode==='deadstock';
  const [query,setQuery] = useState('');
  const [q,setQ] = useState('');
  const facetKey = stock ? 'deadstockScope' : 'decisionStatus';
  const [selectedValues,setSelectedValues] = useState<string[]>([]);
  const [page,setPage] = useState(1);
  const [revision,refresh] = useState(0);
  const [selected,open] = useState<Stock | Cluster>();
  const [message,notify] = useState('');
  const canEdit = useWorkbenchRoleAccess(RD_PART_MASTER_EDIT_ROLES);
  useEffect(() => {
    const timer = window.setTimeout(() => { setQ(query.trim()); setPage(1); },250);
    return () => window.clearTimeout(timer);
  },[query]);
  const summary = useData<Summary>(client,stock ? 'plmOptimizationSummary' : '',{},revision);
  const list = useData<List<Stock> | List<Cluster>>(client,stock ? 'plmDeadstockList' : 'plmNormalizationClusters',
    { page,pageSize,[facetKey]:selectedValues.join(','),q },revision);
  const financial = canView && list.data?.canViewFinancials === true;
  const counts = summary.data;
  const stockColumns: WorkbenchColumn<Stock>[] = [
    { key:'sap_code',header:'SAP 料号',cell:r => <span className="rd-col-nowrap">{r.sap_code}</span> },
    { key:'name',header:'物料名称',cell:r => <div className="rd-cell-clamp-2" title={r.name || undefined}>{r.name || '—'}</div> },
    { key:'age',header:<span className="rd-align-right">库龄</span>,cell:r => <span className="rd-align-right rd-col-nowrap">{r.aging_days == null ? '未知' : r.aging_days+' 天'}</span> },
    { key:'qty',header:<span className="rd-align-right">总库存</span>,cell:r => <span className="rd-align-right rd-col-nowrap">{r.total_stock_qty}</span> },
    { key:'available',header:<span className="rd-align-right">可用库存</span>,cell:r => <span className="rd-align-right rd-col-nowrap">{r.unrestricted_qty}</span> },
    { key:'quality',header:<span className="rd-align-right">质检库存</span>,cell:r => <span className="rd-align-right rd-col-nowrap">{r.quality_qty}</span> },
    { key:'usage',header:<span className="rd-align-right">在用 BOM</span>,cell:r => <span className="rd-align-right rd-col-nowrap">{r.bom_usage_count || '零 BOM'}</span> },
  ];
  if (financial) stockColumns.push(
    { key:'unit_cost',header:<span className="rd-align-right">单位成本</span>,cell:r => <span className="rd-align-right rd-col-nowrap">{money(r.unit_cost,r.currency,6)}</span> },
    { key:'stock_value',header:<span className="rd-align-right">库存金额</span>,cell:r => <span className="rd-align-right rd-col-nowrap">{money(r.stock_value,r.currency)}</span> },
  );
  stockColumns.push({ key:'action',header:'操作',cell:r =>
    <Button size="sm" variant="outline" disabled={Number(r.unrestricted_qty)<=0} onClick={e => { e.stopPropagation(); open(r); }}>BOM 替代</Button> });
  const clusterColumns: WorkbenchColumn<Cluster>[] = [
    { key:'category',header:'类别',cell:r => <span className="rd-col-nowrap">{r.category}</span> },
    { key:'spec',header:'核准规格',cell:r => <div className="rd-cell-clamp-2" title={r.spec}>{r.spec}</div> },
    { key:'members',header:'同规格器件',cell:r => {
      const preview = r.members.slice(0, 3);
      return (
        <div>
          {preview.map(m => {
            const dec = formatDecision(m.decision);
            return (
              <div key={m.sap_code} className="rd-cell-clamp-2" title={`${m.sap_code} · ${m.name}${dec ? ` · ${dec}` : ''}`}>
                {m.sap_code} · {m.name}{dec ? ` · ${dec}` : ''}
              </div>
            );
          })}
          {r.members.length > 3 && <small className="rd-col-nowrap">共 {r.members.length} 个器件</small>}
        </div>
      );
    } },
    { key:'action',header:'操作',cell:r => <Button size="sm" variant="outline" onClick={e => { e.stopPropagation(); open(r); }}>
      {canEdit ? '选择优选料' : '查看详情'}</Button> },
  ];
  const choices = stock ? [['180d','≥ 180 天'],['365d','≥ 365 天'],['zero_bom','零 BOM']]
    : [['pending','待优选'],['preferred','已优选']];
  const reload = () => refresh(n => n+1);
  const renderRowsTable = <T,>(
    label: string,
    rows: T[],
    columns: WorkbenchColumn<T>[],
    rowKey: (row: T) => string,
    empty: string,
    canClickRow: (row: T) => boolean,
    onRowClick: (row: T) => void,
    isRowSelected: (row: T) => boolean,
  ) => (
    <div className="cs-table-wrap">
      <Table className="cs-table" aria-label={label} aria-busy={list.loading}>
        <TableHeader>
          <TableRow>
            {columns.map(col => <TableHead key={col.key} scope="col">{col.header}</TableHead>)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {list.loading ? (
            <TableRow><TableCell colSpan={columns.length}><div role="status" aria-label="正在加载"><Skeleton /><Skeleton /><Skeleton /></div></TableCell></TableRow>
          ) : list.error ? (
            <TableRow><TableCell colSpan={columns.length}><Alert variant="destructive" onRetry={reload}>{list.error}</Alert></TableCell></TableRow>
          ) : rows.length > 0 ? rows.map(row => {
            const clickable = canClickRow(row);
            return (
              <TableRow
                key={rowKey(row)}
                className={clickable ? 'is-click' : undefined}
                data-selected={isRowSelected(row) || undefined}
                style={clickable ? { cursor: 'pointer' } : undefined}
                onClick={clickable ? () => onRowClick(row) : undefined}
              >
                {columns.map(col => <TableCell key={col.key}>{col.cell(row)}</TableCell>)}
              </TableRow>
            );
          }) : (
            <TableRow><TableCell colSpan={columns.length} className="sw-table-empty"><EmptyState title={empty} /></TableCell></TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
  return <WorkbenchDataCard toolbar={<WorkbenchFacetFilterBar
    search={{'aria-label':'搜索物料',placeholder:'搜索料号或名称',maxLength:100,value:query,onChange:e => setQuery(e.target.value)}}
    facets={[{ key:facetKey,title:stock ? '呆滞条件' : '优选状态',options:choices.map(([value,label]) => ({value,label})),
      value:selectedValues, onChange:values => { setSelectedValues(values); setPage(1); } }]}
    onReset={() => { setSelectedValues([]); setQuery(''); setQ(''); setPage(1); }}
    actions={<Button size="sm" variant="outline" onClick={reload}>刷新</Button>}
  />} pagination={<Pager total={list.data?.total ?? 0} page={page} change={setPage} />}
    footerSummary={counts && <span>全部呆滞 {counts.total} · 满 180 天 {counts.aged180} · 满 365 天 {counts.aged365} · 零 BOM {counts.zeroBom}
      {financial && counts.canViewFinancials && counts.valuations?.map(v => <div key={v.currency}>
        呆滞总额 {money(v.totalDeadstockValue,v.currency)} · 可替代金额 {money(v.substitutableValue,v.currency)}
      </div>)}
    </span>}>
    {message && <p role="status">{message}</p>}
    {summary.error && <p role="alert">{summary.error}</p>}
    {stock
      ? renderRowsTable<Stock>(
        '呆滞库存',
        (list.data as List<Stock>)?.items ?? [],
        stockColumns,
        r => r.sap_code,
        '未找到符合条件的呆滞库存',
        r => Number(r.unrestricted_qty) > 0,
        r => open(r),
        r => Boolean(selected && 'sap_code' in selected && selected.sap_code === r.sap_code),
      )
      : renderRowsTable<Cluster>(
        '归一优选',
        (list.data as List<Cluster>)?.items ?? [],
        clusterColumns,
        r => r.cluster_key,
        '暂无重复的已核准规格',
        () => true,
        r => open(r),
        r => Boolean(selected && 'cluster_key' in selected && selected.cluster_key === r.cluster_key),
      )}
    {selected && <GovernanceDrawer row={selected} client={client} financial={financial}
      close={() => open(undefined)} saved={() => {
        open(undefined); notify(stock ? '已建立局部替代关系' : '已保存优选决策'); setPage(1); reload();
      }} />}
  </WorkbenchDataCard>;
}

export function OptimizationPanel(props: Props) {
  const { userId,roles } = useWorkbenchCapabilities();
  const viewer = useViewer();
  const scope = JSON.stringify([viewer?.viewerKey,viewer?.roles,userId,roles,props.mode]);
  return <Panel key={scope} {...props} canView={hasFinancialViewRole(roles)} />;
}
