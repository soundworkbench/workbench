import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow, WorkbenchPageHeader,
} from '@soundworkbench/workbench-kit/patterns';
import React, { useState } from 'react';
import { operatingTemperature, partKey, PROVIDER_LABELS, type ExternalPart } from '../../shared/part-selector';
import { DetailSheet } from '../components/DetailSheet';
import { numericCell, ScrollableTable } from '../ui/WorkbenchDensity';
import { formatTierPrices, PartCompareModal } from './PartCompareModal';
import { buttonStyle, partStyles as s } from './partSelectorStyles';
import { usePartComparison, type PartComparison } from './usePartComparison';

export interface ExternalPartDetailPageProps {
  part: ExternalPart;
  canImport?: boolean;
  comparison?: PartComparison;
  backLabel?: string;
  onBack: () => void;
  onImport?: (part: ExternalPart) => void;
}

export function ExternalPartDetailPage({
  part,
  canImport = false,
  comparison,
  backLabel = '返回器件选型',
  onBack,
  onImport,
}: ExternalPartDetailPageProps) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const [comparing, setComparing] = useState(false);
  const compare = usePartComparison(comparison);
  const title = [part.manufacturer, part.mpn].filter(Boolean).join(' ') || part.externalPartNo;
  const providerLabel = PROVIDER_LABELS[part.provider];
  const temp = operatingTemperature(part);
  const showPhoto = Boolean(part.photoUrl && !photoFailed);

  return (
    <div style={s.shell} data-external-part-detail={part.externalPartNo}>
      <div>
        <div style={s.spread} aria-label="返回与外部料号">
          <div style={s.row}>
            <button type="button" onClick={onBack} style={buttonStyle()}>{backLabel}</button>
            <span style={s.pill}>{providerLabel}</span>
            <span style={{ ...s.pill, ...s.mono }}>{part.externalPartNo}</span>
          </div>
          <div style={s.row}>
            {canImport && onImport && (
              <button
                type="button"
                style={buttonStyle(true)}
                data-ext-detail-import={part.externalPartNo}
                onClick={() => onImport(part)}
              >
                一键引入
              </button>
            )}
          </div>
        </div>
        <WorkbenchPageHeader title={title} />
      </div>

      <div style={s.heroGrid}>
        <section style={{ ...s.panel, ...s.padded }} aria-label="外部器件信息">
          <div style={s.row}>
            <span style={s.pill}>{providerLabel}</span>
            {part.lifecycle && <span style={s.pill}>{part.lifecycle}</span>}
            {part.rohsStatus && <span style={s.pill}>{part.rohsStatus}</span>}
          </div>

          <div style={{ ...s.stage, marginTop: 12, padding: 12 }}>
            {showPhoto ? (
              <img
                src={part.photoUrl ?? undefined}
                alt={title}
                onError={() => setPhotoFailed(true)}
                style={{ maxWidth: '100%', maxHeight: 168, objectFit: 'contain', borderRadius: 4 }}
              />
            ) : (
              <span style={s.muted}>暂无实物主图</span>
            )}
          </div>

          <dl style={s.infoGrid}>
            {Object.entries({
              品牌: part.manufacturer,
              MPN: part.mpn,
              供应商料号: part.externalPartNo,
              封装: part.packageCode,
              工作温区: temp,
              器件描述: part.description,
            }).map(([label, value]) => (
              <div key={label}>
                <dt style={s.muted}>{label}</dt>
                <dd style={s.infoValue}>{value || '—'}</dd>
              </div>
            ))}
          </dl>

          {part.datasheetUrl && (
            <div style={{ ...s.row, marginTop: 12 }}>
              <a
                href={part.datasheetUrl}
                target="_blank"
                rel="noreferrer noopener"
                style={buttonStyle()}
              >
                规格书 PDF ↗
              </a>
            </div>
          )}
        </section>

        <section style={{ ...s.panel, ...s.padded }} aria-label="供货与公开目录参考">
          <h3 style={s.sectionTitle}>供货与公开目录参考</h3>
          <div style={{ ...s.spread, marginTop: 10 }}>
            <span style={s.muted}>现货库存</span>
            <strong style={numericCell}>
              {part.stockQty !== null ? `${part.stockQty.toLocaleString()} pcs` : '—'}
            </strong>
          </div>
          <div style={{ ...s.spread, marginTop: 6 }}>
            <span style={s.muted}>标准交期</span>
            <strong>{part.leadTime || '—'}</strong>
          </div>
          <div style={{ ...s.spread, marginTop: 6 }}>
            <span style={s.muted}>生命周期</span>
            <strong>{part.lifecycle || '—'}</strong>
          </div>
          <div style={{ ...s.spread, marginTop: 6 }}>
            <span style={s.muted}>合规状态</span>
            <strong>{part.rohsStatus || '—'}</strong>
          </div>

          <div style={{ ...s.stage, minHeight: 0, display: 'block', padding: '10px 12px', marginTop: 12 }}>
            <div style={s.muted}>公开目录阶梯价</div>
            <strong style={{ display: 'block', marginTop: 2 }}>{formatTierPrices(part.publicTierPrices)}</strong>
            {part.publicTierPrices.length > 0 && (
              <div style={{ ...s.muted, whiteSpace: 'pre-line', marginTop: 4 }}>
                {formatTierPrices(part.publicTierPrices, true)}
              </div>
            )}
          </div>

          <div style={s.row}>
            <button
              type="button"
              style={buttonStyle(false, compare.unavailable(part))}
              disabled={compare.unavailable(part)}
              aria-pressed={compare.selected(part)}
              onClick={() => compare.toggle(part)}
            >
              {compare.selected(part) ? '已在对比' : '加入对比'}
            </button>
            {compare.parts.length >= 2 && (
              <button type="button" style={buttonStyle()} onClick={() => setComparing(true)}>
                查看对比
              </button>
            )}
            {part.datasheetUrl && (
              <a
                href={part.datasheetUrl}
                target="_blank"
                rel="noreferrer noopener"
                style={buttonStyle()}
              >
                打开规格书 ↗
              </a>
            )}
          </div>
        </section>
      </div>

      <section style={s.panel} aria-label="完整电气参数">
        <div style={s.sectionHeader}>
          <h3 style={s.sectionTitle}>完整电气参数</h3>
          <span style={s.pill}>{part.parameters.length}</span>
        </div>
        {part.parameters.length > 0 ? (
          <ScrollableTable label="完整电气参数表" style={s.tableWrap}>
            <Table style={s.table}>
              <TableHeader>
                <TableRow>
                  <TableHead scope="col" style={s.th}>参数项</TableHead>
                  <TableHead scope="col" style={s.th}>规格值</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {part.parameters.map((param) => (
                  <TableRow key={param.key}>
                    <TableCell style={{ ...s.td, fontWeight: 500, width: '36%' }}>{param.label}</TableCell>
                    <TableCell style={s.td}>{param.value}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </ScrollableTable>
        ) : (
          <div style={s.empty}>暂无公开电气参数</div>
        )}
      </section>

      {comparing && <PartCompareModal parts={compare.parts} onClose={() => setComparing(false)} />}
    </div>
  );
}

export function ExternalPartDrawerBody({ part }: { part: ExternalPart }) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const title = [part.manufacturer, part.mpn].filter(Boolean).join(' ') || part.externalPartNo;
  const temp = operatingTemperature(part);
  const showPhoto = Boolean(part.photoUrl && !photoFailed);

  return (
    <div style={{ display: 'grid', gap: 14 }} data-ext-part-drawer-body={part.externalPartNo}>
      <div style={s.row}>
        <span style={s.pill}>{PROVIDER_LABELS[part.provider]}</span>
        {part.lifecycle && <span style={s.pill}>{part.lifecycle}</span>}
        {part.rohsStatus && <span style={s.pill}>{part.rohsStatus}</span>}
      </div>

      {showPhoto && (
        <div style={{ ...s.stage, minHeight: 112, marginBottom: 0, padding: 10 }}>
          <img
            src={part.photoUrl ?? undefined}
            alt={title}
            onError={() => setPhotoFailed(true)}
            style={{ maxWidth: '100%', maxHeight: 132, objectFit: 'contain', borderRadius: 4 }}
          />
        </div>
      )}

      <dl style={{ ...s.infoGrid, margin: 0 }}>
        <div>
          <dt style={s.muted}>封装</dt>
          <dd style={s.infoValue}>{part.packageCode || '—'}</dd>
        </div>
        <div>
          <dt style={s.muted}>工作温区</dt>
          <dd style={s.infoValue}>{temp || '—'}</dd>
        </div>
        <div>
          <dt style={s.muted}>现货库存</dt>
          <dd style={{ ...s.infoValue, ...numericCell }}>
            {part.stockQty !== null ? `${part.stockQty.toLocaleString()} pcs` : '—'}
          </dd>
        </div>
        <div>
          <dt style={s.muted}>标准交期</dt>
          <dd style={s.infoValue}>{part.leadTime || '—'}</dd>
        </div>
      </dl>

      <div style={{ ...s.stage, minHeight: 0, display: 'block', padding: '10px 12px', marginBottom: 0 }}>
        <div style={s.muted}>公开目录参考价</div>
        <strong style={{ display: 'block', marginTop: 2 }}>{formatTierPrices(part.publicTierPrices)}</strong>
        {part.publicTierPrices.length > 0 && (
          <div style={{ ...s.muted, whiteSpace: 'pre-line', marginTop: 4 }}>
            {formatTierPrices(part.publicTierPrices, true)}
          </div>
        )}
      </div>

      {part.datasheetUrl && (
        <div>
          <a
            href={part.datasheetUrl}
            target="_blank"
            rel="noreferrer noopener"
            style={buttonStyle()}
          >
            规格书 PDF ↗
          </a>
        </div>
      )}

      <section style={s.panel} aria-label="核心参数">
        <div style={s.sectionHeader}>
          <h3 style={s.sectionTitle}>核心参数</h3>
          <span style={s.pill}>{part.parameters.length}</span>
        </div>
        {part.parameters.length > 0 ? (
          <Table style={s.table}>
            <TableBody>
              {part.parameters.map((param) => (
                <TableRow key={param.key}>
                  <TableCell style={{ ...s.td, color: 'var(--muted-foreground)', width: '42%' }}>{param.label}</TableCell>
                  <TableCell style={{ ...s.td, fontWeight: 500 }}>{param.value}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div style={s.empty}>暂无公开核心参数</div>
        )}
      </section>
    </div>
  );
}

export function ExternalPartStandaloneDrawer({
  part,
  canImport,
  onClose,
  onExpandDetail,
  onImport,
}: {
  part: ExternalPart | null;
  canImport: boolean;
  onClose: () => void;
  onExpandDetail: (part: ExternalPart) => void;
  onImport: (part: ExternalPart) => void;
}) {
  const title = part ? ([part.manufacturer, part.mpn].filter(Boolean).join(' ') || part.externalPartNo) : '';
  const subtitle = part
    ? [PROVIDER_LABELS[part.provider], part.externalPartNo, part.packageCode].filter(Boolean).join(' · ')
    : '';

  return (
    <DetailSheet
      open={Boolean(part)}
      swapKey={part ? `ext-part:${partKey(part)}` : ''}
      title={title}
      subtitle={subtitle}
      headerAction={part && (
        <button
          type="button"
          className="cs-sheet-ghost-action"
          data-sheet-expand-detail="true"
          onClick={() => onExpandDetail(part)}
        >
          <svg
            viewBox="0 0 16 16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            width="14"
            height="14"
            aria-hidden="true"
          >
            <path d="M9.5 2.5h4v4M13.5 2.5L8.75 7.25M6.5 13.5h-4v-4M2.5 13.5l4.75-4.75" />
          </svg>
          <span>完整详情</span>
        </button>
      )}
      body={part ? <ExternalPartDrawerBody part={part} /> : null}
      footer={part ? (
        <div className="plm-detail-actions">
          {canImport && (
            <button
              type="button"
              className="cs-btn cs-btn--primary"
              data-ext-drawer-import={part.externalPartNo}
              onClick={() => onImport(part)}
            >
              一键引入
            </button>
          )}
          {part.datasheetUrl && (
            <a
              href={part.datasheetUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="cs-btn cs-btn--secondary"
            >
              规格书 PDF ↗
            </a>
          )}
        </div>
      ) : null}
      onRequestClose={onClose}
    />
  );
}
