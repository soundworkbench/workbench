import React, { useMemo, useState } from 'react';
import { Button } from '@soundworkbench/workbench-kit/patterns';
import { Archive } from 'lucide-react';
import {
  PRODUCT_LIFECYCLE_STAGES,
  type ProductLifecycleStage,
} from '../../shared/product-workbench/types';
import { errorText } from '../api/feedback';
import { DetailSheet } from '../components/DetailSheet';
import { RdSelect } from '../ui/RdSelect';
import {
  CANONICAL_PRODUCT_LINES,
  resolveClientCanonicalLineCode,
  type CanonicalLineCode,
} from './canonicalLines';
import {
  LIFECYCLE_STAGE_LABELS,
  PRODUCT_MATURITY_LABELS,
  type ProductHubApiClient,
  type ProductMaturityCode,
  type RdProductFamilyRecord,
  type RdProductItem,
  type RdProductSeriesRecord,
} from './productHubApi';

export type TreeSsotDrawerTarget =
  | {
      kind: 'family';
      lineCode?: CanonicalLineCode;
      family?: RdProductFamilyRecord | null;
    }
  | {
      kind: 'series';
      lineCode?: CanonicalLineCode;
      familyCode?: string;
      series?: RdProductSeriesRecord | null;
    }
  | {
      kind: 'product';
      product: RdProductItem;
    };

export interface ProductTreeSsotDrawerProps {
  api: ProductHubApiClient;
  target: TreeSsotDrawerTarget;
  families: readonly RdProductFamilyRecord[];
  series: readonly RdProductSeriesRecord[];
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}

const MATURITY_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '', label: '未设置成熟度' },
  { value: 'M1', label: PRODUCT_MATURITY_LABELS.M1.label },
  { value: 'M2', label: PRODUCT_MATURITY_LABELS.M2.label },
  { value: 'M3', label: PRODUCT_MATURITY_LABELS.M3.label },
  { value: 'M4', label: PRODUCT_MATURITY_LABELS.M4.label },
];

const LINE_SELECT_OPTIONS = CANONICAL_PRODUCT_LINES.map((line) => ({
  value: line.lineCode,
  label: line.displayName,
}));

