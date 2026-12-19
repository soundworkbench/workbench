import { Table } from '@soundworkbench/workbench-kit/patterns';
import { Textarea } from '@soundworkbench/workbench-kit/patterns';
import { RdSelect } from '../ui/RdSelect';
import React, { useState } from 'react';
import { Check, Copy, Hash, Plus, Sparkles } from 'lucide-react';
import {
  DOC_CATEGORIES,
  DOC_CATEGORY_LABELS,
  DOC_TEMPLATE_STATUS_LABELS,
  type AllocateDocNoResult,
  type DocCategory,
  type DocNumberSequenceRecord,
  type DocTemplateRecord,
  type DocTemplateUpsertInput,
} from '../../shared/doc-rma-pilot/index';
import {
  BORDER_SUBTLE,
  BTN_PRIMARY_STYLE,
  BTN_SECONDARY_STYLE,
  CARD_STYLE,
  DOC_STATUS_DOT_COLOR,
  INPUT_STYLE,
  LABEL_STYLE,
  StatusDot,
  SURFACE_BASE,
  SURFACE_MUTED,
  TD_STYLE,
  TEXT_MUTED,
  TEXT_PRIMARY,
  TEXT_SECONDARY,
  TH_STYLE,
} from './docRmaPilotStyles';

export interface DocTemplateTabProps {
  templates: DocTemplateRecord[];
  sequences: DocNumberSequenceRecord[];
  loading: boolean;
  busy: boolean;
  searchQ: string;
  categoryFilter: DocCategory | 'ALL';
  lastAllocated: AllocateDocNoResult | null;
  onSearchChange: (val: string) => void;
  onCategoryChange: (val: DocCategory | 'ALL') => void;
  onSeedDefaults: () => Promise<void>;
  onCreateTemplate: (input: DocTemplateUpsertInput) => Promise<void>;
  onAllocateForTemplate: (tpl: DocTemplateRecord, yearNum?: number) => Promise<void>;
  onCopyText: (text: string, label: string) => Promise<void>;
}

