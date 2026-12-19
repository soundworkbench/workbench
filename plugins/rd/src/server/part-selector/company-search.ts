import type { Database } from '@nocobase/database';
import { matchesCatalogFilters, type CompanyPart, type CompanySearchFilters, type PartParameter } from '../../shared/part-selector';
import { PARAM_TEMPLATE_SEEDS } from '../parametric-lib/catalog-seed';
import { PartSelectorError, selectRows, type PartSelectorTransaction, type Row } from './db';
import {
  catalogEnum, catalogId, catalogManufacturer, catalogPackage, engineeringValue, extractPackageFromSpec,
  extractTemperatureFromSpec, LIFECYCLES, MANUFACTURERS, nonnegativeInteger, normalizeMpn, PACKAGE_PATTERN,
  PARAM_NUMBER_PATTERN, PART_CATEGORIES, TECHNICAL_VALUES, ENGINEERING_TEXT_CONTROLS,
  ENGINEERING_TEXT_FORMATTING, ENGINEERING_TEXT_MAX_LENGTH, SENSITIVE_ENGINEERING_TEXT, sanitizeEngineeringText,
} from './projection';

const COMPANY_LIMIT = 36;
const TEMPERATURE_LABELS: ReadonlyMap<string, string> = new Map([
  ['operating_temperature', '工作温区'],
  ['operating_temp_range', '工作温区'],
  ['temp_min_c', '最低工作温度'],
  ['temp_max_c', '最高工作温度'],
]);

export const PART_FIELDS = `p.sap_code, p.name, p.spec, p.mfr_brand, p.mpn, p.package_spec, p.lifecycle, p.category,
  p.eng_category, p.preferred_grade, p.reuse_grade`;

export const FINISHED_PRODUCT = "(parent.product_type IN ('FERT') OR parent.eng_category = '整机')";

export const BOM_PARENT_JOIN = `
  JOIN rd_plm_bom_rows bom ON (bom.child_material = walk.code OR bom.sap_code = walk.code)
  CROSS JOIN LATERAL (VALUES (bom.parent_material), (bom.product_id)) AS edge(parent_code)
  WHERE edge.parent_code IS NOT NULL AND edge.parent_code <> '' AND edge.parent_code <> walk.code
    AND COALESCE(bom.diff_type, 'same') <> 'del'`;

const TEMPLATES = new Map(PARAM_TEMPLATE_SEEDS.map((template) => [
  `${template.category_code}:${template.param_key}`, template,
]));

const PARAMETER_KEYS = [...new Set(PARAM_TEMPLATE_SEEDS.map(({ param_key }) => param_key))];
const SEARCHABLE_VALUES = [...new Set([...TECHNICAL_VALUES, ...PARAM_TEMPLATE_SEEDS.flatMap((item) => item.enum_options_json)]
  .map((value) => value.toLowerCase()))];

export function companyPartName(row: Row): string {
  return normalizeMpn(row.mpn)
    || catalogEnum(row.eng_category, PART_CATEGORIES, '')
    || catalogEnum(row.category, PART_CATEGORIES, '物料');
}

interface CleansedPartHint {
  packageCase?: string;
  operatingTemp?: string;
}

export function companyPart(row: Row, parameters: PartParameter[] = [], cleansed?: CleansedPartHint): CompanyPart {
  const name = sanitizeEngineeringText(row.name) || companyPartName(row);
  const description = sanitizeEngineeringText(row.spec);
  const hasTemp = parameters.some(({ key }) => TEMPERATURE_LABELS.has(key));
  const fallbackTemp = hasTemp
    ? ''
    : engineeringValue('operating_temperature', cleansed?.operatingTemp)
      || extractTemperatureFromSpec(description)
      || extractTemperatureFromSpec(name);
  const mergedParameters = fallbackTemp
    ? [...parameters, { key: 'operating_temperature', label: '工作温区', value: fallbackTemp }]
    : parameters;
  const packageCode = catalogPackage(row.package_spec)
    || mergedParameters.find(({ key }) => key === 'package_case')?.value
    || catalogPackage(cleansed?.packageCase)
    || extractPackageFromSpec(description)
    || extractPackageFromSpec(name)
    || '';
  return {
    source: 'company',
    sapCode: catalogId(row.sap_code),
    name,
    manufacturer: catalogManufacturer(row.mfr_brand),
    mpn: normalizeMpn(row.mpn),
    packageCode,
    lifecycle: catalogEnum(row.lifecycle, LIFECYCLES),
    description,
    category: catalogEnum(row.eng_category, PART_CATEGORIES, '') || catalogEnum(row.category, PART_CATEGORIES),
    preferredGrade: catalogEnum(row.preferred_grade, ['优选', 'CBB', '慎用', '停产禁选'], '')
      || catalogEnum(row.reuse_grade, ['CBB 复用', '优选标准件', '专用件']),
    reuseCount: nonnegativeInteger(row.reuse_count) ?? 0,
    parameters: mergedParameters,
    publicTierPrices: [],
  };
}

