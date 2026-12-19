import { RdSelect } from '../ui/RdSelect';
import React, { useEffect, useState } from 'react';
import { Button, Table, TableBody, TableHeader, TableRow, TableCell, TableHead } from '@soundworkbench/workbench-kit/patterns';
import type { PlmPart } from '../../shared/plm';
import { requestAction } from '../api/workbenchApi';
import { Overlay } from '../ui/Overlay';
import style from './media.css?raw';

const labels = { digikey_v4: 'Digi-Key v4', mouser: 'Mouser', lcsc: 'LCSC', rule: '本地规则', manual: '手工' };
const TAXONOMY_STANDARD_LABELS: Record<string, string> = {
  digikey_v4: '电子器件标准',
  gb_iso_mech: '机械国标 / ISO',
  whole_machine: '整机标准',
};
const LIFECYCLE_LABELS: Record<string, string> = {
  Active: '在用',
  NRND: '慎用',
  Obsolete: '已停产',
  LastTimeBuy: '末次采购',
};
const formatTaxonomyStandard = (standard: string) => TAXONOMY_STANDARD_LABELS[standard] ?? standard;
const formatLifecycleStatus = (status: string) => LIFECYCLE_LABELS[status] ?? status;
type Source = keyof typeof labels;
interface Item {
  own?: boolean; id: number; lock_version: number; cleansing_source: Source; provider_part_id: string; category_path: string;
  manufacturer: string; mpn: string; package_case: string; mounting_type: string; rohs_status: string;
  datasheet_url?: string; operating_temp: string; lifecycle_status: string; spec_normalized: string; taxonomy_standard: string;
  parameters_json: {parameterText: string; valueText: string}[]; conflicts_json: string[]; cleansing_confidence: number;
}
type Summary = Pick<Item,'id' | 'lock_version' | 'spec_normalized' | 'cleansing_source'> & { sap_code: string; own: boolean };
type Result = {
  revision: number; query: string; statuses: { provider: Source; providerStatus: string }[];
  items: Item[]; draft: Item | null; providerStatus: string; photoStatus: string;
};
function Details({ item }: { item: Item }) {
  const fields = [
    ['分类标准',formatTaxonomyStandard(item.taxonomy_standard)],['分类路径',item.category_path],['制造商',item.manufacturer],['MPN',item.mpn],
    ['封装',item.package_case],['安装方式',item.mounting_type],['RoHS',item.rohs_status],
    ['生命周期',formatLifecycleStatus(item.lifecycle_status)],['工作温度',item.operating_temp],['规格',item.spec_normalized],
    ...item.parameters_json.map(p => [p.parameterText,p.valueText]),
  ];
  return <>
    <strong>{labels[item.cleansing_source]} · 置信度 {Math.round(item.cleansing_confidence * 100)}%</strong>
    {item.datasheet_url && <a href={item.datasheet_url} target="_blank" rel="noopener noreferrer">PDF 规格书</a>}
    {['NRND','Obsolete','LastTimeBuy'].includes(item.lifecycle_status) &&
      <div role="alert">生命周期预警 · {formatLifecycleStatus(item.lifecycle_status)}</div>}
    {item.conflicts_json.map(conflict => <div key={conflict} role="alert">{conflict}</div>)}
    <Table aria-label="标准字段"><TableBody>{fields.map(([label,value],i) =>
      <TableRow key={i}><TableHead>{label}</TableHead><TableCell>{value || '—'}</TableCell></TableRow>)}</TableBody></Table>
  </>;
}
export function PartSpecCleansingDrawer({ parts, onClose, onChanged, onOpenPartDetail }: {
  parts: PlmPart[]; onClose: () => void; onChanged: () => void; onOpenPartDetail?: (sap: string) => void;
}) {
  const part = parts[0], batch = parts.length > 1;
  const [result, setResult] = useState<Result>();
  const [drafts, setDrafts] = useState<Summary[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [photos, setPhotos] = useState(true);
  const [manual, setManual] = useState(false);
  const [index, select] = useState(-1);
  const current = index === -1 ? result?.draft : result?.items[index];

  async function run(task: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await task(); } catch (e) { setMessage(e instanceof Error ? e.message : '操作失败'); }
    finally { setBusy(false); }
  }
  function lookup(provider?: Source) {
    return run(async () => {
      const { data } = await requestAction<Result>({ action: 'plmPartCatalogLookup', method: 'POST',
        data: { sap_code: part.sap, provider, cachePhoto: photos } });
      setResult(data); setManual(false);
      select(!provider && data.draft ? -1 : 0);
      if (data.photoStatus === 'created') onChanged();
      if (data.photoStatus === 'unavailable') setMessage('目录图片未能缓存，仍可核对规格。');
      if (provider && !data.items.length) setMessage(data.providerStatus === 'unavailable'
        ? '目录暂不可用，请稍后再试。' : '未找到可用候选，可手工录入。');
    });
  }
  useEffect(() => {
    if (!batch) { void lookup(); return; }
    void run(async () => {
      const { data } = await requestAction<{drafts: Summary[]}>({ action: 'plmPartCatalogLookup', method: 'POST',
        data: { draftIds: parts.map(p => p.specDraft?.id) } });
      if (parts.some(p => !data.drafts.some(d => d.id === p.specDraft?.id && d.sap_code === p.sap
        && d.lock_version === p.specDraft.expected_lock_version))) throw new Error('草稿已变更，请刷新列表');
      setDrafts(data.drafts);
      if (data.drafts.some(d => d.own)) setMessage('包含本人提交的草稿，请交由另一位工程师核准。');
    });
  }, [part.sap, batch]);
  async function save(fields?: FormData) {
    await run(async () => {
      const values = fields && Object.fromEntries(fields);
      const parameters = String(values?.parameters ?? '').split('\n').filter(Boolean).map(line => {
        const [label,...rest] = line.split('=');
        return { label, value: rest.join('=') };
      });
      await requestAction({ action: 'plmPartSpecSaveDraft', method: 'POST', data: {
        sap_code: part.sap, expected_revision: result?.revision, source: fields ? 'manual' : current?.cleansing_source,
        provider_part_id: fields ? '' : current?.provider_part_id,
        manual: values ? { ...values, parameters } : undefined,
      } });
      onChanged(); onClose();
    });
  }
  function approve() {
    return run(async () => {
      const data = batch ? { items: parts.map(p => ({ sap_code: p.sap, id: p.specDraft?.id,
        expected_lock_version: p.specDraft?.expected_lock_version })) }
        : { sap_code: part.sap, id: current?.id, expected_lock_version: current?.lock_version };
      await requestAction({ action: batch ? 'plmPartSpecBatchApprove' : 'plmPartSpecApprove', method: 'POST', data });
      onChanged(); onClose();
    });
  }
  const drawerSubtitle = batch ? '批量规格清洗' : `${part.sap} · 规格清洗`;
  const drawerTitle = batch ? `批量核准规格（${parts.length} 项）` : (part.name || part.sap);
  return <Overlay drawer className="rd-part-overlay" aria-label="规格清洗" onRequestClose={onClose} canClose={() => !busy}>
    <style>{style}</style>
    <section className="rd-part-panel">
      <header
        className="cs-sheet-head"
        data-sheet-header-variant="ghost-b"
        style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingBottom: 12, borderBottom: '1px solid var(--border, var(--sw-border))' }}
      >
        <div
          className="cs-sheet-head-top"
          data-sheet-header-row="controls"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}
        >
          <div className="cs-sheet-sub" title={drawerSubtitle} style={{ fontSize: 12, color: 'var(--muted-foreground, var(--sw-muted-text))' }}>
            {drawerSubtitle}
          </div>
          <div className="cs-sheet-head-controls" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
            {!batch && onOpenPartDetail && (
              <>
                <div className="cs-sheet-head-action">
                  <button
                    type="button"
                    className="cs-sheet-ghost-action"
                    data-sheet-expand-detail="true"
                    disabled={busy}
                    onClick={() => onOpenPartDetail(part.sap)}
                  >
                    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" width="14" height="14" aria-hidden="true">
                      <path d="M9.5 2.5h4v4M13.5 2.5L8.75 7.25M6.5 13.5h-4v-4M2.5 13.5l4.75-4.75" />
                    </svg>
                    <span>完整详情</span>
                  </button>
                </div>
                <span className="cs-sheet-head-divider" data-sheet-header-divider="true" aria-hidden="true" />
              </>
            )}
            <button
              type="button"
              className="cs-sheet-close-btn"
              aria-label="关闭"
              disabled={busy}
              onClick={onClose}
              style={{ width: 28, height: 28, padding: 0, border: 0, borderRadius: 6, background: 'transparent', color: 'var(--muted-foreground, var(--sw-muted-text))', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="15" height="15" aria-hidden="true">
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </div>
        </div>
        <h2 className="cs-sheet-title" style={{ margin: 0, width: '100%', fontSize: 16, fontWeight: 600, lineHeight: 1.35 }}>
          {drawerTitle}
        </h2>
      </header>
      {batch ? <>
        <p>仅核准置信度至少 95% 且无冲突的草稿。任一项未通过时整批撤回。</p>
        <Table><TableHeader><TableRow><TableHead>料号</TableHead><TableHead>名称</TableHead><TableHead>待核准规格</TableHead><TableHead>置信度</TableHead></TableRow></TableHeader><TableBody>
          {parts.map(p => <TableRow key={p.sap}><TableCell>{p.sap}</TableCell><TableCell>{p.name}</TableCell><TableCell>{drafts.find(d => d.sap_code === p.sap)?.spec_normalized}</TableCell>
            <TableCell>{Math.round((p.specDraft?.confidence ?? 0) * 100)}%</TableCell></TableRow>)}</TableBody></Table>
        <Button disabled={busy || drafts.length !== parts.length || drafts.some(d => d.own)} onClick={approve}>一键核准 {parts.length} 项</Button>
      </> : <>
        <div>原始名称 · {part.name}<br />原规格 · {part.spec || '—'}<br />当前核准 · {part.specNormalized || '—'}</div>
        {result && <>
          <div>查询词 · {result.query || '未识别'}</div>
          <div className="rd-part-row">{result.statuses.map(s => <Button key={s.provider} size="sm" variant="outline"
            disabled={busy || s.providerStatus !== 'ready'} onClick={() => lookup(s.provider)}>
            {labels[s.provider]}{s.providerStatus !== 'ready' && ' · 未配置'}</Button>)}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => lookup('rule')}>本地规则</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setManual(!manual)}>手工录入</Button>
          </div>
          <div><input type="checkbox" id="rd-cache-photo" checked={photos} onChange={e => setPhotos(e.target.checked)} /> 仅在唯一精确匹配时缓存官方图片</div>
          {manual ? <form onSubmit={e => { e.preventDefault(); void save(new FormData(e.currentTarget)); }}>
            <div className="rd-part-fields">
              <label>标准<RdSelect name="taxonomy_standard" aria-label="标准" defaultValue="digikey_v4"
                options={['digikey_v4','gb_iso_mech','whole_machine'].map(value => ({value,label:formatTaxonomyStandard(value)}))} /></label>
              <label>分类路径<input name="category_path" required defaultValue={current?.category_path} /></label>
              <label>制造商<input name="manufacturer" defaultValue={current?.manufacturer} /></label>
              <label>MPN<input name="mpn" defaultValue={current?.mpn} /></label>
            </div>
            <label>规格<input name="spec_normalized" required defaultValue={current?.spec_normalized} /></label>
            <label>参数，每行填写 参数名=值<textarea name="parameters" rows={6} required
              defaultValue={current?.parameters_json.map(p => p.parameterText + '=' + p.valueText).join('\n')} /></label>
            <Button type="submit" disabled={busy}>保存手工草稿</Button>
          </form> : <>
            <div className="rd-part-row">
              {result.draft && <Button size="sm" variant={index === -1 ? 'secondary' : 'ghost'} onClick={() => select(-1)}>当前草稿</Button>}
              {result.items.map((i,n) => <Button key={n} size="sm" variant={index === n ? 'secondary' : 'ghost'}
                onClick={() => select(n)}>{i.provider_part_id || '规则候选'}</Button>)}
            </div>
            {current && <>
              <Details item={current} />
              {index === -1 && current.own && <span>请由另一位工程师核准。</span>}
              {index === -1 ? <Button disabled={busy || current.own || !!current.conflicts_json.length || current.cleansing_confidence < 0.95}
                onClick={approve}>核准规格</Button> : <Button disabled={busy} onClick={() => save()}>保存候选为草稿</Button>}
            </>}
          </>}
        </>}
      </>}
      {busy && <div role="status">处理中…</div>}
      {message && <div role="alert">{message}</div>}
    </section>
  </Overlay>;
}
