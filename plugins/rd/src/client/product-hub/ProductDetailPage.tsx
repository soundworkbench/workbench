import { useProductHubStyles } from './productHubStyles';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { APIClientLike } from '@nocobase/client';
import {
  Button,
  StatusPill,
  Table,
  WorkbenchEmpty,
  WorkbenchError,
  WorkbenchLoading,
} from '@soundworkbench/workbench-kit/patterns';
import {
  ArrowRight,
  ChevronLeft,
  ExternalLink,
  FileText,
  Layers,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import type {
  BomLinkedDocsEntry,
  RdDataGapRegistryItem,
  RdProductRecord,
  RdProductVersionRecord,
  UnlinkedProjectSummary,
} from '../../shared/product-workbench/types';
import type {
  BusinessCaseRecord,
  PostLaunchReviewRecord,
} from '../../shared/commercial-loop/types';
import type { IpdIssueRecord, IpdRequirementRecord } from '../../shared/ipd-ops/index';
import type {
  PlmBomResponse,
  PlmComplianceCert,
  PlmEcn,
  PlmEcr,
  PlmQualityIssue,
} from '../../shared/plm/index';
import { useWorkbenchCapabilities } from '../access-control/AccessControlContext';
import { formatProjectDisplayName, isInternalSyncCode } from '../ui/formatFileSize';
import { errorText } from '../api/feedback';
import { getCached, invalidateSwr, swrFetch, useSwrScopeKey } from '../api/routeCache';
import { RdSelect } from '../ui/RdSelect';
import {
  CANONICAL_LINE_MAP,
  resolveClientCanonicalLineCode,
} from './canonicalLines';
import {
  DATA_GAP_STATUS_LABELS,
  formatMoneyKOrGap,
  formatPctOrGap,
  LIFECYCLE_KIND_LABELS,
  LIFECYCLE_STAGE_LABELS,
  PRODUCT_MATURITY_LABELS,
  useProductHubApi,
  VERSION_TRACK_LABELS,
  type DataGapRegistryListResponse,
  type GrowthSummaryResponse,
  type ProductCatalogListResponse,
  type ProductDetailResponse,
  type ProductMaturityCode,
  type RdProductImageRecord,
  type RdProductItem,
} from './productHubApi';
import {
  ProductThumbImage,
  readFileAsBase64,
  validateProductImageFile,
} from './ProductThumbImage';
import {
  ProductProjectLinksSection,
  ProductVersionsLedger,
} from './ProductVersionsAndLinks';

export const PRODUCT_DETAIL_TABS = [
  { key: 'overview', label: '概览' },
  { key: 'business-case', label: '商业论证' },
  { key: 'requirements', label: '需求' },
  { key: 'projects', label: '项目' },
  { key: 'versions', label: '版本' },
  { key: 'bom', label: 'BOM' },
  { key: 'changes', label: '变更' },
  { key: 'quality', label: '质量' },
  { key: 'growth', label: '增长' },
] as const;

export type ProductDetailTabKey = (typeof PRODUCT_DETAIL_TABS)[number]['key'];

export interface ProductDetailPageProps {
  productId: string;
  apiClient?: APIClientLike | null;
  initialTab?: ProductDetailTabKey;
  canWrite?: boolean;
  canViewBusinessFinancials?: boolean;
  onBack: () => void;
  onOpenProject?: (workItemId: string) => void;
  onNavigatePlmBom?: (target: {
    bomKey?: string | null;
    material?: string | null;
    plant?: string | null;
  }) => void;
  onNavigateGrowth?: (
    productId: string,
    section: 'performance' | 'launch' | 'value-prop' | 'attribution',
  ) => void;
  onNavigatePath?: (path: string) => void;
  onToast?: (msg: string) => void;
}

const SCENARIO_ZH: Record<string, string> = {
  base: '基准',
  bull: '乐观',
  bear: '保守',
};

const BC_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'neutral' }> = {
  draft: { label: '草稿', tone: 'neutral' },
  under_review: { label: '评审中', tone: 'info' },
  baseline_frozen: { label: '基线冻结', tone: 'ok' },
  superseded: { label: '已替代', tone: 'warn' },
};

const PLR_COMPLETENESS_ZH: Record<string, { label: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  verified: { label: '已核验', tone: 'ok' },
  partial: { label: '待核实', tone: 'warn' },
  unconnected: { label: '未接入', tone: 'neutral' },
};

const PLR_WINDOW_ZH: Record<string, string> = {
  day_90: '上市 90 天',
  day_180: '上市 180 天',
  day_365: '上市 365 天',
};

const REQ_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' }> = {
  draft: { label: '草稿', tone: 'neutral' },
  open: { label: '待评审', tone: 'info' },
  pending: { label: '待处理', tone: 'neutral' },
  review: { label: '评审中', tone: 'info' },
  in_review: { label: '评审中', tone: 'info' },
  approved: { label: '已批准', tone: 'ok' },
  in_progress: { label: '开发中', tone: 'info' },
  doing: { label: '进行中', tone: 'info' },
  done: { label: '已完成', tone: 'ok' },
  completed: { label: '已完成', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  cancelled: { label: '已取消', tone: 'neutral' },
  archived: { label: '已归档', tone: 'neutral' },
};

const CHANGE_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' }> = {
  draft: { label: '草稿', tone: 'neutral' },
  submitted: { label: '已提交', tone: 'info' },
  open: { label: '待处理', tone: 'info' },
  pending: { label: '待审批', tone: 'warn' },
  under_review: { label: '评审中', tone: 'info' },
  in_review: { label: '评审中', tone: 'info' },
  reviewing: { label: '评审中', tone: 'info' },
  approved: { label: '已批准', tone: 'ok' },
  rejected: { label: '已驳回', tone: 'danger' },
  implemented: { label: '已实施', tone: 'ok' },
  released: { label: '已发布', tone: 'ok' },
  effective: { label: '已生效', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  cancelled: { label: '已取消', tone: 'neutral' },
};

const ISSUE_STATUS_ZH: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' }> = {
  open: { label: '待处理', tone: 'warn' },
  new: { label: '新建', tone: 'info' },
  pending: { label: '待处理', tone: 'warn' },
  triaged: { label: '已分诊', tone: 'info' },
  assigned: { label: '已指派', tone: 'info' },
  in_progress: { label: '处理中', tone: 'info' },
  investigating: { label: '排查中', tone: 'info' },
  fixing: { label: '修复中', tone: 'info' },
  resolved: { label: '已解决', tone: 'ok' },
  verified: { label: '已验证', tone: 'ok' },
  closed: { label: '已关闭', tone: 'ok' },
  reopened: { label: '重开', tone: 'danger' },
  rejected: { label: '已驳回', tone: 'neutral' },
  wontfix: { label: '暂不修复', tone: 'neutral' },
  deferred: { label: '延期处理', tone: 'neutral' },
};