export async function companyParameters(
  db: Database, sapCodes: string[], keys: string[] | null = null, transaction?: PartSelectorTransaction,
): Promise<Map<string, PartParameter[]>> {
  const result = new Map<string, PartParameter[]>();
  if (!sapCodes.length) return result;
  const rows = await selectRows(db, `
    SELECT sap_code, category_code, param_key, raw_display_value, numeric_base_value, unit
    FROM rd_plm_part_params WHERE sap_code = ANY($sapCodes::varchar[])
      AND ($keys::text[] IS NULL OR param_key = ANY($keys::text[]))
    ORDER BY sap_code, param_key, category_code`, { sapCodes, keys }, transaction);
  for (const row of rows) {
    const sap = catalogId(row.sap_code);
    const template = TEMPLATES.get(`${row.category_code}:${row.param_key}`);
    const key = String(row.param_key);
    const temperatureLabel = TEMPERATURE_LABELS.get(key);
    if (!sap || (!template && !temperatureLabel)) continue;
    const numeric = typeof row.numeric_base_value === 'number' || typeof row.numeric_base_value === 'string'
      ? Number(row.numeric_base_value)
      : NaN;
    const value = engineeringValue(key === 'operating_temp_range' ? 'operating_temperature' : key,
      row.raw_display_value, template?.enum_options_json)
      || (key !== 'package_case' && Number.isFinite(numeric)
        ? `${numeric} ${template?.base_unit ?? '°C'}`.trim() : '');
    if (!value) continue;
    const parameter = { key, label: template?.param_label ?? temperatureLabel!, value };
    const list = result.get(sap);
    if (list) list.push(parameter);
    else result.set(sap, [parameter]);
  }
  return result;
}

const RANKED_MATCHES = `
  ), walk(seed, code) AS (
    SELECT sap_code::text, sap_code::text FROM matching
    UNION
    SELECT walk.seed, edge.parent_code::text FROM walk
    ${BOM_PARENT_JOIN}
  ), reuse AS (
    SELECT walk.seed, count(*)::int AS reuse_count
    FROM walk JOIN rd_plm_parts parent ON parent.sap_code = walk.code
    WHERE walk.seed <> walk.code AND ${FINISHED_PRODUCT}
    GROUP BY walk.seed
  )
  SELECT matching.*, COALESCE(reuse.reuse_count, 0) AS reuse_count
  FROM matching LEFT JOIN reuse ON reuse.seed = matching.sap_code
  ORDER BY CASE
    WHEN preferred_grade = 'CBB' OR reuse_grade = 'CBB 复用' THEN 0
    WHEN preferred_grade = '优选' OR reuse_grade = '优选标准件' THEN 1
    WHEN preferred_grade = '慎用' THEN 3
    WHEN preferred_grade = '停产禁选' THEN 4
    ELSE 2 END,
    reuse_count DESC, sap_code
  LIMIT ${COMPANY_LIMIT}`;

async function companyCleansedSpecs(
  db: Database, sapCodes: string[], transaction?: PartSelectorTransaction,
): Promise<Map<string, CleansedPartHint>> {
  const result = new Map<string, CleansedPartHint>();
  if (!sapCodes.length) return result;
  try {
    const [exists] = await selectRows(db, `SELECT to_regclass('rd_plm_part_specs') AS name`, {}, transaction);
    if (!exists?.name) return result;
    const rows = await selectRows(db, `
      SELECT sap_code, package_case, operating_temp
      FROM rd_plm_part_specs
      WHERE sap_code = ANY($sapCodes::varchar[])
        AND superseded_at IS NULL
        AND cleansing_status = 'approved'`, { sapCodes }, transaction);
    for (const row of rows) {
      const sap = catalogId(row.sap_code);
      if (!sap) continue;
      result.set(sap, {
        packageCase: typeof row.package_case === 'string' ? row.package_case : undefined,
        operatingTemp: typeof row.operating_temp === 'string' ? row.operating_temp : undefined,
      });
    }
  } catch {
    return result;
  }
  return result;
}