export const ProductTreeSsotDrawer: React.FC<ProductTreeSsotDrawerProps> = ({
  api,
  target,
  families,
  series,
  onClose,
  onSaved,
}) => {
  const [activeKind, setActiveKind] = useState<'family' | 'series' | 'product'>(target.kind);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Family form state
  const initialFamily = target.kind === 'family' ? target.family ?? null : null;
  const [famLineCode, setFamLineCode] = useState<string>(
    initialFamily?.canonical_line_code ??
      (target.kind === 'family' ? target.lineCode : undefined) ??
      'L1',
  );
  const [famCode, setFamCode] = useState<string>(initialFamily?.family_code ?? '');
  const [famName, setFamName] = useState<string>(initialFamily?.display_name ?? '');
  const [famNote, setFamNote] = useState<string>(initialFamily?.note ?? '');

  // Series form state
  const initialSeries = target.kind === 'series' ? target.series ?? null : null;
  const [serLineCode, setSerLineCode] = useState<string>(
    initialSeries?.canonical_line_code ??
      (target.kind === 'series' ? target.lineCode : undefined) ??
      'L1',
  );
  const [serFamilyCode, setSerFamilyCode] = useState<string>(
    initialSeries?.family_code ??
      (target.kind === 'series' ? target.familyCode : undefined) ??
      '',
  );
  const [serKey, setSerKey] = useState<string>(initialSeries?.series_key ?? '');
  const [serName, setSerName] = useState<string>(initialSeries?.display_name ?? '');
  const [serInResearch, setSerInResearch] = useState<boolean>(Boolean(initialSeries?.in_research));
  const [serNote, setSerNote] = useState<string>(initialSeries?.note ?? '');

  // Product edit form state
  const initialProduct = target.kind === 'product' ? target.product : null;
  const [prodName, setProdName] = useState<string>(initialProduct?.display_name ?? '');
  const [prodLineCode, setProdLineCode] = useState<string>(
    resolveClientCanonicalLineCode(
      initialProduct?.planning_line_code,
      initialProduct?.family_code,
      initialProduct?.parent_line_name,
    ) ?? '',
  );
  const [prodFamilyCode, setProdFamilyCode] = useState<string>(initialProduct?.family_code ?? '');
  const [prodSeriesKey, setProdSeriesKey] = useState<string>(initialProduct?.series_key ?? '');
  const [prodStage, setProdStage] = useState<ProductLifecycleStage>(
    initialProduct?.lifecycle_stage ?? 'developing',
  );
  const [prodMaturity, setProdMaturity] = useState<string>(initialProduct?.maturity_code ?? '');
  const [prodSap, setProdSap] = useState<string>(initialProduct?.primary_sap_code ?? '');
  const [prodTagsText, setProdTagsText] = useState<string>(
    (initialProduct?.tags_json ?? initialProduct?.tags ?? []).join(', '),
  );
  const [prodNote, setProdNote] = useState<string>(initialProduct?.note ?? '');
  const [prodOwnerRole, setProdOwnerRole] = useState<string>(
    initialProduct?.owner_role ?? '产品经理',
  );

  const seriesFamilyOptions = useMemo(() => {
    const scoped = families.filter((f) => !serLineCode || f.canonical_line_code === serLineCode);
    const list = scoped.length > 0 ? scoped : families;
    return [
      { value: '', label: '请选择归属产品类' },
      ...list.map((f) => ({
        value: f.family_code,
        label: `${f.display_name} (${f.family_code})`,
      })),
    ];
  }, [families, serLineCode]);

  const productFamilyOptions = useMemo(() => {
    const scoped = families.filter((f) => !prodLineCode || f.canonical_line_code === prodLineCode);
    return [
      { value: '', label: '不指定产品类' },
      ...scoped.map((f) => ({
        value: f.family_code,
        label: `${f.display_name} (${f.family_code})`,
      })),
    ];
  }, [families, prodLineCode]);

  const productSeriesOptions = useMemo(() => {
    const scoped = series.filter(
      (s) =>
        (!prodLineCode || s.canonical_line_code === prodLineCode) &&
        (!prodFamilyCode || s.family_code === prodFamilyCode),
    );
    return [
      { value: '', label: '无系列（直属产品类）' },
      ...scoped.map((s) => ({
        value: s.series_key,
        label: `${s.display_name} (${s.series_key})`,
      })),
    ];
  }, [series, prodLineCode, prodFamilyCode]);

  const handleFamilySubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!famCode.trim() || !famName.trim()) {
      setError('产品类编码和名称为必填项。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.upsertProductFamily({
        ...(typeof initialFamily?.id === 'number' ? { id: initialFamily.id } : {}),
        ...(initialFamily?.lock_version !== undefined
          ? { expected_lock_version: initialFamily.lock_version }
          : {}),
        canonical_line_code: famLineCode,
        family_code: famCode.trim(),
        display_name: famName.trim(),
        status: initialFamily?.status ?? 'active',
        note: famNote.trim(),
      });
      await onSaved(`已保存产品类 ${famName.trim()}`);
      onClose();
    } catch (err) {
      setError(errorText(err, '保存产品类失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleFamilyArchive = async () => {
    if (!initialFamily) return;
    setBusy(true);
    setError(null);
    try {
      await api.upsertProductFamily({
        ...(typeof initialFamily.id === 'number' ? { id: initialFamily.id } : {}),
        ...(initialFamily.lock_version !== undefined
          ? { expected_lock_version: initialFamily.lock_version }
          : {}),
        canonical_line_code: initialFamily.canonical_line_code,
        family_code: initialFamily.family_code,
        display_name: initialFamily.display_name,
        status: 'archived',
        note: famNote.trim() || initialFamily.note || '',
      });
      await onSaved(`已归档产品类 ${initialFamily.display_name}`);
      onClose();
    } catch (err) {
      setError(errorText(err, '归档产品类失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleSeriesSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!serFamilyCode.trim() || !serKey.trim() || !serName.trim()) {
      setError('归属产品类、系列编码和系列名称为必填项。');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.upsertProductSeries({
        ...(typeof initialSeries?.id === 'number' ? { id: initialSeries.id } : {}),
        ...(initialSeries?.lock_version !== undefined
          ? { expected_lock_version: initialSeries.lock_version }
          : {}),
        canonical_line_code: serLineCode,
        family_code: serFamilyCode.trim(),
        series_key: serKey.trim(),
        display_name: serName.trim(),
        status: initialSeries?.status ?? 'active',
        in_research: serInResearch,
        note: serNote.trim(),
      });
      await onSaved(`已保存产品系列 ${serName.trim()}`);
      onClose();
    } catch (err) {
      setError(errorText(err, '保存产品系列失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleSeriesArchive = async () => {
    if (!initialSeries) return;
    setBusy(true);
    setError(null);
    try {
      await api.upsertProductSeries({
        ...(typeof initialSeries.id === 'number' ? { id: initialSeries.id } : {}),
        ...(initialSeries.lock_version !== undefined
          ? { expected_lock_version: initialSeries.lock_version }
          : {}),
        canonical_line_code: initialSeries.canonical_line_code,
        family_code: initialSeries.family_code,
        series_key: initialSeries.series_key,
        display_name: initialSeries.display_name,
        status: 'archived',
        in_research: Boolean(initialSeries.in_research),
        note: serNote.trim() || initialSeries.note || '',
      });
      await onSaved(`已归档产品系列 ${initialSeries.display_name}`);
      onClose();
    } catch (err) {
      setError(errorText(err, '归档产品系列失败'));
    } finally {
      setBusy(false);
    }
  };

  const handleProductSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!initialProduct) return;
    if (!prodName.trim()) {
      setError('产品名称不能为空。');
      return;
    }
    setBusy(true);
    setError(null);
    const parsedTags = prodTagsText
      .split(/[，,]/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      if (initialProduct.id !== null) {
        await api.updateProduct({
          id: initialProduct.id,
          expected_lock_version: initialProduct.lock_version,
          display_name: prodName.trim(),
          planning_line_code: prodLineCode || null,
          family_code: prodFamilyCode || null,
          series_key: prodSeriesKey || null,
          lifecycle_stage: prodStage,
          maturity_code: (prodMaturity || null) as ProductMaturityCode | null,
          primary_sap_code: prodSap.trim() || null,
          tags: parsedTags,
          note: prodNote.trim(),
          owner_role: prodOwnerRole.trim() || '产品经理',
        });
      } else {
        await api.createProduct({
          product_code: initialProduct.product_code,
          display_name: prodName.trim(),
          lifecycle_kind: initialProduct.lifecycle_kind,
          ...(initialProduct.lifecycle_kind === 'formal' && {
            planning_product_id: initialProduct.planning_product_id,
            ontology_entity_id: initialProduct.ontology_entity_id,
          }),
          lifecycle_stage: prodStage,
          planning_line_code: prodLineCode || null,
          family_code: prodFamilyCode || null,
          series_key: prodSeriesKey || null,
          maturity_code: (prodMaturity || null) as ProductMaturityCode | null,
          primary_sap_code: prodSap.trim() || null,
          tags: parsedTags,
          note: prodNote.trim(),
          owner_role: prodOwnerRole.trim() || '产品经理',
        });
      }
      await onSaved(`已更新产品元数据 ${prodName.trim()}`);
      onClose();
    } catch (err) {
      setError(errorText(err, '更新产品元数据失败'));
    } finally {
      setBusy(false);
    }
  };

  const titleText =
    activeKind === 'family'
      ? initialFamily
        ? '编辑产品类节点'
        : '新建产品类节点'
      : activeKind === 'series'
        ? initialSeries
          ? '编辑产品系列节点'
          : '新建产品系列节点'
        : `维护产品元数据（${initialProduct?.product_code ?? ''}）`;

  const swapKey =
    activeKind === 'family'
      ? `ssot-family:${initialFamily?.family_code ?? 'new'}`
      : activeKind === 'series'
        ? `ssot-series:${initialSeries?.series_key ?? 'new'}`
        : `ssot-product:${initialProduct?.product_code ?? 'edit'}`;

  return (
    <DetailSheet
      open
      swapKey={swapKey}
      title={titleText}
      subtitle="4 级权威目录（产品线 → 产品类 → 系列 → 产品型号）受控维护，写入自动记录审计日志。"
      width={520}
      onRequestClose={() => !busy && onClose()}
      body={
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} data-product-ssot-drawer={activeKind}>
          {target.kind !== 'product' && !initialFamily && !initialSeries && (
            <div className="rd-ph-meta-chips" role="group" aria-label="目录节点层级">
              <Button
                type="button"
                size="sm"
                variant={activeKind === 'family' ? 'default' : 'outline'}
                onClick={() => {
                  setError(null);
                  setActiveKind('family');
                }}
              >
                产品类
              </Button>
              <Button
                type="button"
                size="sm"
                variant={activeKind === 'series' ? 'default' : 'outline'}
                onClick={() => {
                  setError(null);
                  setActiveKind('series');
                }}
              >
                产品系列
              </Button>
            </div>
          )}

          {error && (
            <div className="rd-ph-error-box" role="alert">
              {error}
            </div>
          )}

          {activeKind === 'family' && (
            <form className="rd-ph-tree-children" style={{ gap: 12 }} onSubmit={(e) => void handleFamilySubmit(e)}>
              <label className="rd-ph-field">
                <span>归属权威产品线 *</span>
                <RdSelect
                  aria-label="归属权威产品线"
                  value={famLineCode}
                  onValueChange={setFamLineCode}
                  options={LINE_SELECT_OPTIONS}
                />
              </label>
              <label className="rd-ph-field">
                <span>产品类编码 *</span>
                <input
                  className="rd-ph-input"
                  aria-label="产品类编码"
                  placeholder="例如 EL.1 / IM.2 / DA.1"
                  value={famCode}
                  onChange={(e) => setFamCode(e.target.value)}
                  disabled={Boolean(initialFamily)}
                  required
                />
              </label>
              <label className="rd-ph-field">
                <span>产品类名称 *</span>
                <input
                  className="rd-ph-input"
                  aria-label="产品类名称"
                  placeholder="例如 声学成像仪"
                  value={famName}
                  onChange={(e) => setFamName(e.target.value)}
                  required
                />
              </label>
              <label className="rd-ph-field">
                <span>说明备注</span>
                <textarea
                  className="rd-ph-textarea"
                  aria-label="产品类备注"
                  value={famNote}
                  onChange={(e) => setFamNote(e.target.value)}
                />
              </label>
            </form>
          )}

          {activeKind === 'series' && (
            <form className="rd-ph-tree-children" style={{ gap: 12 }} onSubmit={(e) => void handleSeriesSubmit(e)}>
              <label className="rd-ph-field">
                <span>归属权威产品线 *</span>
                <RdSelect
                  aria-label="系列归属产品线"
                  value={serLineCode}
                  onValueChange={(next) => {
                    setSerLineCode(next);
                    setSerFamilyCode('');
                  }}
                  options={LINE_SELECT_OPTIONS}
                />
              </label>
              <label className="rd-ph-field">
                <span>归属产品类 *</span>
                {families.length > 0 ? (
                  <RdSelect
                    aria-label="系列归属产品类"
                    value={serFamilyCode}
                    onValueChange={setSerFamilyCode}
                    options={seriesFamilyOptions}
                  />
                ) : (
                  <input
                    className="rd-ph-input"
                    aria-label="系列归属产品类"
                    placeholder="例如 IM.1"
                    value={serFamilyCode}
                    onChange={(e) => setSerFamilyCode(e.target.value)}
                    required
                  />
                )}
              </label>
              <label className="rd-ph-field">
                <span>系列标识 *</span>
                <input
                  className="rd-ph-input"
                  aria-label="系列标识"
                  placeholder="例如 SER-IM-HANDHELD"
                  value={serKey}
                  onChange={(e) => setSerKey(e.target.value)}
                  disabled={Boolean(initialSeries)}
                  required
                />
              </label>
              <label className="rd-ph-field">
                <span>系列名称 *</span>
                <input
                  className="rd-ph-input"
                  aria-label="系列名称"
                  placeholder="例如 手持巡检系列"
                  value={serName}
                  onChange={(e) => setSerName(e.target.value)}
                  required
                />
              </label>
              <label className="rd-ph-meta-chips" style={{ fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={serInResearch}
                  onChange={(e) => setSerInResearch(e.target.checked)}
                />
                <span>标记为在研系列</span>
              </label>
              <label className="rd-ph-field">
                <span>说明备注</span>
                <textarea
                  className="rd-ph-textarea"
                  aria-label="系列备注"
                  value={serNote}
                  onChange={(e) => setSerNote(e.target.value)}
                />
              </label>
            </form>
          )}

          {activeKind === 'product' && initialProduct && (
            <form className="rd-ph-tree-children" style={{ gap: 12 }} onSubmit={(e) => void handleProductSubmit(e)}>
              <label className="rd-ph-field">
                <span>产品名称 *</span>
                <input
                  className="rd-ph-input"
                  aria-label="编辑产品名称"
                  value={prodName}
                  onChange={(e) => setProdName(e.target.value)}
                  required
                />
              </label>
              <div className="rd-ph-form-grid">
                <label className="rd-ph-field">
                  <span>权威产品线</span>
                  <RdSelect
                    aria-label="编辑产品线"
                    value={prodLineCode}
                    onValueChange={(next) => {
                      setProdLineCode(next);
                      setProdFamilyCode('');
                      setProdSeriesKey('');
                    }}
                    options={[{ value: '', label: '待归属候选' }, ...LINE_SELECT_OPTIONS]}
                  />
                </label>
                <label className="rd-ph-field">
                  <span>归属产品类</span>
                  <RdSelect
                    aria-label="编辑产品类"
                    value={prodFamilyCode}
                    onValueChange={(next) => {
                      setProdFamilyCode(next);
                      setProdSeriesKey('');
                    }}
                    options={productFamilyOptions}
                  />
                </label>
                <label className="rd-ph-field">
                  <span>归属系列（可选）</span>
                  <RdSelect
                    aria-label="编辑系列"
                    value={prodSeriesKey}
                    onValueChange={setProdSeriesKey}
                    options={productSeriesOptions}
                  />
                </label>
                <label className="rd-ph-field">
                  <span>生命周期</span>
                  <RdSelect
                    aria-label="编辑生命周期"
                    value={prodStage}
                    onValueChange={(next) => setProdStage(next as ProductLifecycleStage)}
                    options={PRODUCT_LIFECYCLE_STAGES.map((st) => ({
                      value: st,
                      label: LIFECYCLE_STAGE_LABELS[st].label,
                    }))}
                  />
                </label>
                <label className="rd-ph-field">
                  <span>成熟度（M1–M4）</span>
                  <RdSelect
                    aria-label="编辑成熟度"
                    value={prodMaturity}
                    onValueChange={setProdMaturity}
                    options={MATURITY_OPTIONS}
                  />
                </label>
                <label className="rd-ph-field">
                  <span>主 SAP 料号</span>
                  <input
                    className="rd-ph-input"
                    aria-label="编辑主 SAP 料号"
                    value={prodSap}
                    onChange={(e) => setProdSap(e.target.value)}
                  />
                </label>
              </div>
              <label className="rd-ph-field">
                <span>产品标签（用逗号分隔）</span>
                <input
                  className="rd-ph-input"
                  aria-label="产品标签"
                  placeholder="例如 防爆, IP67, 工业巡检"
                  value={prodTagsText}
                  onChange={(e) => setProdTagsText(e.target.value)}
                />
              </label>
              <label className="rd-ph-field">
                <span>规格摘要 / 备注</span>
                <textarea
                  className="rd-ph-textarea"
                  aria-label="规格摘要备注"
                  value={prodNote}
                  onChange={(e) => setProdNote(e.target.value)}
                />
              </label>
              <label className="rd-ph-field">
                <span>负责角色</span>
                <input
                  className="rd-ph-input"
                  aria-label="编辑负责角色"
                  value={prodOwnerRole}
                  onChange={(e) => setProdOwnerRole(e.target.value)}
                />
              </label>
            </form>
          )}
        </div>
      }
      footer={
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, width: '100%' }}>
          {activeKind === 'family' && initialFamily && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              data-archive-family-node="true"
              onClick={() => void handleFamilyArchive()}
            >
              <Archive size={13} aria-hidden="true" />
              <span>归档产品类</span>
            </Button>
          )}
          {activeKind === 'series' && initialSeries && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              data-archive-series-node="true"
              onClick={() => void handleSeriesArchive()}
            >
              <Archive size={13} aria-hidden="true" />
              <span>归档系列</span>
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
            取消
          </Button>
          {activeKind === 'family' && (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              data-submit-family-node="true"
              onClick={() => void handleFamilySubmit()}
            >
              {busy ? '保存中…' : '保存产品类'}
            </Button>
          )}
          {activeKind === 'series' && (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              data-submit-series-node="true"
              onClick={() => void handleSeriesSubmit()}
            >
              {busy ? '保存中…' : '保存系列'}
            </Button>
          )}
          {activeKind === 'product' && initialProduct && (
            <Button
              type="button"
              size="sm"
              disabled={busy}
              data-submit-product-edit="true"
              onClick={() => void handleProductSubmit()}
            >
              {busy ? '保存中…' : '保存变更'}
            </Button>
          )}
        </div>
      }
    />
  );
};