function resolveStatusMeta(
  map: Record<string, { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' }>,
  raw: string | null | undefined,
  fallbackTone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' = 'neutral',
): { label: string; tone: 'ok' | 'info' | 'warn' | 'danger' | 'neutral' } {
  const value = (raw ?? '').trim();
  if (!value) return { label: '未知', tone: 'neutral' };
  const key = value.toLowerCase();
  if (map[key]) return map[key]!;
  if (value === '已生效' || value === '已关闭' || value === '已完成' || value === '已发布') {
    return { label: value, tone: 'ok' };
  }
  if (value === '已驳回' || value === '已作废') {
    return { label: value, tone: 'danger' };
  }
  return { label: value, tone: fallbackTone };
}

const BOM_TREE_BASE_LEFT = 12;
const BOM_TREE_INDENT_STEP = 18;

interface BomTreeGuideInfo {
  depth: number;
  passThroughs: Array<{ depth: number; left: number }>;
  elbow: { left: number; width: number } | null;
  stemLeft: number | null;
  contentPadLeft: number;
}

function computeBomTreeGuides(rows: ReadonlyArray<{ lvl: number }>): BomTreeGuideInfo[] {
  return rows.map((row, idx) => {
    const depth = Math.max(0, (row.lvl ?? 1) - 1);
    const nextRow = rows[idx + 1];
    const hasChildren = Boolean(nextRow && Math.max(0, (nextRow.lvl ?? 1) - 1) > depth);
    const passThroughs: Array<{ depth: number; left: number }> = [];
    for (let anc = 0; anc < depth - 1; anc++) {
      let hasMoreAtAnc = false;
      for (let j = idx + 1; j < rows.length; j++) {
        const jDepth = Math.max(0, (rows[j]!.lvl ?? 1) - 1);
        if (jDepth <= anc) break;
        if (jDepth === anc + 1) {
          hasMoreAtAnc = true;
          break;
        }
      }
      if (hasMoreAtAnc) {
        passThroughs.push({
          depth: anc,
          left: BOM_TREE_BASE_LEFT + anc * BOM_TREE_INDENT_STEP + 6,
        });
      }
    }
    const contentPadLeft = BOM_TREE_BASE_LEFT + depth * BOM_TREE_INDENT_STEP;
    const elbow =
      depth > 0
        ? {
            left: BOM_TREE_BASE_LEFT + (depth - 1) * BOM_TREE_INDENT_STEP + 6,
            width: Math.max(8, BOM_TREE_INDENT_STEP - 6),
          }
        : null;
    const stemLeft = hasChildren ? BOM_TREE_BASE_LEFT + depth * BOM_TREE_INDENT_STEP + 6 : null;
    return { depth, passThroughs, elbow, stemLeft, contentPadLeft };
  });
}

function matchesProductScope(
  haystack: readonly (string | null | undefined)[],
  tokens: readonly string[],
): boolean {
  if (tokens.length === 0) return false;
  const joined = haystack
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .join(' ')
    .toLowerCase();
  if (!joined) return false;
  return tokens.some((tok) => joined.includes(tok));
}

export const ProductDetailPage: React.FC<ProductDetailPageProps> = ({
  productId,
  apiClient,
  initialTab = 'overview',
  canWrite: canWriteProp,
  canViewBusinessFinancials: canViewFinancialsProp,
  onBack,
  onOpenProject,
  onNavigatePlmBom,
  onNavigateGrowth,
  onNavigatePath,
  onToast,
}) => {
  const navigateToPath = useCallback(
    (path: string) => {
      if (onNavigatePath) {
        onNavigatePath(path);
        return;
      }
      if (typeof window !== 'undefined' && window.history && typeof window.history.pushState === 'function') {
        window.history.pushState(window.history.state, '', path);
        window.dispatchEvent(new PopStateEvent('popstate'));
      }
    },
    [onNavigatePath],
  );
  useProductHubStyles();
  const api = useProductHubApi(apiClient);
  const swrScopeKey = useSwrScopeKey();
  const { capabilities } = useWorkbenchCapabilities();
  const canWrite = canWriteProp ?? capabilities.canWriteWorkbench;
  const canViewBusinessFinancials =
    canViewFinancialsProp ?? capabilities.canViewBusinessFinancials;

  const trimmedProductId = String(productId).trim();
  const detailCacheKey = `product:detail:${trimmedProductId}`;
  const cachedDetail = getCached<ProductDetailResponse>(swrScopeKey, detailCacheKey);
  const cachedCatalog = getCached<ProductCatalogListResponse>(swrScopeKey, 'product:catalog');
  const cachedGaps = getCached<DataGapRegistryListResponse>(swrScopeKey, 'biz:gaps:all');

  const [activeTab, setActiveTab] = useState<ProductDetailTabKey>(initialTab);
  const [detail, setDetail] = useState<ProductDetailResponse | null>(() => cachedDetail ?? null);
  const [unlinkedProjects, setUnlinkedProjects] = useState<UnlinkedProjectSummary[]>(
    () => cachedCatalog?.unlinkedProjects ?? [],
  );
  const [loading, setLoading] = useState(!cachedDetail);
  const [error, setError] = useState<string | null>(null);
  const hasDetailRef = useRef(Boolean(cachedDetail));
  hasDetailRef.current = Boolean(detail);

  // Overview data gaps
  const [dataGaps, setDataGaps] = useState<RdDataGapRegistryItem[]>(() => cachedGaps?.items ?? []);

  // Controlled Product Images (3-tier hero + multi-image gallery + authorized upload)
  const [productImages, setProductImages] = useState<RdProductImageRecord[]>(
    () => cachedDetail?.images ?? [],
  );
  const [selectedImageId, setSelectedImageId] = useState<number | null>(null);
  const [imageBusy, setImageBusy] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [imageCacheBust, setImageCacheBust] = useState(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadAsPrimaryRef = useRef<boolean>(true);

  // Business Case + PLR (strictly gated by canViewBusinessFinancials!)
  const [bcLoading, setBcLoading] = useState(false);
  const [businessCases, setBusinessCases] = useState<BusinessCaseRecord[]>([]);
  const [plrReviews, setPlrReviews] = useState<PostLaunchReviewRecord[]>([]);

  // Requirements
  const [reqLoading, setReqLoading] = useState(false);
  const [requirements, setRequirements] = useState<IpdRequirementRecord[]>([]);

  // BOM + Linked Docs
  const [selectedVersionId, setSelectedVersionId] = useState<string>('');
  const [bomLoading, setBomLoading] = useState(false);
  const [bomData, setBomData] = useState<PlmBomResponse | null>(null);
  const [bomLinkedDocs, setBomLinkedDocs] = useState<Record<string, BomLinkedDocsEntry>>({});
  const [bomError, setBomError] = useState<string | null>(null);

  // Changes (ECR / ECN)
  const [changesLoading, setChangesLoading] = useState(false);
  const [ecrs, setEcrs] = useState<PlmEcr[]>([]);
  const [ecns, setEcns] = useState<PlmEcn[]>([]);

  // Quality & Compliance & EOL
  const [qualityLoading, setQualityLoading] = useState(false);
  const [qualityIssues, setQualityIssues] = useState<PlmQualityIssue[]>([]);
  const [projectIssues, setProjectIssues] = useState<IpdIssueRecord[]>([]);
  const [certs, setCerts] = useState<PlmComplianceCert[]>([]);

  // Growth Summary
  const [growthLoading, setGrowthLoading] = useState(false);
  const [growthSummary, setGrowthSummary] = useState<GrowthSummaryResponse | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [productId, initialTab]);

  const loadDetail = useCallback(async (forceRefresh = false) => {
    if (!hasDetailRef.current) setLoading(true);
    setError(null);
    try {
      const trimmed = String(productId).trim();
      const lookup = /^\d+$/.test(trimmed)
        ? { id: Number.parseInt(trimmed, 10) }
        : { product_code: trimmed };

      // Run detail, catalog, and data-gap fetches in parallel (zero sequential waterfall!)
      const [detailOutcome, catRes, gapsRes] = await Promise.all([
        swrFetch(
          swrScopeKey,
          `product:detail:${trimmed}`,
          ({ forceRefresh: force }) =>
            api.getProductDetail({ ...lookup, ...(force ? { refresh: '1' as const } : {}) }),
          { forceRefresh },
        )
          .then((value) => ({ ok: true as const, value }))
          .catch((err) => ({ ok: false as const, err })),
        swrFetch(
          swrScopeKey,
          'product:catalog',
          ({ forceRefresh: force }) => api.listProductCatalog(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ).catch(() => null),
        swrFetch(
          swrScopeKey,
          'biz:gaps:all',
          ({ forceRefresh: force }) => api.listDataGapRegistry(force ? { refresh: '1' } : undefined),
          { forceRefresh },
        ).catch(() => null),
      ]);

      let resolvedDetail: ProductDetailResponse | null = null;
      if (detailOutcome.ok) {
        resolvedDetail = detailOutcome.value;
      } else {
        // Fallback for read-through ontology/planning product not yet materialized in rd_products
        const match = catRes?.items.find(
          (item) =>
            (item.id !== null && String(item.id) === trimmed) || item.product_code === trimmed,
        );
        if (!match) throw detailOutcome.err;
        resolvedDetail = {
          product: match,
          versions: [],
          projectLinks: [],
          linkedProjects: [],
          financialsRestricted: catRes?.financialsRestricted ?? !canViewBusinessFinancials,
        };
      }

      hasDetailRef.current = true;
      setDetail(resolvedDetail);
      if (catRes) setUnlinkedProjects(catRes.unlinkedProjects ?? []);
      if (gapsRes) setDataGaps(gapsRes.items ?? []);
      if (resolvedDetail.versions.length > 0) {
        setSelectedVersionId((prev) => {
          if (prev && resolvedDetail!.versions.some((v) => String(v.id) === prev)) return prev;
          const preferred =
            resolvedDetail!.versions.find((v) => v.version_track === 'on_sale') ??
            resolvedDetail!.versions[0]!;
          return String(preferred.id);
        });
      } else {
        setSelectedVersionId('');
      }
    } catch (err) {
      setError(errorText(err, '无法加载产品详情'));
    } finally {
      setLoading(false);
    }
  }, [api, productId, canViewBusinessFinancials, swrScopeKey]);

  const invalidateAndReload = useCallback(async () => {
    invalidateSwr('product:');
    invalidateSwr('biz:');
    await loadDetail(true);
  }, [loadDetail]);

  useEffect(() => {
    void loadDetail(false);
  }, [loadDetail]);

  const product: RdProductItem | null = detail?.product ?? null;
  const versions = detail?.versions ?? [];
  const projectLinks = detail?.projectLinks ?? [];
  const linkedProjects = detail?.linkedProjects ?? [];

  const reloadImages = useCallback(
    async (code: string) => {
      try {
        const res = await api.listProductImages(code);
        const list = res?.items ?? [];
        setProductImages(list);
        const primary = list.find((img) => img.is_primary) ?? list[0] ?? null;
        setSelectedImageId((prev) =>
          prev && list.some((img) => img.id === prev) ? prev : primary?.id ?? null,
        );
      } catch {
        // Keep existing image state when image list endpoint is absent in legacy mocks
      }
    },
    [api],
  );

  useEffect(() => {
    if (!product?.product_code) {
      setProductImages([]);
      setSelectedImageId(null);
      return;
    }
    if (Array.isArray(detail?.images)) {
      setProductImages(detail.images);
      const primary = detail.images.find((img) => img.is_primary) ?? detail.images[0] ?? null;
      setSelectedImageId(primary?.id ?? null);
    }
    void reloadImages(product.product_code);
  }, [product?.product_code, detail?.images, reloadImages]);

  const activeImage: RdProductImageRecord | null = useMemo(() => {
    if (productImages.length === 0) return null;
    if (selectedImageId !== null) {
      const found = productImages.find((img) => img.id === selectedImageId);
      if (found) return found;
    }
    return productImages.find((img) => img.is_primary) ?? productImages[0] ?? null;
  }, [productImages, selectedImageId]);

  const heroImageId =
    activeImage?.id ??
    (typeof product?.primary_image_id === 'number' ? product.primary_image_id : null) ??
    (typeof product?.primaryImageId === 'number' ? product.primaryImageId : null);

  const heroHasImage = Boolean(
    heroImageId || product?.has_image || product?.hasImage || productImages.length > 0,
  );

  const triggerUploadPicker = (asPrimary: boolean) => {
    setImageError(null);
    uploadAsPrimaryRef.current = asPrimary;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handleImageFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !product) return;
    setImageError(null);

    const validation = validateProductImageFile(file);
    if (!validation.ok) {
      setImageError(validation.message);
      return;
    }

    setImageBusy(true);
    try {
      const base64 = await readFileAsBase64(file);
      const uploaded = await api.uploadProductImage({
        product_code: product.product_code,
        product_id: product.id,
        content_base64: base64,
        mime_type: validation.mimeType,
        is_primary: uploadAsPrimaryRef.current,
        image_role: uploadAsPrimaryRef.current ? 'primary' : 'gallery',
        alt_text: product.display_name,
      });
      invalidateSwr('product:');
      setImageCacheBust((n) => n + 1);
      await reloadImages(product.product_code);
      if (uploaded?.id) setSelectedImageId(uploaded.id);
      onToast?.(uploadAsPrimaryRef.current ? '已更新受控产品主图' : '已添加产品图库图片');
    } catch (err) {
      setImageError(errorText(err, '上传产品图片失败'));
    } finally {
      setImageBusy(false);
    }
  };

  const handleSetPrimaryImage = async (img: RdProductImageRecord) => {
    if (!product || img.is_primary) return;
    setImageBusy(true);
    setImageError(null);
    try {
      await api.setPrimaryProductImage({
        id: img.id,
        expected_lock_version: img.lock_version,
      });
      invalidateSwr('product:');
      setImageCacheBust((n) => n + 1);
      await reloadImages(product.product_code);
      onToast?.('已切换产品主图');
    } catch (err) {
      setImageError(errorText(err, '设置主图失败'));
    } finally {
      setImageBusy(false);
    }
  };

  const handleDeleteImage = async (img: RdProductImageRecord) => {
    if (!product) return;
    setImageBusy(true);
    setImageError(null);
    try {
      await api.deleteProductImage({
        id: img.id,
        expected_lock_version: img.lock_version,
      });
      invalidateSwr('product:');
      setImageCacheBust((n) => n + 1);
      await reloadImages(product.product_code);
      onToast?.('已删除产品图片');
    } catch (err) {
      setImageError(errorText(err, '删除产品图片失败'));
    } finally {
      setImageBusy(false);
    }
  };

  const scopeTokens = useMemo(() => {
    if (!product) return [] as string[];
    const set = new Set<string>();
    const add = (val?: string | null) => {
      if (val && val.trim()) set.add(val.trim().toLowerCase());
    };
    add(product.product_code);
    add(product.primary_sap_code);
    for (const v of versions) {
      add(v.bom_key);
      add(v.version_code);
    }
    for (const l of projectLinks) {
      add(l.project_work_item_id);
    }
    return Array.from(set);
  }, [product, versions, projectLinks]);

  const selectedVersion: RdProductVersionRecord | null = useMemo(
    () => versions.find((v) => String(v.id) === selectedVersionId) ?? null,
    [versions, selectedVersionId],
  );

  // Tab 2: Business Case + 90d PLR (STRICTLY zero requests when !canViewBusinessFinancials)
  useEffect(() => {
    if (activeTab !== 'business-case' || !product) return;
    if (!canViewBusinessFinancials) {
      setBusinessCases([]);
      setPlrReviews([]);
      return;
    }
    let cancelled = false;
    setBcLoading(true);
    Promise.all([
      api.listBusinessCases().catch(() => ({ items: [], total: 0 })),
      api
        .listPostLaunchReviews(product.id !== null ? { product_id: product.id } : {})
        .catch(() => ({ items: [], total: 0 })),
    ])
      .then(([bcRes, plrRes]) => {
        if (cancelled) return;
        const linkedIds = new Set(projectLinks.map((l) => l.project_work_item_id.toLowerCase()));
        const filteredBc = (bcRes.items ?? []).filter((bc) => {
          if (product.id !== null && bc.product_id === product.id) return true;
          if (linkedIds.has(bc.project_code.toLowerCase())) return true;
          return bc.project_code.toLowerCase() === product.product_code.toLowerCase();
        });
        setBusinessCases(filteredBc);
        setPlrReviews(plrRes.items ?? []);
      })
      .finally(() => {
        if (!cancelled) setBcLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, projectLinks, canViewBusinessFinancials, api]);

  // Tab 3: Requirements aggregated across explicitly linked projects + product code
  useEffect(() => {
    if (activeTab !== 'requirements' || !product) return;
    let cancelled = false;
    setReqLoading(true);
    const linkedIds = Array.from(new Set(projectLinks.map((l) => l.project_work_item_id)));
    const calls = [
      ...linkedIds.map((wid) =>
        api.listIpdRequirements({ projectId: wid }).catch(() => ({ items: [], total: 0 })),
      ),
      api
        .listIpdRequirements({ q: product.product_code })
        .catch(() => ({ items: [], total: 0 })),
    ];
    Promise.all(calls)
      .then((results) => {
        if (cancelled) return;
        const dedup = new Map<string, IpdRequirementRecord>();
        for (const res of results) {
          for (const item of res.items ?? []) {
            dedup.set(String(item.id), item);
          }
        }
        setRequirements(Array.from(dedup.values()));
      })
      .finally(() => {
        if (!cancelled) setReqLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, projectLinks, api]);

  // Tab 6: BOM + Single-batch Linked Docs (plmBom + plmBomLinkedDocs)
  useEffect(() => {
    if (activeTab !== 'bom' || !product) return;
    const bomKey = selectedVersion?.bom_key ?? undefined;
    const plant = selectedVersion?.bom_plant ?? undefined;
    const targetMaterial = product.primary_sap_code ?? product.product_code;
    if (!bomKey && !targetMaterial) {
      setBomData(null);
      setBomLinkedDocs({});
      return;
    }
    let cancelled = false;
    setBomLoading(true);
    setBomError(null);
    api
      .getPlmBom({
        bomKey,
        plant,
        productId: targetMaterial,
        maxDepth: 4,
      })
      .then(async (res) => {
        if (cancelled) return;
        setBomData(res);
        const sapCodes = Array.from(
          new Set(
            [
              product.primary_sap_code,
              res?.bom?.material,
              ...(res?.rows ?? []).map((r) => r.sap),
            ].filter((s): s is string => Boolean(s && s.trim())),
          ),
        );
        if (sapCodes.length > 0) {
          const linkedRes = await api
            .getBomLinkedDocs(sapCodes)
            .catch(() => ({ items: [], bySapCode: {}, requestedCount: 0 }));
          if (!cancelled) {
            setBomLinkedDocs(linkedRes.bySapCode ?? {});
          }
        } else {
          setBomLinkedDocs({});
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setBomData(null);
        setBomLinkedDocs({});
        setBomError(errorText(err, '当前版本尚未关联有效 BOM 结构'));
      })
      .finally(() => {
        if (!cancelled) setBomLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, selectedVersion, api]);

  // Tab 7: Changes (ECR + ECN)
  useEffect(() => {
    if (activeTab !== 'changes' || !product) return;
    let cancelled = false;
    setChangesLoading(true);
    Promise.all([
      api.listPlmEcrs().catch(() => ({ items: [], total: 0 })),
      api.listPlmEcns().catch(() => ({ items: [], total: 0 })),
    ])
      .then(([ecrRes, ecnRes]) => {
        if (cancelled) return;
        const matchedEcrs = (ecrRes.items ?? []).filter((e) =>
          matchesProductScope(
            [
              e.title,
              ...e.targetMaterials,
              ...e.affectedProducts.flatMap((a) => [a.material, a.name, a.sourceSap]),
            ],
            scopeTokens,
          ),
        );
        const matchedEcns = (ecnRes.items ?? []).filter((e) =>
          matchesProductScope(
            [
              e.title,
              e.feishuProjId,
              ...e.impact,
              ...e.changes.map((c) => c.sap),
            ],
            scopeTokens,
          ),
        );
        setEcrs(matchedEcrs);
        setEcns(matchedEcns);
      })
      .finally(() => {
        if (!cancelled) setChangesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, scopeTokens, api]);

  // Tab 8: Quality + Compliance Certs + Linked Project Defects + EOL Readiness
  useEffect(() => {
    if (activeTab !== 'quality' || !product) return;
    let cancelled = false;
    setQualityLoading(true);
    const linkedIds = Array.from(new Set(projectLinks.map((l) => l.project_work_item_id)));
    Promise.all([
      api
        .listPlmQualityIssues(
          product.primary_sap_code ? { material: product.primary_sap_code } : {},
        )
        .catch(() => ({ items: [], total: 0, openCount: 0, criticalOpenCount: 0 })),
      api
        .listPlmCerts(product.primary_sap_code ? { material: product.primary_sap_code } : {})
        .catch(() => ({ items: [], total: 0, validCount: 0, expiringSoonCount: 0, expiredCount: 0 })),
      ...linkedIds.map((wid) =>
        api.listIpdIssues({ projectId: wid }).catch(() => ({ items: [], total: 0 })),
      ),
    ])
      .then(([qRes, cRes, ...issueResults]) => {
        if (cancelled) return;
        const scopedQuality = (qRes.items ?? []).filter((q) =>
          matchesProductScope([q.material, q.projectWorkItemId, q.title], scopeTokens),
        );
        const scopedCerts = (cRes.items ?? []).filter((c) =>
          matchesProductScope([c.material, c.productName], scopeTokens),
        );
        const dedupIssues = new Map<string, IpdIssueRecord>();
        for (const res of issueResults) {
          for (const item of res.items ?? []) {
            dedupIssues.set(String(item.id), item);
          }
        }
        setQualityIssues(scopedQuality);
        setCerts(scopedCerts);
        setProjectIssues(Array.from(dedupIssues.values()));
      })
      .finally(() => {
        if (!cancelled) setQualityLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, projectLinks, scopeTokens, api]);

  // Tab 9: Growth summary (includeFinancials strictly follows canViewBusinessFinancials)
  useEffect(() => {
    if (activeTab !== 'growth' || !product) return;
    let cancelled = false;
    setGrowthLoading(true);
    api
      .getGrowthSummary({ includeFinancials: canViewBusinessFinancials })
      .then((res) => {
        if (!cancelled) setGrowthSummary(res);
      })
      .catch(() => {
        if (!cancelled) setGrowthSummary(null);
      })
      .finally(() => {
        if (!cancelled) setGrowthLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, product, canViewBusinessFinancials, api]);

  const visibleOverviewDataGaps = useMemo(() => {
    if (canViewBusinessFinancials) return dataGaps;
    return dataGaps.filter((g) => !g.is_financial);
  }, [dataGaps, canViewBusinessFinancials]);

  const onSaleVersionCount = versions.filter((v) => v.version_track === 'on_sale').length;
  const inDevVersionCount = versions.filter(
    (v) => v.version_track === 'in_dev' || v.version_track === 'pilot',
  ).length;

  if (loading) {
    return (
      <section className="rd-ph-detail" data-product-detail-page="loading">
        <header className="rd-ph-topbar">
          <div className="rd-ph-topbar-left">
            <button type="button" className="rd-ph-back-btn" onClick={onBack}>
              <ChevronLeft size={14} aria-hidden="true" />
              <span>产品</span>
            </button>
          </div>
        </header>
        <div className="rd-ph-tab-body">
          <WorkbenchLoading message="正在加载产品全景档案…" />
        </div>
      </section>
    );
  }

  if (error || !product) {
    return (
      <section className="rd-ph-detail" data-product-detail-page="error">
        <header className="rd-ph-topbar">
          <div className="rd-ph-topbar-left">
            <button type="button" className="rd-ph-back-btn" onClick={onBack}>
              <ChevronLeft size={14} aria-hidden="true" />
              <span>产品</span>
            </button>
          </div>
        </header>
        <div className="rd-ph-tab-body">
          <WorkbenchError
            message={error ?? `未找到标识为 ${productId} 的产品档案`}
            retryLabel="重试"
            onRetry={() => void loadDetail()}
          />
        </div>
      </section>
    );
  }

  const kindMeta = LIFECYCLE_KIND_LABELS[product.lifecycle_kind];
  const stageMeta = LIFECYCLE_STAGE_LABELS[product.lifecycle_stage];
  const navProductKey = product.id !== null ? String(product.id) : product.product_code;
  const canonicalLine = resolveClientCanonicalLineCode(
    product.planning_line_code,
    product.family_code,
    product.parent_line_name,
  );
  const canonicalLineDisplay = canonicalLine
    ? CANONICAL_LINE_MAP[canonicalLine].displayName
    : product.parent_line_name || product.planning_line_code || '未归属';
  const maturityRaw = (product.maturity_code ?? '').trim().toUpperCase();
  const maturityCode =
    maturityRaw === 'M1' || maturityRaw === 'M2' || maturityRaw === 'M3' || maturityRaw === 'M4'
      ? (maturityRaw as ProductMaturityCode)
      : null;
  const productTags = Array.isArray(product.tags_json)
    ? product.tags_json
    : Array.isArray(product.tags)
      ? product.tags
      : [];

  return (
    <section
      className="rd-ph rd-ph-detail"
      data-product-detail-page={navProductKey}
      data-product-code={product.product_code}
    >
      {/* Top Bar */}
      <header className="rd-ph-topbar">
        <div className="rd-ph-topbar-left">
          <button
            type="button"
            className="rd-ph-back-btn"
            data-product-back="true"
            onClick={onBack}
          >
            <ChevronLeft size={14} aria-hidden="true" />
            <span>产品</span>
          </button>
          <span className="rd-ph-code-mono">{product.product_code}</span>
        </div>
        <div className="rd-ph-page-actions">
          {onNavigateGrowth && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onNavigateGrowth(navProductKey, 'performance')}
            >
              <TrendingUp size={13} aria-hidden="true" />
              <span>查看商业增长</span>
            </Button>
          )}
        </div>
      </header>

      {/* Product Identity Header (clean <h1> with zero inline pills on title row) */}
      <div className="rd-ph-detail-header">
        <div>
          <h1 className="rd-ph-page-title">{product.display_name}</h1>
          <div className="rd-ph-detail-meta">
            <span>
              产品线：<strong>{canonicalLineDisplay}</strong>
            </span>
            {product.family_code && (
              <span>
                产品类：<strong>{product.family_name || product.family_code}</strong>
              </span>
            )}
            {product.series_key && (
              <span>
                系列：<strong>{product.series_name || product.series_key}</strong>
              </span>
            )}
            <span>
              规划锚点：<strong>{product.planning_product_id ?? '未绑定'}</strong>
            </span>
            <span>
              本体锚点：<strong>{product.ontology_entity_id ?? '未绑定'}</strong>
            </span>
            <span>
              主 SAP 料号：<strong>{product.primary_sap_code ?? '未绑定'}</strong>
            </span>
            <span>
              负责角色：<strong>{product.owner_role}</strong>
            </span>
          </div>
        </div>
        <div className="rd-ph-meta-chips">
          <StatusPill tone={kindMeta.tone}>{kindMeta.label}</StatusPill>
          <StatusPill tone={stageMeta.tone}>{stageMeta.label}</StatusPill>
          {maturityCode && (
            <StatusPill tone={PRODUCT_MATURITY_LABELS[maturityCode].tone}>
              {PRODUCT_MATURITY_LABELS[maturityCode].label}
            </StatusPill>
          )}
          <StatusPill tone={onSaleVersionCount > 0 ? 'ok' : 'neutral'}>
            在售版本 {onSaleVersionCount}
          </StatusPill>
          <StatusPill tone={inDevVersionCount > 0 ? 'info' : 'neutral'}>
            在研版本 {inDevVersionCount}
          </StatusPill>
          {projectLinks.length === 0 ? (
            <StatusPill tone="warn">未绑定项目</StatusPill>
          ) : (
            <StatusPill tone="info">绑定项目 {projectLinks.length}</StatusPill>
          )}
        </div>
      </div>

      {/* 9-Tab Bar (Overview + 8 Dimensions) */}
      <div className="rd-ph-tabs-bar" role="tablist" aria-label="产品详情维度页签">
        {PRODUCT_DETAIL_TABS.map((tab) => {
          const selected = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={selected}
              data-product-tab={tab.key}
              className="rd-ph-tab-btn"
              onClick={() => setActiveTab(tab.key)}
            >
              <span>{tab.label}</span>
              {tab.key === 'business-case' && !canViewBusinessFinancials && (
                <Lock size={12} aria-hidden="true" />
              )}
            </button>
          );
        })}
      </div>

      {/* Tab Panels */}
      <div
        className="rd-ph-tab-body"
        role="tabpanel"
        aria-label={PRODUCT_DETAIL_TABS.find((t) => t.key === activeTab)?.label}
        data-active-product-tab={activeTab}
      >
        {/* 1. Overview */}
        {activeTab === 'overview' && (
          <>
            <div className="rd-ph-kpi-grid">
              <div className="rd-ph-kpi-card">
                <span className="rd-ph-kpi-label">在售版本数</span>
                <span className="rd-ph-kpi-value">{onSaleVersionCount}</span>
              </div>
              <div className="rd-ph-kpi-card">
                <span className="rd-ph-kpi-label">在研 / 试产版本</span>
                <span className="rd-ph-kpi-value">{inDevVersionCount}</span>
              </div>
              <div className="rd-ph-kpi-card">
                <span className="rd-ph-kpi-label">显式绑定项目数</span>
                <span className="rd-ph-kpi-value">{projectLinks.length}</span>
              </div>
              <div className="rd-ph-kpi-card">
                <span className="rd-ph-kpi-label">退市 / EOL 状态</span>
                <span className="rd-ph-kpi-value" style={{ fontSize: 15 }}>
                  {product.eol_date ? product.eol_date : stageMeta.label}
                </span>
              </div>
            </div>

            {/* Controlled Product Image Hero (210px object-fit: contain) + Governance Card */}
            <div className="rd-ph-hero-grid">
              <div className="rd-ph-card" data-product-hero-card="true">
                <div className="rd-ph-card-head">
                  <h3 className="rd-ph-card-title">受控产品主图与图库</h3>
                  {activeImage?.is_primary && <StatusPill tone="ok">主图</StatusPill>}
                </div>

                <ProductThumbImage
                  api={api}
                  imageId={heroImageId}
                  productCode={product.product_code}
                  hasImage={heroHasImage}
                  size="detail"
                  alt={activeImage?.alt_text || product.display_name}
                  cacheBustKey={imageCacheBust}
                />

                {productImages.length > 0 && (
                  <div className="rd-ph-gallery-strip" data-product-gallery-strip="true">
                    {productImages.map((img) => {
                      const isSelected = activeImage?.id === img.id;
                      return (
                        <button
                          key={img.id}
                          type="button"
                          className="rd-ph-gallery-thumb"
                          data-selected={isSelected ? 'true' : 'false'}
                          data-gallery-image-id={img.id}
                          aria-label={img.is_primary ? '查看主图' : `查看图库图片 ${img.id}`}
                          onClick={() => setSelectedImageId(img.id)}
                        >
                          <ProductThumbImage
                            api={api}
                            imageId={img.id}
                            hasImage
                            size="thumb"
                            alt={img.alt_text || product.display_name}
                            cacheBustKey={imageCacheBust}
                          />
                        </button>
                      );
                    })}
                  </div>
                )}

                {imageError && (
                  <div className="rd-ph-error-box" role="alert" data-product-image-error="true">
                    {imageError}
                  </div>
                )}

                {canWrite && (
                  <div className="rd-ph-image-controls">
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="rd-ph-sr-only"
                      data-product-image-input="true"
                      aria-label="选择受控产品图片"
                      accept="image/png,image/jpeg,image/webp,image/avif,.png,.jpg,.jpeg,.webp,.avif"
                      onChange={(e) => void handleImageFileChange(e)}
                    />
                    <div className="rd-ph-meta-chips">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={imageBusy}
                        data-upload-product-image="true"
                        onClick={() => triggerUploadPicker(true)}
                      >
                        <Upload size={13} aria-hidden="true" />
                        <span>{imageBusy ? '上传中…' : '上传/替换主图'}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={imageBusy}
                        data-upload-gallery-image="true"
                        onClick={() => triggerUploadPicker(false)}
                      >
                        <span>添加图库</span>
                      </Button>
                    </div>
                    {activeImage && (
                      <div className="rd-ph-meta-chips">
                        {!activeImage.is_primary && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={imageBusy}
                            data-set-primary-image={activeImage.id}
                            onClick={() => void handleSetPrimaryImage(activeImage)}
                          >
                            <Star size={12} aria-hidden="true" />
                            <span>设为主图</span>
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={imageBusy}
                          data-delete-product-image={activeImage.id}
                          onClick={() => void handleDeleteImage(activeImage)}
                        >
                          <Trash2 size={12} aria-hidden="true" />
                          <span>删除</span>
                        </Button>
                      </div>
                    )}
                  </div>
                )}

                <div className="rd-ph-card-sub">
                  仅允许受控上传 PNG / JPEG / WebP / AVIF（单张 ≤ 5 MiB），经鉴权代理访问，禁止外链与 SVG。
                </div>
              </div>

              <div className="rd-ph-card">
                <h3 className="rd-ph-card-title">
                  <ShieldCheck size={15} aria-hidden="true" />
                  <span>权威身份锚点与治理信息</span>
                </h3>
                <div className="rd-ph-kv-list">
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">产品编码</span>
                    <span className="rd-ph-kv-val rd-ph-code-mono">{product.product_code}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">权威产品线</span>
                    <span className="rd-ph-kv-val">{canonicalLineDisplay}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">主档类型</span>
                    <span className="rd-ph-kv-val">{kindMeta.label}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">成熟度</span>
                    <span className="rd-ph-kv-val">
                      {maturityCode ? PRODUCT_MATURITY_LABELS[maturityCode].label : '未评定'}
                    </span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">规划产品 ID</span>
                    <span className="rd-ph-kv-val">{product.planning_product_id ?? '未绑定'}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">本体实体 ID</span>
                    <span className="rd-ph-kv-val">{product.ontology_entity_id ?? '未绑定'}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">主 SAP 料号</span>
                    <span className="rd-ph-kv-val">{product.primary_sap_code ?? '未绑定'}</span>
                  </div>
                  <div className="rd-ph-kv-item">
                    <span className="rd-ph-kv-label">质量健康标识</span>
                    <span className="rd-ph-kv-val">
                      {product.quality_health_override ?? '未接入 / 待核实'}
                    </span>
                  </div>
                </div>
                {productTags.length > 0 && (
                  <div className="rd-ph-meta-chips">
                    {productTags.map((tag) => (
                      <span key={tag} className="rd-ph-tag-chip">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
                {product.note && <div className="rd-ph-card-sub">{product.note}</div>}
              </div>
            </div>

            <div className="rd-ph-card">
              <div className="rd-ph-card-head">
                <h3 className="rd-ph-card-title">显式关联项目摘要</h3>
                <Button size="sm" variant="ghost" onClick={() => setActiveTab('projects')}>
                  管理绑定
                </Button>
              </div>
              {projectLinks.length === 0 ? (
                <div className="rd-ph-callout" data-tone="warn">
                  <StatusPill tone="warn">未绑定项目</StatusPill>
                  <span className="rd-ph-card-sub">
                    当前产品未关联研发项目，不会按名称猜测自动匹配。
                  </span>
                </div>
              ) : (
                <div className="rd-ph-meta-chips">
                  {projectLinks.map((link) => {
                    const matched = linkedProjects.find(
                      (p) => p.work_item_id === link.project_work_item_id,
                    );
                    return (
                      <Button
                        key={link.id}
                        size="sm"
                        variant="outline"
                        onClick={() => onOpenProject?.(link.project_work_item_id)}
                      >
                        {formatProjectDisplayName(link.project_work_item_id, matched?.name)}
                        <ExternalLink size={12} aria-hidden="true" />
                      </Button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rd-ph-card" data-overview-data-gaps="true">
              <div className="rd-ph-card-head">
                <div>
                  <h3 className="rd-ph-card-title">指标接入与数据缺口状态</h3>
                  <div className="rd-ph-card-sub">
                    {canViewBusinessFinancials
                      ? '包含经营与研发全口径接入状态；未接入指标显式标记「未接入」，不展示 mock 数值'
                      : '当前为工程角色视图，财务类指标项已自动隐藏隔离'}
                  </div>
                </div>
              </div>
              {visibleOverviewDataGaps.length === 0 ? (
                <WorkbenchEmpty message="暂无数据缺口登记项" />
              ) : (
                <Table aria-label="产品指标接入状态">
                  <thead>
                    <tr>
                      <th>指标项</th>
                      <th>来源系统</th>
                      <th>接入状态</th>
                      <th>缺口说明</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleOverviewDataGaps.map((gap) => {
                      const st = DATA_GAP_STATUS_LABELS[gap.status] ?? {
                        label: gap.status,
                        tone: 'neutral' as const,
                      };
                      return (
                        <tr key={gap.metric_key}>
                          <td>
                            <strong>{gap.metric_label}</strong>
                          </td>
                          <td>{gap.sourceSystem || '—'}</td>
                          <td>
                            <StatusPill tone={st.tone}>{st.label}</StatusPill>
                          </td>
                          <td>{gap.gapDescription || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
            </div>
          </>
        )}

        {/* 2. Business Case (STRICT Financial RBAC Isolation) */}
        {activeTab === 'business-case' &&
          (!canViewBusinessFinancials ? (
            <div className="rd-ph-lock-banner" data-financial-locked="true" role="status">
              <h3 className="rd-ph-lock-title">
                <Lock size={16} aria-hidden="true" />
                <span>仅经营/规划/管理角色可见</span>
              </h3>
              <p className="rd-ph-lock-desc">
                商业论证（Charter P&amp;L / NPV / IRR）与上市 90 天财务实绩属于受控商业经营数据。当前账号无经营与商业财务访问权限，系统已阻断相关财务接口请求。
              </p>
            </div>
          ) : bcLoading ? (
            <WorkbenchLoading message="正在加载产品商业论证与 90 天复盘摘要…" />
          ) : (
            <>
              <div className="rd-ph-card" data-product-business-cases="true">
                <div className="rd-ph-card-head">
                  <h3 className="rd-ph-card-title">关联商业论证（Charter P&amp;L / NPV / IRR）</h3>
                  <StatusPill tone="info">共 {businessCases.length} 份方案</StatusPill>
                </div>
                {businessCases.length === 0 ? (
                  <WorkbenchEmpty message="当前产品尚未关联商业论证方案" />
                ) : (
                  <Table aria-label="产品关联商业论证">
                    <thead>
                      <tr>
                        <th>方案标题</th>
                        <th>所属项目</th>
                        <th>情景</th>
                        <th>研发投入</th>
                        <th>NPV</th>
                        <th>IRR</th>
                        <th>毛利率</th>
                        <th>状态</th>
                      </tr>
                    </thead>
                    <tbody>
                      {businessCases.map((bc) => {
                        const st = BC_STATUS_ZH[bc.status] ?? {
                          label: bc.status,
                          tone: 'neutral' as const,
                        };
                        return (
                          <tr key={bc.id}>
                            <td>
                              <strong>{bc.title}</strong>
                            </td>
                            <td className="rd-col-nowrap">{formatProjectDisplayName(bc.project_code)}</td>
                            <td>
                              <StatusPill tone="info">{SCENARIO_ZH[bc.scenario] ?? bc.scenario}</StatusPill>
                            </td>
                            <td>{formatMoneyKOrGap(bc.rd_capex_k + bc.rd_opex_k) ?? '未接入'}</td>
                            <td>{formatMoneyKOrGap(bc.npv_k) ?? '未接入'}</td>
                            <td>{formatPctOrGap(bc.irr_pct) ?? '未收回'}</td>
                            <td>{formatPctOrGap(bc.gross_margin_pct) ?? '未接入'}</td>
                            <td>
                              <StatusPill tone={st.tone}>{st.label}</StatusPill>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
              </div>

              <div className="rd-ph-card" data-product-plr-90d="true">
                <div className="rd-ph-card-head">
                  <h3 className="rd-ph-card-title">上市 90 天实绩复盘摘要</h3>
                  <StatusPill tone="neutral">严格区分实绩与未接入缺口</StatusPill>
                </div>
                {plrReviews.length === 0 ? (
                  <div className="rd-ph-callout">
                    <StatusPill tone="neutral">未接入</StatusPill>
                    <span className="rd-ph-card-sub">
                      当前产品尚无上市 90 天复盘实绩记录，未接入实绩绝不折算为 0 或填充 mock 数据。
                    </span>
                  </div>
                ) : (
                  <Table aria-label="上市90天复盘摘要">
                    <thead>
                      <tr>
                        <th>复盘窗口</th>
                        <th>实际净营收</th>
                        <th>实际毛利率</th>
                        <th>实际出货量</th>
                        <th>数据完整度</th>
                      </tr>
                    </thead>
                    <tbody>
                      {plrReviews.map((plr) => {
                        const revText = formatMoneyKOrGap(plr.actual_net_revenue_k);
                        const marginText = formatPctOrGap(plr.actual_gross_margin_pct);
                        const compMeta =
                          PLR_COMPLETENESS_ZH[plr.data_completeness_status ?? 'unconnected'] ??
                          PLR_COMPLETENESS_ZH.unconnected;
                        return (
                          <tr key={plr.id}>
                            <td>{PLR_WINDOW_ZH[plr.review_window] ?? plr.review_window}</td>
                            <td>
                              {revText ?? <StatusPill tone="neutral">未接入</StatusPill>}
                            </td>
                            <td>
                              {marginText ?? <StatusPill tone="neutral">未接入</StatusPill>}
                            </td>
                            <td>
                              {plr.actual_units !== null && plr.actual_units !== undefined ? (
                                `${plr.actual_units} 台`
                              ) : (
                                <StatusPill tone="neutral">未接入</StatusPill>
                              )}
                            </td>
                            <td>
                              <StatusPill tone={compMeta.tone}>{compMeta.label}</StatusPill>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </Table>
                )}
              </div>
            </>
          ))}

        {/* 3. Requirements */}
        {activeTab === 'requirements' && (
          <div className="rd-ph-card" data-product-requirements="true">
            <div className="rd-ph-card-head">
              <div>
                <h3 className="rd-ph-card-title">产品关联需求汇总</h3>
                <div className="rd-ph-card-sub">
                  汇总自显式绑定研发项目（{projectLinks.length} 个）及产品改进需求
                </div>
              </div>
              <StatusPill tone="info">共 {requirements.length} 条需求</StatusPill>
            </div>
            {reqLoading ? (
              <WorkbenchLoading message="正在汇总产品及关联项目需求…" />
            ) : requirements.length === 0 ? (
              <WorkbenchEmpty message="当前产品及显式绑定项目下暂无需求记录" />
            ) : (
              <Table aria-label="产品需求列表">
                <thead>
                  <tr>
                    <th>需求标题</th>
                    <th>来源项目</th>
                    <th>优先级</th>
                    <th>状态</th>
                    <th>负责人</th>
                  </tr>
                </thead>
                <tbody>
                  {requirements.map((req) => {
                    const reqProjectId = req.projectId;
                    const linkedProj = reqProjectId
                      ? linkedProjects.find((p) => p.work_item_id === reqProjectId)
                      : undefined;
                    const projLabel = reqProjectId
                      ? formatProjectDisplayName(reqProjectId, linkedProj?.name)
                      : '产品直接需求';
                    return (
                      <tr key={req.id}>
                        <td>
                          <strong>{req.title}</strong>
                          {req.reqCode && !isInternalSyncCode(req.reqCode) && (
                            <div className="rd-ph-code-mono">{req.reqCode}</div>
                          )}
                        </td>
                        <td>
                          {reqProjectId && onOpenProject ? (
                            <button
                              type="button"
                              className="rd-ph-row-link"
                              onClick={() => onOpenProject(reqProjectId)}
                            >
                              {projLabel}
                            </button>
                          ) : (
                            <span>{projLabel}</span>
                          )}
                        </td>
                        <td>
                          <StatusPill tone={req.priority === 'P0' ? 'danger' : 'info'}>
                            {req.priority}
                          </StatusPill>
                        </td>
                        <td>
                          {(() => {
                            const reqSt = resolveStatusMeta(REQ_STATUS_ZH, req.status);
                            return <StatusPill tone={reqSt.tone}>{reqSt.label}</StatusPill>;
                          })()}
                        </td>
                        <td>{req.ownerName || '待分配'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            )}
          </div>
        )}

        {/* 4. Projects (Explicit N:M Governance) */}
        {activeTab === 'projects' && (
          <ProductProjectLinksSection
            productId={product.id}
            productName={product.display_name}
            versions={versions}
            projectLinks={projectLinks}
            linkedProjects={linkedProjects}
            unlinkedProjects={unlinkedProjects}
            api={api}
            canWrite={canWrite}
            onRefresh={invalidateAndReload}
            onOpenProject={onOpenProject}
            onToast={onToast}
          />
        )}

        {/* 5. Versions */}
        {activeTab === 'versions' && (
          <ProductVersionsLedger
            productId={product.id}
            versions={versions}
            api={api}
            canWrite={canWrite}
            onRefresh={invalidateAndReload}
            onInspectVersionBom={(ver) => {
              setSelectedVersionId(String(ver.id));
              setActiveTab('bom');
            }}
            onToast={onToast}
          />
        )}

        {/* 6. BOM + Linked Drawings + Ex-Proof Guard */}
        {activeTab === 'bom' && (
          <div className="rd-ph-card" data-product-bom-tab="true">
            <div className="rd-ph-card-head">
              <div>
                <h3 className="rd-ph-card-title">
                  <Layers size={15} aria-hidden="true" />
                  <span>产品版本 BOM 与关联受控图档（只读）</span>
                </h3>
                <div className="rd-ph-card-sub">
                  按产品版本切换查看 BOM 结构、基线冻结号、电子仓图档签审状态与防爆禁替锁
                </div>
              </div>
              <div className="rd-ph-page-actions">
                {versions.length > 0 && (
                  <RdSelect
                    aria-label="选择产品版本"
                    value={selectedVersionId}
                    onValueChange={(next) => setSelectedVersionId(next)}
                    options={versions.map((v) => ({
                      value: String(v.id),
                      label: `${v.version_code} (${VERSION_TRACK_LABELS[v.version_track]?.label ?? v.version_track})`,
                    }))}
                  />
                )}
                {onNavigatePlmBom && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      onNavigatePlmBom({
                        bomKey: selectedVersion?.bom_key ?? null,
                        material: product.primary_sap_code ?? product.product_code,
                        plant: selectedVersion?.bom_plant ?? null,
                      })
                    }
                  >
                    <span>在 PLM 中打开完整 BOM</span>
                    <ExternalLink size={13} aria-hidden="true" />
                  </Button>
                )}
              </div>
            </div>

            <div className="rd-ph-kv-list">
              <div className="rd-ph-kv-item">
                <span className="rd-ph-kv-label">当前版本</span>
                <span className="rd-ph-kv-val">
                  {selectedVersion ? selectedVersion.version_code : '主料号默认视图'}
                </span>
              </div>
              <div className="rd-ph-kv-item">
                <span className="rd-ph-kv-label">BOM Key</span>
                <span className="rd-ph-kv-val rd-ph-code-mono">
                  {selectedVersion?.bom_key ?? bomData?.bom?.bomKey ?? '未关联'}
                </span>
              </div>
              <div className="rd-ph-kv-item">
                <span className="rd-ph-kv-label">冻结基线号</span>
                <span className="rd-ph-kv-val rd-ph-code-mono">
                  {selectedVersion?.frozen_baseline_no ?? '未冻结'}
                </span>
              </div>
              <div className="rd-ph-kv-item">
                <span className="rd-ph-kv-label">工厂</span>
                <span className="rd-ph-kv-val">
                  {selectedVersion?.bom_plant ?? bomData?.bom?.plant ?? '—'}
                </span>
              </div>
            </div>

            {bomLoading ? (
              <WorkbenchLoading message="正在加载 BOM 结构与批量关联图档…" />
            ) : bomError ? (
              <div className="rd-ph-callout" role="status">
                <span>{bomError}</span>
              </div>
            ) : !bomData || bomData.rows.length === 0 ? (
              <WorkbenchEmpty message="该版本暂无已同步 BOM 明细行" />
            ) : (
              <div className="rd-ph-fusion-wrap">
                <Table className="rd-ph-fusion-table" aria-label="产品版本 BOM 结构与图档">
                  <thead>
                    <tr>
                      <th className="rd-ph-outline-head">层级</th>
                      <th>物料号</th>
                      <th>物料名称</th>
                      <th>用量</th>
                      <th>关联受控图档</th>
                      <th>防爆锁状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const bomGuides = computeBomTreeGuides(bomData.rows);
                      return bomData.rows.map((row, idx) => {
                        const guide = bomGuides[idx]!;
                        const docInfo = bomLinkedDocs[row.sap];
                        const filesCount = docInfo?.files.length ?? 0;
                        const releasedCount = docInfo?.signoffSummary.releasedCount ?? 0;
                        const inSignoffCount = docInfo?.signoffSummary.inSignoffCount ?? 0;
                        const hasExLock = Boolean(docInfo?.hasActiveExLock);
                        const firstLock = docInfo?.exGuardLocks[0];
                        const handleJumpBom = () => {
                          if (onNavigatePlmBom) {
                            onNavigatePlmBom({
                              bomKey: selectedVersion?.bom_key ?? bomData?.bom?.bomKey ?? null,
                              material: row.sap,
                              plant: selectedVersion?.bom_plant ?? bomData?.bom?.plant ?? null,
                            });
                          } else {
                            navigateToPath(`/rd/plm/bom?productId=${encodeURIComponent(row.sap)}`);
                          }
                        };
                        return (
                          <tr
                            key={`${row.sap}-${idx}`}
                            data-bom-sap={row.sap}
                            data-clickable="true"
                            onClick={handleJumpBom}
                          >
                            <td className={`rd-ph-outline-cell${guide.stemLeft !== null ? ' is-parent' : ''}`}>
                              L{row.lvl}
                            </td>
                            <td className="tree-cell">
                              <div className="tree-guides" aria-hidden="true">
                                {guide.passThroughs.map((pass) => (
                                  <span
                                    key={pass.depth}
                                    className="tree-guide-pass"
                                    style={{ left: `${pass.left}px` }}
                                  />
                                ))}
                                {guide.elbow && (
                                  <span
                                    className="tree-guide-elbow"
                                    style={{
                                      left: `${guide.elbow.left}px`,
                                      width: `${guide.elbow.width}px`,
                                    }}
                                  />
                                )}
                                {guide.stemLeft !== null && (
                                  <span
                                    className="tree-guide-stem"
                                    style={{ left: `${guide.stemLeft}px` }}
                                  />
                                )}
                              </div>
                              <div
                                className="tree-content"
                                style={{ paddingLeft: `${guide.contentPadLeft}px` }}
                              >
                                <button
                                  type="button"
                                  className="rd-ph-row-link rd-ph-code-mono"
                                  data-jump-bom-sap={row.sap}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    handleJumpBom();
                                  }}
                                >
                                  <span>{row.sap}</span>
                                  <ExternalLink size={11} aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                            <td>{row.part?.name ?? row.note ?? '—'}</td>
                            <td>
                              {row.qty} {row.unit}
                            </td>
                            <td>
                              <div className="rd-ph-meta-chips">
                                {filesCount > 0 ? (
                                  <StatusPill tone="info">
                                    <FileText size={11} aria-hidden="true" /> {filesCount} 份图档
                                  </StatusPill>
                                ) : (
                                  <StatusPill tone="neutral">无图档</StatusPill>
                                )}
                                {releasedCount > 0 && (
                                  <StatusPill tone="ok">已签发 {releasedCount}</StatusPill>
                                )}
                                {inSignoffCount > 0 && (
                                  <StatusPill tone="warn">签审中 {inSignoffCount}</StatusPill>
                                )}
                              </div>
                            </td>
                            <td>
                              {hasExLock ? (
                                <div className="rd-ph-meta-chips">
                                  <StatusPill tone="danger">
                                    <ShieldAlert size={11} aria-hidden="true" /> 防爆禁替锁
                                  </StatusPill>
                                  {firstLock?.certNo && (
                                    <span className="rd-ph-code-mono">{firstLock.certNo}</span>
                                  )}
                                </div>
                              ) : (
                                <StatusPill tone="neutral">无锁</StatusPill>
                              )}
                            </td>
                          </tr>
                        );
                      });
                    })()}
                  </tbody>
                </Table>
              </div>
            )}
          </div>
        )}

        {/* 7. Changes (ECR / ECN) */}
        {activeTab === 'changes' && (
          <div className="rd-ph-grid-2" data-product-changes-tab="true">
            <div className="rd-ph-card">
              <div className="rd-ph-card-head">
                <h3 className="rd-ph-card-title">工程变更申请（ECR）</h3>
                <StatusPill tone="info">{ecrs.length} 条</StatusPill>
              </div>
              {changesLoading ? (
                <WorkbenchLoading message="正在加载产品相关 ECR…" />
              ) : ecrs.length === 0 ? (
                <WorkbenchEmpty message="当前产品暂无关联 ECR 记录" />
              ) : (
                <Table aria-label="产品 ECR 列表">
                  <thead>
                    <tr>
                      <th>ECR 编号</th>
                      <th>变更标题</th>
                      <th>原因类型</th>
                      <th>安规影响</th>
                      <th>状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ecrs.map((e) => {
                      const ecrSt = resolveStatusMeta(CHANGE_STATUS_ZH, e.status, 'info');
                      const jumpEcr = () =>
                        navigateToPath(`/rd/plm/changes?tab=ecr&q=${encodeURIComponent(e.ecrNo)}`);
                      return (
                        <tr
                          key={e.ecrNo}
                          style={{ cursor: 'pointer' }}
                          onClick={jumpEcr}
                        >
                          <td className="rd-col-nowrap">
                            <button
                              type="button"
                              className="rd-ph-row-link rd-ph-code-mono"
                              data-jump-ecr={e.ecrNo}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                jumpEcr();
                              }}
                            >
                              <span>{e.ecrNo}</span>
                              <ExternalLink size={11} aria-hidden="true" />
                            </button>
                          </td>
                          <td>
                            <strong>{e.title}</strong>
                          </td>
                          <td>{e.reasonType}</td>
                          <td>
                            {e.safetyImpactFlag ? (
                              <StatusPill tone="danger">涉防爆/安规</StatusPill>
                            ) : (
                              <StatusPill tone="neutral">常规</StatusPill>
                            )}
                          </td>
                          <td>
                            <StatusPill tone={ecrSt.tone}>{ecrSt.label}</StatusPill>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
            </div>

            <div className="rd-ph-card">
              <div className="rd-ph-card-head">
                <h3 className="rd-ph-card-title">工程变更单（ECN）</h3>
                <StatusPill tone="info">{ecns.length} 条</StatusPill>
              </div>
              {changesLoading ? (
                <WorkbenchLoading message="正在加载产品相关 ECN…" />
              ) : ecns.length === 0 ? (
                <WorkbenchEmpty message="当前产品暂无关联 ECN 记录" />
              ) : (
                <Table aria-label="产品 ECN 列表">
                  <thead>
                    <tr>
                      <th>ECN 编号</th>
                      <th>变更标题</th>
                      <th>切换方式</th>
                      <th>状态</th>
                      <th>日期</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ecns.map((e) => {
                      const ecnSt = resolveStatusMeta(CHANGE_STATUS_ZH, e.status, 'warn');
                      const jumpEcn = () =>
                        navigateToPath(`/rd/plm/changes?tab=ecn&q=${encodeURIComponent(e.id)}`);
                      return (
                        <tr
                          key={e.id}
                          style={{ cursor: 'pointer' }}
                          onClick={jumpEcn}
                        >
                          <td className="rd-col-nowrap">
                            <button
                              type="button"
                              className="rd-ph-row-link rd-ph-code-mono"
                              data-jump-ecn={e.id}
                              onClick={(ev) => {
                                ev.stopPropagation();
                                jumpEcn();
                              }}
                            >
                              <span>{e.id}</span>
                              <ExternalLink size={11} aria-hidden="true" />
                            </button>
                          </td>
                          <td>
                            <strong>{e.title}</strong>
                          </td>
                          <td>{e.switchMode || '—'}</td>
                          <td>
                            <StatusPill tone={ecnSt.tone}>{ecnSt.label}</StatusPill>
                          </td>
                          <td>{e.date || '—'}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </Table>
              )}
            </div>
          </div>
        )}

        {/* 8. Quality & Compliance & EOL Readiness */}
        {activeTab === 'quality' && (
          <div className="rd-ph" data-product-quality-tab="true">
            <div className="rd-ph-card">
              <div className="rd-ph-card-head">
                <h3 className="rd-ph-card-title">退市 / EOL 就绪检查</h3>
                <StatusPill tone={stageMeta.tone}>{stageMeta.label}</StatusPill>
              </div>
              <div className="rd-ph-kv-list">
                <div className="rd-ph-kv-item">
                  <span className="rd-ph-kv-label">计划 / 实际退市日期</span>
                  <span className="rd-ph-kv-val">{product.eol_date ?? '未计划退市'}</span>
                </div>
                <div className="rd-ph-kv-item">
                  <span className="rd-ph-kv-label">替代产品 ID</span>
                  <span className="rd-ph-kv-val">
                    {product.eol_replacement_product_id !== null
                      ? `#${product.eol_replacement_product_id}`
                      : '未指定'}
                  </span>
                </div>
                <div className="rd-ph-kv-item">
                  <span className="rd-ph-kv-label">未闭环质量问题</span>
                  <span className="rd-ph-kv-val">
                    {qualityIssues.filter((i) => i.status !== 'closed').length} 项
                  </span>
                </div>
                <div className="rd-ph-kv-item">
                  <span className="rd-ph-kv-label">关联项目缺陷/客诉</span>
                  <span className="rd-ph-kv-val">{projectIssues.length} 项</span>
                </div>
              </div>
            </div>

            {qualityLoading ? (
              <WorkbenchLoading message="正在加载质量问题、关联缺陷与合规认证…" />
            ) : (
              <div className="rd-ph-grid-2">
                <div className="rd-ph-card">
                  <div className="rd-ph-card-head">
                    <h3 className="rd-ph-card-title">产品质量问题与项目缺陷</h3>
                    <StatusPill tone="warn">
                      {qualityIssues.length + projectIssues.length} 项
                    </StatusPill>
                  </div>
                  {qualityIssues.length === 0 && projectIssues.length === 0 ? (
                    <WorkbenchEmpty message="当前产品暂无质量问题或关联缺陷" />
                  ) : (
                    <Table aria-label="产品质量与缺陷列表">
                      <thead>
                        <tr>
                          <th>问题标题</th>
                          <th>来源</th>
                          <th>严重度</th>
                          <th>状态</th>
                        </tr>
                      </thead>
                      <tbody>
                        {qualityIssues.map((q) => {
                          const qSt = resolveStatusMeta(ISSUE_STATUS_ZH, q.status);
                          const jumpQuality = () => {
                            if (q.projectWorkItemId && onOpenProject) {
                              onOpenProject(q.projectWorkItemId);
                            } else {
                              navigateToPath(
                                `/rd/plm/quality?q=${encodeURIComponent(q.issueNo || q.title)}`,
                              );
                            }
                          };
                          return (
                            <tr
                              key={`q-${q.issueNo}`}
                              style={{ cursor: 'pointer' }}
                              onClick={jumpQuality}
                            >
                              <td>
                                <button
                                  type="button"
                                  className="rd-ph-row-link"
                                  data-jump-quality-issue={q.issueNo}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    jumpQuality();
                                  }}
                                >
                                  <span>{q.title}</span>
                                  <ExternalLink size={11} aria-hidden="true" />
                                </button>
                                {q.issueNo && !isInternalSyncCode(q.issueNo) && (
                                  <div className="rd-ph-code-mono">{q.issueNo}</div>
                                )}
                              </td>
                              <td>PLM 质量 ({q.stage})</td>
                              <td>
                                <StatusPill tone={q.severity === 'S0致命' ? 'danger' : 'warn'}>
                                  {q.severity}
                                </StatusPill>
                              </td>
                              <td>
                                <StatusPill tone={qSt.tone}>{qSt.label}</StatusPill>
                              </td>
                            </tr>
                          );
                        })}
                        {projectIssues.map((iss) => {
                          const issSt = resolveStatusMeta(ISSUE_STATUS_ZH, iss.status);
                          const jumpIssue = () => {
                            if (iss.projectId && onOpenProject) {
                              onOpenProject(iss.projectId);
                            } else {
                              navigateToPath(
                                `/rd/ipd/issues?q=${encodeURIComponent(iss.issueCode || iss.title)}`,
                              );
                            }
                          };
                          return (
                            <tr
                              key={`i-${iss.id}`}
                              style={{ cursor: 'pointer' }}
                              onClick={jumpIssue}
                            >
                              <td>
                                <button
                                  type="button"
                                  className="rd-ph-row-link"
                                  data-jump-project-issue={iss.issueCode || String(iss.id)}
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    jumpIssue();
                                  }}
                                >
                                  <span>{iss.title}</span>
                                  <ExternalLink size={11} aria-hidden="true" />
                                </button>
                                {iss.issueCode && !isInternalSyncCode(iss.issueCode) && (
                                  <div className="rd-ph-code-mono">{iss.issueCode}</div>
                                )}
                              </td>
                              <td>项目缺陷/客诉</td>
                              <td>
                                <StatusPill tone={iss.severity === 'S0' ? 'danger' : 'warn'}>
                                  {iss.severity}
                                </StatusPill>
                              </td>
                              <td>
                                <StatusPill tone={issSt.tone}>{issSt.label}</StatusPill>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </Table>
                  )}
                </div>

                <div className="rd-ph-card">
                  <div className="rd-ph-card-head">
                    <h3 className="rd-ph-card-title">合规认证与防爆证书</h3>
                    <StatusPill tone="info">{certs.length} 张</StatusPill>
                  </div>
                  {certs.length === 0 ? (
                    <WorkbenchEmpty message="当前产品暂无登记合规证书" />
                  ) : (
                    <Table aria-label="产品合规认证列表">
                      <thead>
                        <tr>
                          <th>证书类型</th>
                          <th>证书编号</th>
                          <th>发证机构</th>
                          <th>有效期</th>
                          <th>状态</th>
                        </tr>
                      </thead>
                      <tbody>
                        {certs.map((c) => (
                          <tr key={c.certNo}>
                            <td className="rd-col-nowrap">
                              <strong>{c.certType}</strong>
                            </td>
                            <td className="rd-col-nowrap">
                              <span className="rd-ph-code-mono">{c.certNo}</span>
                            </td>
                            <td>{c.authority}</td>
                            <td>{c.expiresAt}</td>
                            <td>
                              <StatusPill
                                tone={
                                  c.status === 'expired'
                                    ? 'danger'
                                    : c.status === 'expiring_soon'
                                      ? 'warn'
                                      : 'ok'
                                }
                              >
                                {c.status === 'expired'
                                  ? '已过期'
                                  : c.status === 'expiring_soon'
                                    ? `即将到期 (${c.daysRemaining}天)`
                                    : '有效'}
                              </StatusPill>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </Table>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* 9. Growth Summary + One-Click Deep Link */}
        {activeTab === 'growth' && (
          <div className="rd-ph-card" data-product-growth-tab="true">
            <div className="rd-ph-card-head">
              <div>
                <h3 className="rd-ph-card-title">
                  <TrendingUp size={15} aria-hidden="true" />
                  <span>商业增长与上市准备概览</span>
                </h3>
                <div className="rd-ph-card-sub">
                  查看上市准备度、价值主张与商业实绩，一键下钻至该产品专属增长视图（保留返回路径）
                </div>
              </div>
              {onNavigateGrowth && (
                <Button
                  size="sm"
                  data-navigate-growth-deep-link="true"
                  onClick={() => onNavigateGrowth(navProductKey, 'performance')}
                >
                  <span>进入商业增长与上市复盘</span>
                  <ArrowRight size={14} aria-hidden="true" />
                </Button>
              )}
            </div>

            {growthLoading ? (
              <WorkbenchLoading message="正在加载增长与上市准备摘要…" />
            ) : (
              <>
                <div className="rd-ph-kpi-grid">
                  <div className="rd-ph-kpi-card">
                    <span className="rd-ph-kpi-label">上市计划数</span>
                    <span className="rd-ph-kpi-value">
                      {growthSummary?.launchReadiness.total ?? 0}
                    </span>
                  </div>
                  <div className="rd-ph-kpi-card">
                    <span className="rd-ph-kpi-label">上市准备度均分</span>
                    <span className="rd-ph-kpi-value">
                      {growthSummary?.launchReadiness.avg_readiness_score ?? 0}%
                    </span>
                  </div>
                  <div className="rd-ph-kpi-card">
                    <span className="rd-ph-kpi-label">已核验价值主张</span>
                    <span className="rd-ph-kpi-value">
                      {growthSummary?.valuePropositions.verified ?? 0}
                    </span>
                  </div>
                  <div className="rd-ph-kpi-card">
                    <span className="rd-ph-kpi-label">上市后直接净营收</span>
                    <span className="rd-ph-kpi-value" style={{ fontSize: 15 }}>
                      {!canViewBusinessFinancials ? (
                        <StatusPill tone="neutral">仅经营/规划/管理角色可见</StatusPill>
                      ) : (
                        formatMoneyKOrGap(
                          growthSummary?.commercialPerformance?.directProductRevenueK,
                        ) ?? <StatusPill tone="neutral">未接入</StatusPill>
                      )}
                    </span>
                  </div>
                </div>

                {!canViewBusinessFinancials && (
                  <div className="rd-ph-callout" data-financial-locked="true">
                    <span className="rd-ph-card-sub">
                      工程角色仅展示非财务的上市准备与价值主张指标；商业表现与财务盈利实绩仅对经营/规划/管理角色开放。
                    </span>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
