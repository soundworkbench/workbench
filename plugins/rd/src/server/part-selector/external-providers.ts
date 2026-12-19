import { createHash, randomBytes } from 'node:crypto';
import { PART_PROVIDERS, type ExternalPart, type PartProvider } from '../../shared/part-selector';
import { catalogDescription, catalogEnum, catalogId, catalogLeadTime, catalogManufacturer, catalogPackage, catalogRohsStatus, externalParameters, LIFECYCLES, normalizeMpn, nonnegativeInteger, object, objects, publicDatasheetUrl, publicPrices } from './projection';
import { DigiKeyV4Provider, mouserSearchEndpoint } from '../part-catalog/providers';
import { mapProduct } from '../part-catalog/providers/mapping';
import { officialPhoto } from '../plm-media/https';
import { providerJson, providerResponse, providerUrl, type ProviderTransport } from './provider-transport';
import type { Row } from './db';

const RESULT_LIMIT = 24;

export interface ExternalProvider {
  provider: PartProvider;
  configured: boolean;
  search(keyword: string): Promise<ExternalPart[]>;
}

export interface ExternalProviderOptions {
  env?: Record<string, string | undefined>;
  transport?: ProviderTransport;
  now?: () => number;
  timeoutMs?: number;
}

function fields(
  provider: PartProvider,
  raw: {
    no: unknown; mpn: unknown; manufacturer: unknown; packageCode: unknown; lifecycle: unknown;
    description: unknown; leadTime: unknown; stock: unknown; datasheet: unknown;
    photo?: unknown; rohs?: unknown;
    params: Array<[unknown, unknown]>; prices: Parameters<typeof publicPrices>[1];
  },
): ExternalPart[] {
  const externalPartNo = catalogId(raw.no);
  const mpn = normalizeMpn(raw.mpn);
  if (!externalPartNo || !mpn) return [];
  const parameters = externalParameters(raw.params);
  const photoUrl = officialPhoto(raw.photo);
  const rohsStatus = catalogRohsStatus(raw.rohs);
  return [{
    source: 'external', provider, externalPartNo, mpn,
    manufacturer: catalogManufacturer(raw.manufacturer),
    packageCode: catalogPackage(raw.packageCode) || parameters.find((param) => param.key === 'package_case')?.value || '',
    lifecycle: catalogEnum(raw.lifecycle, LIFECYCLES),
    description: catalogDescription(raw.description),
    leadTime: catalogLeadTime(raw.leadTime),
    stockQty: nonnegativeInteger(raw.stock),
    datasheetUrl: publicDatasheetUrl(raw.datasheet),
    ...(photoUrl ? { photoUrl } : {}),
    ...(rohsStatus ? { rohsStatus } : {}),
    parameters,
    publicTierPrices: publicPrices(provider, raw.prices),
  }];
}

function productRows(payload: unknown): Row[] {
  if (!Array.isArray(payload)) throw new Error('外部器件结果格式无效');
  return objects(payload).slice(0, RESULT_LIMIT);
}

function parseDigiKey(products: Row[]): ExternalPart[] {
  return productRows(products).flatMap((product) => {
    const item = mapProduct('digikey_v4', product);
    const variations = objects(product.ProductVariations).slice(0, RESULT_LIMIT);
    const params = item.parameters_json;
    const alternate = params.find(p => /^supplier device package$/i.test(p.parameterText));
    return (variations.length ? variations : [product]).flatMap((variation) => fields('digikey', {
      no: variation.DigiKeyProductNumber, mpn: item.mpn, manufacturer: item.manufacturer,
      packageCode: catalogPackage(item.package_case) || catalogPackage(alternate?.valueText),
      lifecycle: item.lifecycle_status === 'Unknown' ? object(product.ProductStatus).Status : item.lifecycle_status,
      description: object(product.Description).ProductDescription,
      leadTime: nonnegativeInteger(product.ManufacturerLeadWeeks) === null ? '' : `${product.ManufacturerLeadWeeks} 周`,
      stock: variation.QuantityAvailableforPackageType ?? variation.QuantityAvailableForPackageType ?? product.QuantityAvailable,
      datasheet: item.datasheet_url,
      photo: item.catalog_photo_url,
      rohs: item.rohs_status,
      params: params.map((param) => [param.parameterText, param.valueText]),
      prices: objects(variation.StandardPricing).map((tier) => ({
        quantity: tier.BreakQuantity, unitPrice: tier.UnitPrice, currency: 'USD',
      })),
    }));
  }).slice(0, RESULT_LIMIT);
}