async function withParameters(db: Database, rows: Row[], transaction?: PartSelectorTransaction): Promise<CompanyPart[]> {
  const sapCodes = rows.map((row) => catalogId(row.sap_code)).filter(Boolean);
  const [params, cleansed] = await Promise.all([
    companyParameters(db, sapCodes, null, transaction),
    companyCleansedSpecs(db, sapCodes, transaction),
  ]);
  return rows.map((row) => {
    const sap = catalogId(row.sap_code);
    return companyPart(row, params.get(sap), cleansed.get(sap));
  }).filter((part) => part.sapCode);
}

export async function searchCompanyParts(
  db: Database, keyword: string, { page = 1, ...filters }: CompanySearchFilters & { page?: number } = {},
) {
  const term = sanitizeEngineeringText(keyword);
  if (keyword.trim() && !term) return { company: [], companyTotal: 0, companyHasMore: false };
  const tokens = term.toLowerCase().replace(/[µμ]/g, 'u').split(/\s+/).filter(Boolean);
  return db.sequelize.transaction(async (transaction: PartSelectorTransaction) => {
    await db.sequelize.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY', { transaction });
    return queryCompanyPage(db, tokens, filters, page, transaction);
  });
}

async function queryCompanyPage(
  db: Database, tokens: string[], filters: CompanySearchFilters, page: number, transaction: PartSelectorTransaction,
) {
  const candidates = await selectRows(db, `
      SELECT p.sap_code, p.package_spec, p.lifecycle FROM rd_plm_parts p
      CROSS JOIN LATERAL (
        SELECT string_agg(left(clean.text, ${ENGINEERING_TEXT_MAX_LENGTH}), ' ') AS text
        FROM (VALUES (p.name), (p.spec)) AS raw(text)
        CROSS JOIN LATERAL (SELECT normalize(raw.text, NFKC) AS text) AS normalized
        CROSS JOIN LATERAL (
          SELECT btrim(regexp_replace(regexp_replace(normalized.text,
            $engineeringControls, ' ', 'g'), $engineeringFormatting, '', 'g')) AS text
        ) AS clean
        WHERE CASE
          WHEN cardinality($tokens::text[]) = 0 THEN false
          WHEN normalized.text ~ $engineeringFormatting OR EXISTS (
            SELECT 1 FROM unnest($tokens::text[]) AS keyword(token)
            WHERE strpos(lower(translate(normalized.text, 'µμ', 'uu')), keyword.token) > 0
          )
          THEN clean.text COLLATE "C" !~* $sensitiveEngineeringText
          ELSE false
        END
      ) AS engineering
      WHERE NOT EXISTS (
        SELECT 1 FROM unnest($tokens::text[]) AS requested(token)
        WHERE strpos(lower(translate(concat_ws(' ', p.sap_code, p.mpn,
          CASE WHEN lower(trim(p.mfr_brand)) = ANY($brands::text[]) THEN p.mfr_brand END,
          CASE WHEN trim(p.package_spec) ~* $packagePattern THEN p.package_spec END,
          CASE WHEN p.category = ANY($categories::text[]) THEN p.category END,
          CASE WHEN p.eng_category = ANY($categories::text[]) THEN p.eng_category END,
          engineering.text), 'µμ', 'uu')), requested.token) = 0
        AND NOT EXISTS (
          SELECT 1 FROM rd_plm_part_params param WHERE param.sap_code = p.sap_code
            AND param.param_key = ANY($paramKeys::text[])
            AND (trim(param.raw_display_value) ~* $numberPattern
              OR lower(trim(param.raw_display_value)) = ANY($technicalValues::text[])
              OR (param.param_key = 'package_case' AND trim(param.raw_display_value) ~* $packagePattern))
            AND strpos(regexp_replace(lower(translate(param.raw_display_value, 'µμ', 'uu')), '\\s+', '', 'g'), requested.token) > 0
        )
      )`, {
    tokens, brands: MANUFACTURERS.map((name) => name.toLowerCase()), packagePattern: PACKAGE_PATTERN,
    categories: [...PART_CATEGORIES], paramKeys: PARAMETER_KEYS, numberPattern: PARAM_NUMBER_PATTERN,
    technicalValues: SEARCHABLE_VALUES,
    engineeringControls: ENGINEERING_TEXT_CONTROLS.source, engineeringFormatting: ENGINEERING_TEXT_FORMATTING.source,
    sensitiveEngineeringText: SENSITIVE_ENGINEERING_TEXT.source,
  }, transaction);
  const valid = candidates.filter((row) => catalogId(row.sap_code) === row.sap_code);
  const keys = [
    ...(filters.packageCode ? ['package_case'] : []),
    ...(filters.minTemp !== undefined ? TEMPERATURE_LABELS.keys() : []),
  ];
  const parameters = keys.length
    ? await companyParameters(db, valid.map((row) => String(row.sap_code)), keys, transaction)
    : new Map<string, PartParameter[]>();
  const sapCodes = valid.filter((row) => {
    const attrs = parameters.get(String(row.sap_code)) ?? [];
    return matchesCatalogFilters({
      packageCode: filters.packageCode ? catalogPackage(row.package_spec)
        || attrs.find(({ key }) => key === 'package_case')?.value || '' : '',
      lifecycle: filters.activeOnly ? catalogEnum(row.lifecycle, LIFECYCLES) : '',
      parameters: attrs,
    }, filters);
  }).map((row) => String(row.sap_code));

  const companyTotal = sapCodes.length;
  const offset = (page - 1) * COMPANY_LIMIT;
  const rows = offset < companyTotal ? await selectRows(db, `
    WITH RECURSIVE matching AS (
      SELECT ${PART_FIELDS} FROM rd_plm_parts p WHERE p.sap_code = ANY($sapCodes::varchar[])
    ${RANKED_MATCHES} OFFSET $offset`, { sapCodes, offset }, transaction) : [];
  return { company: await withParameters(db, rows, transaction), companyTotal, companyHasMore: offset + COMPANY_LIMIT < companyTotal };
}

