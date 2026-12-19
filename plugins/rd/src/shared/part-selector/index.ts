export const PART_PROVIDERS = ['digikey', 'mouser', 'lcsc'] as const;
export type PartProvider = typeof PART_PROVIDERS[number];
export const PROVIDER_LABELS: Record<PartProvider, string> = {
  digikey: 'DigiKey', mouser: 'Mouser', lcsc: '立创商城',
};

export const PART_DETAIL_TABS = ['参数规格', '规格书图档', '整机引用', '二供与变更', '质量合规'] as const;
export const MAX_COMPARED_PARTS = 4;

export interface PartParameter {
  key: string;
  label: string;
  value: string;
}

export interface PublicTierPrice {
  quantity: number;
  unitPrice: number;
  currency: string;
  provider: PartProvider;
}

interface PartSummary {
  manufacturer: string;
  mpn: string;
  packageCode: string;
  lifecycle: string;
  description: string;
  parameters: PartParameter[];
  publicTierPrices: PublicTierPrice[];
}

export interface CompanyPart extends PartSummary {
  source: 'company';
  sapCode: string;
  name: string;
  category: string;
  preferredGrade: string;
  reuseCount: number;
}

export interface ExternalPartRef {
  provider: PartProvider;
  externalPartNo: string;
}

export interface ExternalPart extends PartSummary, ExternalPartRef {
  source: 'external';
  stockQty: number | null;
  leadTime: string;
  datasheetUrl: string | null;
  photoUrl?: string | null;
  rohsStatus?: string;
}

export type SelectablePart = CompanyPart | ExternalPart;

export function partKey(part: SelectablePart): string {
  return part.source === 'company' ? `company:${part.sapCode}` : `${part.provider}:${part.externalPartNo}`;
}

export interface PartProviderStatus {
  provider: PartProvider;
  status: 'idle' | 'live' | 'cached' | 'unconfigured' | 'unavailable';
  message?: string;
}

export interface CompanySearchFilters {
  packageCode?: string;
  activeOnly?: boolean;
  minTemp?: number;
}

export interface PartSearchOptions extends CompanySearchFilters {
  source?: 'company' | 'external' | 'all';
  page?: number;
}

export function operatingTemperature(part: SelectablePart): string {
  const range = part.parameters.find(({ key }) => ['operating_temperature', 'operating_temp_range'].includes(key))?.value;
  if (range) return range;
  const min = part.parameters.find(({ key }) => key === 'temp_min_c')?.value;
  const max = part.parameters.find(({ key }) => key === 'temp_max_c')?.value;
  return [min, max].filter(Boolean).join(' ~ ');
}

const TEMPERATURE_RANGE = /^[+−-]?\d+(?:\.\d+)?\s*(?:°[CF]|[℃℉])?\s*(?:~|–|-|to)\s*([+−-]?\d+(?:\.\d+)?)\s*(°[CF]|[℃℉])?(?:\s*\((?:T[AJC]|Tcase|Ambient|Junction)\))?$/i;
const TEMPERATURE_VALUE = /^([+−-]?\d+(?:\.\d+)?)\s*(°[CF]|[℃℉])?$/i;

function toCelsius(value: string, unit?: string): number {
  const temperature = Number(value.replace('−', '-'));
  return unit?.toUpperCase() === '°F' || unit === '℉' ? (temperature - 32) * 5 / 9 : temperature;
}

export function parseOperatingTemperatureRange(value: string, requireUnit = false): number | undefined {
  const match = value.trim().match(TEMPERATURE_RANGE);
  if (!match || (requireUnit && !match[2])) return undefined;
  return toCelsius(match[1]!, match[2]);
}

export function matchesCatalogFilters(part: Pick<SelectablePart, 'packageCode' | 'lifecycle' | 'parameters'>, filters: CompanySearchFilters): boolean {
  if (filters.packageCode && filters.packageCode !== part.packageCode) return false;
  if (filters.activeOnly && !/^(?:active|在产|已发布)$/i.test(part.lifecycle)) return false;
  if (filters.minTemp === undefined) return true;
  const range = part.parameters.find(({ key }) => ['operating_temperature', 'operating_temp_range'].includes(key))?.value;
  const ceiling = range ?? part.parameters.find(({ key }) => key === 'temp_max_c')?.value;
  if (!ceiling) return false;
  const maximum = range ? parseOperatingTemperatureRange(range) : undefined;
  const single = ceiling.trim().match(TEMPERATURE_VALUE);
  const celsius = maximum ?? (single ? toCelsius(single[1]!, single[2]) : undefined);
  return celsius !== undefined && celsius >= filters.minTemp;
}

export interface PartSearchResult {
  company: CompanyPart[];
  companyTotal: number;
  companyHasMore?: boolean;
  external: ExternalPart[];
  providers: PartProviderStatus[];
  canImport: boolean;
}

export interface PartDocument {
  id: string;
  name: string;
  category: string;
  version: string;
  media: 'pdf' | 'step' | 'image' | 'other';
}

export interface PartDetail {
  part: CompanyPart;
  ecadKey: string;
  files: PartDocument[];
  datasheetFileId: string | null;
  whereUsed: Array<{ sapCode: string; name: string; exLocked: boolean }>;
  exLocked: boolean;
  avl: Array<{ supplier: string; mpn: string; status: string; ref: string }>;
  changes: Array<{ ref: string; status: string }>;
  compliance: Array<{ ref: string; type: string; status: string; expiresAt: string | null }>;
  rma: Array<{ ref: string; productSapCode: string; category: string; severity: string; status: string }>;
}

export interface PartDuplicate {
  sapCode: string;
  name: string;
}

export type PartImportResult =
  | { status: 'duplicate'; existing: PartDuplicate }
  | { status: 'created' | 'existing_request' | 'existing_candidate'; requestNo: string }
  | { status: 'already_qualified' };