export function DocTemplateTab({
  templates,
  sequences,
  loading,
  busy,
  searchQ,
  categoryFilter,
  lastAllocated,
  onSearchChange,
  onCategoryChange,
  onSeedDefaults,
  onCreateTemplate,
  onAllocateForTemplate,
  onCopyText,
}: DocTemplateTabProps) {
  const [showCreate, setShowCreate] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [copiedNo, setCopiedNo] = useState<string | null>(null);
  const [yearInput, setYearInput] = useState<string>(String(new Date().getUTCFullYear()));

  const [tplCode, setTplCode] = useState('');
  const [tplCategory, setTplCategory] = useState<DocCategory>('spec');
  const [tplName, setTplName] = useState('');
  const [tplPrefix, setTplPrefix] = useState('LAB-SPEC');
  const [tplStage, setTplStage] = useState('PDCP');
  const [tplVersion, setTplVersion] = useState('V1.0');
  const [tplOutline, setTplOutline] = useState('# 1. 概述\n# 2. 技术要求\n# 3. 验证核验项');

  const handleCopyDocNo = async (docNo: string) => {
    await onCopyText(docNo, `已复制受控文档编号：${docNo}`);
    setCopiedNo(docNo);
    setTimeout(() => setCopiedNo((cur) => (cur === docNo ? null : cur)), 1800);
  };

  const handleSubmitCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplCode.trim() || !tplName.trim() || !tplPrefix.trim()) return;
    await onCreateTemplate({
      template_code: tplCode.trim().toUpperCase(),
      doc_category: tplCategory,
      name: tplName.trim(),
      prefix: tplPrefix.trim().toUpperCase(),
      stage_code: tplStage.trim().toUpperCase() || 'PDCP',
      version: tplVersion.trim() || 'V1.0',
      template_outline_md: tplOutline,
      status: 'active',
    });
    setShowCreate(false);
    setTplCode('');
    setTplName('');
  };

  const parsedYear = Number.parseInt(yearInput, 10);
  const validYear = Number.isInteger(parsedYear) && parsedYear >= 2020 && parsedYear <= 2099 ? parsedYear : undefined;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {lastAllocated && (
        <div
          data-testid="allocated-doc-no-banner"
          style={{
            border: BORDER_SUBTLE,
            borderRadius: 10,
            backgroundColor: 'var(--cs-success-bg)',
            padding: '10px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <Hash size={15} color="var(--cs-success-fg)" />
            <span style={{ color: 'var(--cs-success-fg)' }}>最新受控文档编号已原子锁定分配：</span>
            <strong
              data-testid="allocated-doc-no-value"
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: 14,
                color: 'var(--cs-success-fg)',
                backgroundColor: 'var(--cs-success-bg)',
                padding: '2px 8px',
                borderRadius: 6,
              }}
            >
              {lastAllocated.doc_no}
            </strong>
            {lastAllocated.template_name && (
              <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>
                （{lastAllocated.template_name}）
              </span>
            )}
          </div>
          <button
            type="button"
            style={BTN_SECONDARY_STYLE}
            onClick={() => void handleCopyDocNo(lastAllocated.doc_no)}
          >
            {copiedNo === lastAllocated.doc_no ? <Check size={13} /> : <Copy size={13} />}
            {copiedNo === lastAllocated.doc_no ? '已复制' : '复制编号'}
          </button>
        </div>
      )}

      <div style={CARD_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1 }}>
            <input
              aria-label="搜索模板"
              placeholder="搜索模板编号、名称、前缀或阶段..."
              value={searchQ}
              onChange={(e) => onSearchChange(e.target.value)}
              style={{ ...INPUT_STYLE, maxWidth: 260 }}
            />
            <RdSelect
              aria-label="文档分类筛选"
              value={categoryFilter}
              onValueChange={(nextValue) => onCategoryChange(nextValue as DocCategory | 'ALL')}
              style={{ ...INPUT_STYLE, width: 'auto', minWidth: 140 }}
              options={[
                { value: 'ALL', label: '全部分类' },
                ...DOC_CATEGORIES.map((cat) => ({ value: cat, label: DOC_CATEGORY_LABELS[cat] })),
              ]}
            />
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 12, color: TEXT_SECONDARY }}>领号年份</span>
              <input
                aria-label="领号年份"
                type="number"
                min={2020}
                max={2099}
                value={yearInput}
                onChange={(e) => setYearInput(e.target.value)}
                style={{ ...INPUT_STYLE, width: 88 }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button
              type="button"
              style={BTN_SECONDARY_STYLE}
              disabled={busy}
              onClick={() => void onSeedDefaults()}
            >
              <Sparkles size={13} />
              导入 6 份标准测量模板
            </button>
            <button
              type="button"
              style={BTN_PRIMARY_STYLE}
              onClick={() => setShowCreate((prev) => !prev)}
            >
              <Plus size={13} />
              {showCreate ? '收起新建' : '新建受控模板'}
            </button>
          </div>
        </div>

        {showCreate && (
          <form
            data-testid="doc-template-create-form"
            onSubmit={(e) => void handleSubmitCreate(e)}
            style={{
              border: BORDER_SUBTLE,
              borderRadius: 8,
              backgroundColor: SURFACE_MUTED,
              padding: 12,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
              gap: 10,
            }}
          >
            <div>
              <label style={LABEL_STYLE}>模板编号 *</label>
              <input
                aria-label="模板编号"
                required
                placeholder="例如 TPL-LAB-MANUAL-01"
                value={tplCode}
                onChange={(e) => setTplCode(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>文档分类 *</label>
              <RdSelect
                aria-label="新建模板分类"
                value={tplCategory}
                onValueChange={(nextValue) => setTplCategory(nextValue as DocCategory)}
                style={INPUT_STYLE}
                options={DOC_CATEGORIES.map((c) => ({ value: c, label: DOC_CATEGORY_LABELS[c] }))}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>模板名称 *</label>
              <input
                aria-label="模板名称"
                required
                placeholder="例如 测量仪用户使用手册"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>编号前缀 *</label>
              <input
                aria-label="编号前缀"
                required
                placeholder="例如 LAB-MAN"
                value={tplPrefix}
                onChange={(e) => setTplPrefix(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>适用阶段</label>
              <input
                aria-label="适用阶段"
                value={tplStage}
                onChange={(e) => setTplStage(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div>
              <label style={LABEL_STYLE}>模板版本</label>
              <input
                aria-label="模板版本"
                value={tplVersion}
                onChange={(e) => setTplVersion(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={LABEL_STYLE}>Markdown 章节大纲</label>
              <Textarea
                aria-label="模板章节大纲"
                rows={3}
                value={tplOutline}
                onChange={(e) => setTplOutline(e.target.value)}
                style={INPUT_STYLE}
              />
            </div>
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" style={BTN_SECONDARY_STYLE} onClick={() => setShowCreate(false)}>
                取消
              </button>
              <button type="submit" style={BTN_PRIMARY_STYLE} disabled={busy}>
                保存受控模板
              </button>
            </div>
          </form>
        )}

        <Table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ backgroundColor: SURFACE_MUTED }}>
              <th style={TH_STYLE}>模板编号</th>
              <th style={TH_STYLE}>模板名称与分类</th>
              <th style={TH_STYLE}>编号前缀</th>
              <th style={TH_STYLE}>阶段 / 版本</th>
              <th style={TH_STYLE}>状态</th>
              <th style={TH_STYLE}>操作</th>
            </tr>
          </thead>
          <tbody>
            {loading && templates.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ ...TD_STYLE, textAlign: 'center', color: TEXT_MUTED }}>
                  正在加载受控文档模板...
                </td>
              </tr>
            ) : templates.length === 0 ? (
              <tr>
                <td colSpan={6} style={{ ...TD_STYLE, textAlign: 'center', color: TEXT_MUTED }}>
                  暂无受控文档模板，可点击上方「导入 6 份标准测量模板」快速初始化。
                </td>
              </tr>
            ) : (
              templates.map((tpl) => {
                const expanded = expandedId === tpl.id;
                return (
                  <React.Fragment key={tpl.id}>
                    <tr>
                      <td style={{ ...TD_STYLE, fontFamily: 'ui-monospace, monospace', fontWeight: 600 }}>
                        {tpl.template_code}
                      </td>
                      <td style={TD_STYLE}>
                        <div style={{ fontWeight: 500, color: TEXT_PRIMARY }}>{tpl.name}</div>
                        <div style={{ fontSize: 11, color: TEXT_MUTED, marginTop: 2 }}>
                          {DOC_CATEGORY_LABELS[tpl.doc_category]} · 维护：{tpl.created_by_name}
                        </div>
                      </td>
                      <td style={{ ...TD_STYLE, fontFamily: 'ui-monospace, monospace' }}>{tpl.prefix}</td>
                      <td style={TD_STYLE}>
                        {tpl.stage_code} / {tpl.version}
                      </td>
                      <td style={TD_STYLE}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <StatusDot color={DOC_STATUS_DOT_COLOR[tpl.status]} />
                          {DOC_TEMPLATE_STATUS_LABELS[tpl.status]}
                        </span>
                      </td>
                      <td style={TD_STYLE}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            data-testid={`allocate-btn-${tpl.template_code}`}
                            style={BTN_SECONDARY_STYLE}
                            disabled={busy || tpl.status !== 'active'}
                            onClick={() => void onAllocateForTemplate(tpl, validYear)}
                          >
                            <Hash size={12} />
                            一键领号
                          </button>
                          <button
                            type="button"
                            style={BTN_SECONDARY_STYLE}
                            onClick={() => setExpandedId(expanded ? null : tpl.id)}
                          >
                            {expanded ? '收起大纲' : '查看大纲'}
                          </button>
                        </div>
                      </td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={6} style={{ ...TD_STYLE, backgroundColor: SURFACE_MUTED }}>
                          <pre
                            style={{
                              margin: 0,
                              whiteSpace: 'pre-wrap',
                              fontSize: 12,
                              color: TEXT_SECONDARY,
                              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                            }}
                          >
                            {tpl.template_outline_md || '（该模板尚未编写 Markdown 章节大纲）'}
                          </pre>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })
            )}
          </tbody>
        </Table>

        {sequences.length > 0 && (
          <div
            style={{
              borderTop: BORDER_SUBTLE,
              paddingTop: 10,
              display: 'flex',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <span style={{ fontSize: 12, fontWeight: 500, color: TEXT_SECONDARY }}>当前年度发号水位：</span>
            {sequences.map((seq) => (
              <span
                key={`${seq.prefix}-${seq.year_num}`}
                style={{
                  fontSize: 12,
                  fontFamily: 'ui-monospace, monospace',
                  padding: '2px 8px',
                  borderRadius: 6,
                  border: BORDER_SUBTLE,
                  backgroundColor: SURFACE_BASE,
                  color: TEXT_PRIMARY,
                }}
              >
                {seq.prefix}-{seq.year_num}: #{String(seq.last_seq).padStart(4, '0')}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
