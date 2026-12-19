import { parseOperatingTemperatureRange, type PartParameter, type PartProvider, type PublicTierPrice } from '../../shared/part-selector';
import { scanZeroPiiStrict } from '../pii-guard';
import type { Row } from './db';

type SensitiveWordRule = { markers: string[]; before?: RegExp; after?: RegExp };

const privateWordRules: SensitiveWordRule[] = [
  { markers: ['采购底价', '合同价', '协议价', '采购成本', 'mypricing'] },
  { markers: ['实采'], after: /.{0,8}(?:单价|价格|价)/ },
  { markers: ['采购'], after: /.{0,8}(?:实付|成交|单价|价格)/ },
  { markers: ['供应商'], after: /.{0,8}(?:成交|报价)/ },
  { markers: ['出厂', '工厂', '成本', '保底', '含税'], after: /底?价/ },
  { markers: ['internal'], after: /.{0,12}(?:cost|pric)/ },
  { markers: ['contract', 'paid', 'negotiated', 'purchase', 'supplier'], after: /\s+(?:unit\s+)?pric/ },
  { markers: ['联系人', '姓名', '收件人', '经办人', 'contact', 'contact name', 'owner', 'owner_name'], after: /(?:\s*[:：为]|\s+)/ },
];

function sensitiveWordSource(rules: SensitiveWordRule[]) {
  return rules.map(({ markers, before, after }) => {
    const words = markers.map((marker) => marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    return `${before?.source ?? ''}(?:${words})${after?.source ?? ''}`;
  }).join('|');
}

const PRIVATE_LABEL_OR_PRICE_TEXT = new RegExp(sensitiveWordSource(privateWordRules), 'iu');
const IDENTITY_NUMBER = /(?<!\d)\d{17}[\dXx](?!\d)/u;
const PRIVATE_TEXT = new RegExp([PRIVATE_LABEL_OR_PRICE_TEXT.source, IDENTITY_NUMBER.source].join('|'), 'iu');
const PHONE = /(?<!\d)(?:\(\d{3,4}\)\s*\d{3,4}[\s.-]?\d{4}|(?:\+|00)[\s.-]*\d{1,3}(?:[\s.-]*(?:\(\d{1,4}\)|\d)){7,14}|0\d{2,3}[\s.-]?(?:\d{7,8}|\d{3,4}[\s.-]\d{4})|\d{3}[ .-]\d{3}[ .-]\d{4}|1[3-9]\d[ .-]\d{4}[ .-]\d{4})(?!\d)/u;

export const ENGINEERING_TEXT_MAX_LENGTH = 160;
export const ENGINEERING_LABEL_MAX_LENGTH = 100;
export const ENGINEERING_AMOUNT_MARKERS = ['金额', '总价', '预算', '采购底价', 'total price'] as const;
const ASCII_CONTROL_CHARS = Array.from({ length: 31 }, (_, index) => String.fromCharCode(index + 1)).join('') + '\x7f';
export const ENGINEERING_TEXT_CONTROL_CHARS = ASCII_CONTROL_CHARS + '\u0085\u1680\u2028\u2029';
export const ENGINEERING_TEXT_FORMATTING_CHARS = '\u200b\u200c\u200d\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2060\u2066\u2067\u2068\u2069\ufeff';
export const ENGINEERING_TEXT_CONTROLS = new RegExp(`[${ENGINEERING_TEXT_CONTROL_CHARS}]`, 'g');
export const ENGINEERING_TEXT_FORMATTING = new RegExp(`[${ENGINEERING_TEXT_FORMATTING_CHARS}]`, 'g');
export const SENSITIVE_EMAIL_ADDRESS = /[a-z0-9._%+\u0080-\uffff-]+@[a-z0-9.\u0080-\uffff-]+[.。][a-z\u0080-\uffff]{2,}/iu;
export const SENSITIVE_PERSONAL_TOOL_ID = /(?<![a-z0-9])(?:ou|on)_[a-z0-9]+/iu;
const CONTACT_NUMBERS = [
  PHONE.source,
  /(?<!\d)1[3-9]\d(?:[\s.-]?\d){8}(?!\d)/.source,
  /(?<!\d)\d(?:[\s.-]?\d){16}[\s.-]?[\dXx](?!\d)/.source,
  /(?<!\d)7\d{18}(?!\d)/.source,
];

export const SENSITIVE_CONTACT_TEXT = new RegExp([
  ...CONTACT_NUMBERS, SENSITIVE_EMAIL_ADDRESS.source, SENSITIVE_PERSONAL_TOOL_ID.source,
].join('|'), 'iu');
// Every alternative in this group requires at least eight ASCII digits after NFKC.
export const SENSITIVE_ENGINEERING_MIN_DIGITS = 8;
export const SENSITIVE_ENGINEERING_NUMERIC_TEXT = new RegExp([...CONTACT_NUMBERS, IDENTITY_NUMBER.source].join('|'), 'iu');
const engineeringWordRules: SensitiveWordRule[] = [
  ...privateWordRules,
  { markers: [...ENGINEERING_AMOUNT_MARKERS] },
  { markers: ['联系人', '负责人', '姓名', '项目组成员', '项目成员', '对接人', '收件人', '经办人',
    '员工名', '人员姓名', '手机号', '联系电话', '邮箱', '身份证', '测试人名'] },
  { markers: ['虚构'], after: /(?:人名|姓名|人员|访客|联系人)/ },
  { markers: ['contact', 'owner', 'person', 'employee', 'full', 'assignee'], after: /[ _-]+name/ },
  { markers: ['fictional', 'mock', 'test'], before: /(?:^|[^a-z])/, after: /[ _-]+(?:name|person|contact)(?:$|[^a-z])/ },
  { markers: ['实采', '底价', '单价', '供货价', '结算价', '进货价'] },
  { markers: ['采购'], after: /(?:价|报价|实付)/ },
  { markers: ['total'], after: /[ _-]+price/ },
  { markers: ['成交'], after: /(?:单)?价/ },
  { markers: ['unit', 'actual', 'net'], after: /[ _-]+pric/ },
  { markers: ['USD', 'CNY', 'RMB', 'EUR', 'HKD', 'JPY', '$', '¥', '€', '£'], after: /\s*\d/ },
  { markers: ['元'], before: /\d\s*/ },
];

// Every contextual word rule contains at least one of these literal markers.
export const SENSITIVE_ENGINEERING_WORD_MARKERS = [...new Set(engineeringWordRules.flatMap(({ markers }) => markers))];
export const SENSITIVE_ENGINEERING_WORD_TEXT = new RegExp(sensitiveWordSource(engineeringWordRules), 'iu');
export const SENSITIVE_ENGINEERING_TEXT = new RegExp([
  SENSITIVE_ENGINEERING_NUMERIC_TEXT.source, SENSITIVE_EMAIL_ADDRESS.source,
  SENSITIVE_PERSONAL_TOOL_ID.source, SENSITIVE_ENGINEERING_WORD_TEXT.source,
].join('|'), 'iu');

export function sanitizeEngineeringText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const text = raw.normalize('NFKC').replaceAll('\0', ' ')
    .replace(ENGINEERING_TEXT_CONTROLS, ' ').replace(ENGINEERING_TEXT_FORMATTING, '').trim();
  if (SENSITIVE_ENGINEERING_TEXT.test(text)) return '';
  return Array.from(text).slice(0, ENGINEERING_TEXT_MAX_LENGTH).join('');
}