export async function partFindSimilarByParams(db: Database, sapCode: string, keys: string[]): Promise<CompanyPart[]> {
  if (keys.length < 1 || keys.length > 6 || new Set(keys).size !== keys.length) {
    throw new PartSelectorError(400, 'INVALID_PARAMETERS', '请选择 1–6 个不同的结构化参数');
  }
  const [part] = await selectRows(db, 'SELECT sap_code FROM rd_plm_parts WHERE sap_code = $sapCode', { sapCode });
  if (!part) throw new PartSelectorError(404, 'PART_NOT_FOUND', '未找到物料');
  const baseline = (await companyParameters(db, [sapCode])).get(sapCode) ?? [];
  if (!keys.every((key) => baseline.some((param) => param.key === key))) {
    throw new PartSelectorError(400, 'INVALID_PARAMETERS', '所选参数已变更，请刷新物料详情');
  }
  const rows = await selectRows(db, `
    WITH RECURSIVE source AS (
      SELECT NULLIF(lower(trim(p.package_spec)), '') AS package
      FROM rd_plm_parts p WHERE p.sap_code = $sapCode
    ), wanted AS (
      SELECT category_code, param_key, numeric_base_value, raw_display_value
      FROM rd_plm_part_params WHERE sap_code = $sapCode AND param_key = ANY($keys::varchar[])
    ), matching AS (
      SELECT ${PART_FIELDS}
      FROM rd_plm_parts p CROSS JOIN source
      WHERE p.sap_code <> $sapCode
        AND COALESCE(p.preferred_grade, '') NOT IN ('停产禁选', '慎用')
        AND COALESCE(p.lifecycle, '') NOT IN ('已停用', '已停用/冻结')
        AND (p.preferred_grade IN ('CBB', '优选') OR p.reuse_grade IN ('CBB 复用', '优选标准件'))
        AND COALESCE(NULLIF(lower(trim(p.package_spec)), ''), (
          SELECT lower(trim(raw_display_value)) FROM rd_plm_part_params
          WHERE sap_code = p.sap_code AND param_key = 'package_case'
        )) = COALESCE(source.package, (
          SELECT lower(trim(raw_display_value)) FROM rd_plm_part_params
          WHERE sap_code = $sapCode AND param_key = 'package_case'
        ))
        AND (SELECT count(*) FROM wanted) = cardinality($keys::varchar[])
        AND NOT EXISTS (
          SELECT 1 FROM wanted w WHERE NOT EXISTS (
            SELECT 1 FROM rd_plm_part_params a
            WHERE a.sap_code = p.sap_code AND a.param_key = w.param_key AND a.category_code = w.category_code
              AND ((w.numeric_base_value IS NOT NULL AND a.numeric_base_value = w.numeric_base_value)
                OR (w.numeric_base_value IS NULL AND a.numeric_base_value IS NULL
                  AND lower(trim(a.raw_display_value)) = lower(trim(w.raw_display_value))))
          )
        )
    ${RANKED_MATCHES}`, { sapCode, keys });
  return withParameters(db, rows);
}