function parseMouser(data: Row): ExternalPart[] {
  if (objects(data.Errors).length) throw new Error('Mouser 接口返回错误');
  const search = object(data.SearchResults);
  if (search.NumberOfResult === 0 && search.Parts === null) return [];
  return productRows(search.Parts).flatMap((product) => fields('mouser', {
    no: product.MouserPartNumber, mpn: product.ManufacturerPartNumber, manufacturer: product.Manufacturer,
    packageCode: product.PackageCase, lifecycle: product.LifecycleStatus, description: product.Description,
    stock: object(product.AvailabilityInStock).Quantity ?? product.AvailabilityInStock
      ?? (typeof product.Availability === 'string' ? product.Availability.match(/^([\d,]+)\s+In Stock$/i)?.[1] : null),
    leadTime: product.LeadTime, datasheet: product.DataSheetUrl,
    photo: product.ImagePath, rohs: product.ROHSStatus ?? product.RoHSStatus,
    params: objects(product.ProductAttributes).map((param) => [param.AttributeName, param.AttributeValue]),
    prices: objects(product.PriceBreaks).map((tier) => ({
      quantity: tier.Quantity, unitPrice: tier.Price, currency: tier.Currency,
    })),
  }));
}

function parseLcsc(data: Row): ExternalPart[] {
  if (data.code !== 200 || data.success !== true) throw new Error('立创商城接口返回错误');
  return productRows(object(data.result).products).flatMap((product) => fields('lcsc', {
    no: product.productCode, mpn: product.productModel, manufacturer: product.brandNameEn ?? product.brandName,
    packageCode: product.encapStandard, lifecycle: product.lifecycleStatus, description: product.productDescEn ?? product.productIntroEn,
    stock: product.stockNumber, leadTime: product.leadTime, datasheet: product.pdfUrl ?? product.datasheetUrl,
    photo: product.productImageUrl ?? product.productImage, rohs: product.rohsStatus,
    params: objects(product.paramVOList).map((p) => [p.paramNameEn ?? p.paramName, p.paramValueEn ?? p.paramValue]),
    // Enterprise account price fields do not identify a public catalog tier.
    prices: [],
  }));
}

export function createExternalProviders(options: ExternalProviderOptions = {}): ExternalProvider[] {
  const env = options.env ?? process.env;
  const now = options.now ?? Date.now;
  const mouserKey = (env.MOUSER_SEARCH_API_KEY ?? '').trim();
  const lcscKey = (env.LCSC_API_KEY ?? '').trim();
  const lcscSecret = (env.LCSC_API_SECRET ?? '').trim();
  const lcscBase = (env.LCSC_API_BASE_URL ?? '').trim();
  const json = (provider: PartProvider, url: string, init: Parameters<typeof providerJson>[2]) =>
    providerJson(provider, url, init, options.transport, options.timeoutMs);

  const digiKey = new DigiKeyV4Provider(env, (url, { headers, body }) =>
    providerResponse('digikey', url.href, { method: 'POST', headers, body }, options.transport, options.timeoutMs), now);

  const providers: Record<PartProvider, Omit<ExternalProvider, 'provider'>> = {
    digikey: {
      configured: digiKey.configured,
      async search(keyword) {
        const { products } = await digiKey.searchProducts(keyword);
        return parseDigiKey(products);
      },
    },
    mouser: {
      configured: Boolean(mouserKey),
      async search(keyword) {
        const url = mouserSearchEndpoint('keyword');
        url.searchParams.set('apiKey', mouserKey);
        return parseMouser(await json('mouser', url.toString(), {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ SearchByKeywordRequest: { keyword, records: RESULT_LIMIT, startingRecord: 0 } }),
        }));
      },
    },
    lcsc: {
      configured: Boolean(lcscKey && lcscSecret && lcscBase),
      async search(keyword) {
        const base = providerUrl('lcsc', lcscBase);
        if (base.pathname !== '/' || base.search) throw new Error('立创商城 API 基础地址无效');
        const url = new URL('/rest/api/agent/product/v1/keywordsearch', base);
        const query = new URLSearchParams({
          currency: 'USD', inStockOnly: 'false', keyword, limit: String(RESULT_LIMIT), offset: '1', returnInformation: 'All',
        });
        const nonce = randomBytes(8).toString('hex');
        const timestamp = String(Math.floor(now() / 1000));
        const signature = createHash('sha256')
          .update(`key=${lcscKey}&nonce=${nonce}&secret=${lcscSecret}&timestamp=${timestamp}&${query.toString().replaceAll('%7E', '~').replaceAll('*', '%2A')}`)
          .digest('hex');
        url.search = query.toString();
        return parseLcsc(await json('lcsc', url.toString(), {
          method: 'GET', headers: { key: lcscKey, nonce, timestamp, signature },
        }));
      },
    },
  };
  return PART_PROVIDERS.map((provider) => ({
    provider, ...providers[provider],
    async search(keyword) {
      return providers[provider].configured ? providers[provider].search(keyword) : [];
    },
  }));
}