export function catalogText(value: unknown, max = 160): string {
  if (typeof value !== 'string') return '';
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
  const scan = clean.normalize('NFKC');
  if (scanZeroPiiStrict(scan).length || PHONE.test(scan) || PRIVATE_TEXT.test(scan)) return '';
  return clean.slice(0, max);
}

export const CATALOG_ID_MAX_LENGTH = 120;
export const CATALOG_ID_PATTERN = /^[A-Z0-9][A-Z0-9._/+()#-]*$/i;
// catalogText replaces ASCII controls with spaces before trimming JavaScript whitespace.
export const CATALOG_ID_TRIM_CHARS = ASCII_CONTROL_CHARS
  + ' \u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000\ufeff';

export function catalogId(value: unknown, max = CATALOG_ID_MAX_LENGTH): string {
  const id = catalogText(value, max + 1);
  return id.length <= max && CATALOG_ID_PATTERN.test(id) ? id : '';
}

export function normalizeMpn(value: unknown): string {
  return typeof value === 'string' ? catalogId(value.normalize('NFKC')).toUpperCase() : '';
}

export function catalogEnum(raw: unknown, values: readonly string[], fallback = '未知'): string {
  const key = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return values.find((value) => value.toLowerCase() === key) ?? fallback;
}

export const PART_CATEGORIES = [
  '整机', '整机成品', '结构件', 'PCBA', '电子元器件', '传感器模组', '线缆包材', '软件固件',
  '自制半成品', '外购组件', '原料器件', '标准件', '电容', '电阻', '电感', '二极管', '连接器',
] as const;

export const LIFECYCLES = [
  'WIP', '变更中', '已发布', '已停用', '已停用/冻结', 'Active', '在产', 'Obsolete',
  'Discontinued', 'Not For New Designs', 'End of Life', 'NRND', 'LastTimeBuy', 'EOL', '停产',
] as const;

export const AVL_STATUSES = [
  'in_progress', 'pending', 'approved', 'rejected', 'qualified', '合格', '草稿', '待验证', '已批准', '已驳回',
] as const;

export const MANUFACTURERS = [
  'Analog Devices', 'Analog Devices Inc.', 'ADI', 'Bourns', 'Diodes Incorporated', 'Epson', 'Espressif',
  'Infineon Technologies', 'Infineon', 'Intel', 'JST', 'KYOCERA AVX', 'Littelfuse', 'Microchip Technology',
  'Molex', 'Murata', 'Murata Electronics', 'Nexperia', 'Nordic Semiconductor', 'NXP', 'NXP Semiconductors',
  'onsemi', 'Panasonic', 'Panasonic Electronic Components', 'Qualcomm', 'Renesas Electronics',
  'ROHM Semiconductor', 'Samsung Electro-Mechanics', 'Silicon Labs', 'STMicroelectronics', 'Taiyo Yuden',
  'TDK', 'TDK Corporation', 'TE Connectivity', 'Texas Instruments', 'TI', 'Toshiba', 'Vishay',
  'Würth Elektronik', 'Yageo', '村田', '国巨', '厚声', '风华高科', '顺络', '三星电机', '长江存储',
] as const;

export function catalogManufacturer(value: unknown): string {
  return catalogEnum(value, MANUFACTURERS, '');
}

const NUMBERED_PACKAGE_FAMILY = '(SOT|SOD|SOIC|SOP|SSOP|TSSOP|TFSOP|MSOP|[UVWTMLHF]{0,2}DFN|[UVWTMLHF]{0,2}QFN|[UVWTMLHF]{0,2}BGA|[UVWTMLHF]{0,2}LGA|DIP|PDIP|[UVWTMLHF]{0,2}QFP|WLCSP|LCC|PLCC)';
const SHORT_PACKAGE_FAMILY = '(TO|SC|DO)';
const PACKAGE_SUFFIX = String.raw`([[:space:]]*\([0-9.,xX×"' a-zA-Z-]+\))?([[:space:]]*(, )?(Exposed Pad|No Lead))?`;
export const PACKAGE_PATTERN = String.raw`^([0-9]{4}([[:space:]]*\([0-9]{4}[[:space:]]*Metric\))?|([0-9]{1,4}-)?${NUMBERED_PACKAGE_FAMILY}([- ]?[0-9]{1,4}[A-Z]?(-[0-9]{1,3}[A-Z]?)?)?${PACKAGE_SUFFIX}|${SHORT_PACKAGE_FAMILY}[- ]?[0-9]{1,4}[A-Z]?(-[0-9]{1,3}[A-Z]?)?${PACKAGE_SUFFIX}|([0-9]{1,4}-)?(SMA|SMB|SMC|SMD|SMT|TH|DPAK|D2PAK)${PACKAGE_SUFFIX})$`;
const PACKAGE = new RegExp(PACKAGE_PATTERN.replaceAll('[[:space:]]', /\s/.source), 'i');

export function catalogPackage(value: unknown): string {
  const text = catalogText(value, 120);
  return PACKAGE.test(text) ? text : '';
}

const SPEC_PACKAGE_REGEX = /\b(?:(?:01005|0201|0402|0603|0805|1206|1210|1812|2010|2512)(?:\s*\(\d{4}\s*Metric\))?|\d{1,4}-(?:SOIC|SOP|SSOP|TSSOP|TFSOP|MSOP|[UVWTMLHF]{0,2}DFN|[UVWTMLHF]{0,2}QFN|[UVWTMLHF]{0,2}BGA|[UVWTMLHF]{0,2}LGA|DIP|PDIP|[UVWTMLHF]{0,2}QFP|WLCSP)|(?:SOT|SOD|SOIC|SOP|SSOP|TSSOP|TFSOP|MSOP|[UVWTMLHF]{0,2}DFN|[UVWTMLHF]{0,2}QFN|[UVWTMLHF]{0,2}BGA|[UVWTMLHF]{0,2}LGA|DIP|PDIP|[UVWTMLHF]{0,2}QFP|WLCSP|TO|SC|DO)[-\s]?\d{1,4}[A-Z]?(?:-\d{1,3}[A-Z]?)?|D2?PAK)\b/i;
const SPEC_TEMP_REGEX = /[+−-]?\d+(?:\.\d+)?\s*(?:°[CF]|[℃℉])?\s*(?:~|–|-|to)\s*[+−-]?\d+(?:\.\d+)?\s*(?:°[CF]|[℃℉])(?:\s*\((?:T[AJC]|Tcase|Ambient|Junction)\))?/i;

export function extractPackageFromSpec(raw: unknown): string {
  const text = catalogText(raw, 240);
  if (!text) return '';
  const match = text.match(SPEC_PACKAGE_REGEX);
  return match ? catalogPackage(match[0]) : '';
}

export function extractTemperatureFromSpec(raw: unknown): string {
  const text = catalogText(raw, 240);
  if (!text) return '';
  const match = text.match(SPEC_TEMP_REGEX);
  return match ? engineeringValue('operating_temperature', match[0]) : '';
}

export function catalogRohsStatus(raw: unknown): string {
  const text = catalogText(raw, 80);
  return /^(?:rohs\d?\s*(?:compliant|non[- ]?compliant|exempt)|lead\s*free|not\s*applicable|compliant|non[- ]?compliant|无铅|符合\s*rohs)/i.test(text)
    ? text
    : '';
}

export const PARAM_NUMBER_PATTERN = String.raw`^[±+−-]?[0-9]+([.][0-9]+)?([eE][+-]?[0-9]+)?[[:space:]]*(pF|nF|[uµμ]F|mF|F|mΩ|kΩ|MΩ|Ω|ohm|kohm|[uµμ]H|mH|nH|H|mV|kV|V|mA|[uµμ]A|A|mW|kW|W|Hz|kHz|MHz|GHz|%|dB|dBA|°C|°F|ppm|ns|ms|s|mm|Mbit|kbit|bit)?$`;
const PARAM_NUMBER = new RegExp(PARAM_NUMBER_PATTERN.replace('[[:space:]]', /\s/.source), 'i');

export const TECHNICAL_VALUES = [
  'X5R', 'X6S', 'X7R', 'X7S', 'X8R', 'Y5V', 'C0G', 'NP0', 'Z5U', 'SMD', 'SMT',
  'Surface Mount', 'Through Hole', 'AEC-Q100', 'AEC-Q101', 'AEC-Q200', '表贴', '通孔',
] as const;

export function engineeringValue(key: string, raw: unknown, options: readonly string[] = []): string {
  if (key === 'package_case') return catalogPackage(raw);
  const value = catalogText(raw, 120);
  if (PARAM_NUMBER.test(value) || (key === 'operating_temperature' && parseOperatingTemperatureRange(value, true) !== undefined)) return value;
  return catalogEnum(value, [...options, ...TECHNICAL_VALUES], '');
}

export function catalogLeadTime(raw: unknown): string {
  const text = catalogText(raw, 100);
  return /^[0-9]{1,4}(?:\s*[-–]\s*[0-9]{1,4})?\s*(?:weeks?|days?|周|天)$/i.test(text) ? text : '';
}

export function catalogDescription(raw: unknown): string {
  const text = catalogText(raw, 400);
  const groups = [
    [/\b(?:capacitors?|mlcc)\b|电容/i, '电容'],
    [/\bresistors?\b|电阻/i, '电阻'],
    [/\binductors?\b|电感/i, '电感'],
    [/\bconnectors?\b|连接器/i, '连接器'],
    [/\bdiodes?\b|二极管/i, '二极管'],
    [/\b(?:microphones?|mems)\b|麦克风/i, '麦克风'],
    [/\b(?:op[- ]?amps?|operational amplifiers?)\b|运放/i, '运算放大器'],
    [/\bmicrocontrollers?\b|微控制器/i, '微控制器'],
  ] as const;
  return groups.find(([pattern]) => pattern.test(text))?.[1] ?? '';
}

export function object(value: unknown): Row {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
}

export function objects(value: unknown): Row[] {
  return Array.isArray(value) ? value.map(object) : [];
}

export function nonnegativeInteger(value: unknown): number | null {
  if (typeof value === 'string' && /^\d[\d,]*$/.test(value)) value = Number(value.replaceAll(',', ''));
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 2_147_483_647
    ? value
    : null;
}

const DATASHEET_DOMAINS = [
  'manuals.example.org', 'datasheets.example.org', 'catalog-b.example.org', 'digikey.com', 'digikey.cn', 'mouser.com', 'mouser.cn', 'lcsc.com', 'szlcsc.com', 'ti.com',
  'analog.com', 'st.com', 'microchip.com', 'nxp.com', 'onsemi.com', 'infineon.com', 'murata.com',
  'kyocera-avx.com', 'vishay.com', 'tdk.com', 'samsungsem.com', 'yuden.co.jp', 'rohm.com',
  'yageo.com', 'littelfuse.com', 'renesas.com', 'silabs.com', 'nexperia.com', 'bourns.com',
  'wearnes.com', 'we-online.com', 'olimex.com', 'espressif.com', 'raspberrypi.com',
];

export function publicDatasheetUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash) return null;
    if (!DATASHEET_DOMAINS.some((domain) => url.hostname === domain || url.hostname.endsWith(`.${domain}`))) return null;
    const path = decodeURIComponent(url.pathname);
    return /\.pdf$/i.test(path) && catalogText(path, 2048) === path ? url.toString() : null;
  } catch {
    return null;
  }
}

const PARAMETER_RULES = [
  ['resistance_ohm', '电阻值', /^(resistance|电阻值?|阻值)$/i],
  ['capacitance_f', '电容量', /^(capacitance|电容量?|容值)$/i],
  ['inductance_h', '电感量', /^(inductance|电感量|感值)$/i],
  ['tolerance_pct', '容差', /^(tolerance|容差|精度)$/i],
  ['power_w', '额定功率', /^(power(?:\s*\(watts\)|\s*rating)?|额定功率)$/i],
  ['voltage_v', '额定电压', /^(voltage(?:\s*-\s*rated|\s*rating)?|rated voltage|额定电压)$/i],
  ['frequency_hz', '频率', /^(frequency|频率)$/i],
  ['package_case', '封装', /^(package\s*\/\s*case|supplier device package|package|封装)$/i],
  ['dielectric', '介质', /^(temperature coefficient|dielectric|温度系数|介质)$/i],
  ['operating_temperature', '工作温区', /^(operating temperature(?: range)?|工作温(?:度|区))$/i],
  ['temp_min_c', '最低工作温度', /^(minimum operating temperature|最低工作温度)$/i],
  ['temp_max_c', '最高工作温度', /^(maximum operating temperature|最高工作温度)$/i],
  ['current_a', '额定电流', /^(rated current|current rating|额定电流)$/i],
  ['mounting_type', '安装方式', /^(mounting (?:type|style)|安装方式)$/i],
  ['grade', '资质等级', /^(qualification|grade|资质等级)$/i],
] as const;

export function externalParameters(pairs: Array<[unknown, unknown]>): PartParameter[] {
  return PARAMETER_RULES.flatMap(([key, label, rule]) => {
    for (const [name, raw] of pairs) {
      if (typeof name !== 'string' || (name !== key && !rule.test(name.trim()))) continue;
      const value = engineeringValue(key, raw);
      if (value) return [{ key, label, value }];
    }
    return [];
  });
}

const CURRENCIES = ['USD', 'CNY', 'EUR', 'HKD', 'JPY', 'GBP', 'CAD', 'AUD', 'TWD'];

export function publicPrices(
  provider: PartProvider,
  tiers: Array<{ quantity: unknown; unitPrice: unknown; currency: unknown }>,
): PublicTierPrice[] {
  if (provider !== 'digikey' && provider !== 'mouser') return [];
  const output = new Map<string, PublicTierPrice>();
  for (const tier of tiers) {
    const quantity = nonnegativeInteger(tier.quantity);
    const currency = typeof tier.currency === 'string' ? tier.currency.toUpperCase() : '';
    const raw = typeof tier.unitPrice === 'string' ? tier.unitPrice.trim().replace(/^[$€£¥]\s*/, '') : tier.unitPrice;
    const unitPrice = typeof raw === 'string' && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(raw)
      ? Number(raw.replaceAll(',', ''))
      : raw;
    if (quantity && CURRENCIES.includes(currency) && typeof unitPrice === 'number'
      && Number.isFinite(unitPrice) && unitPrice > 0 && unitPrice <= 1_000_000) {
      output.set(`${currency}/${quantity}`, { quantity, unitPrice, currency, provider });
    }
  }
  return Array.from(output.values()).sort((a, b) => a.quantity - b.quantity).slice(0, 12);
}
