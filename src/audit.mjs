import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';

export const TOOL_NAME = 'schedule-c-receipt-check';
export const TOOL_VERSION = '1.0.0';
export const DEFAULT_DUP_WINDOW_DAYS = 3;

// ============================================================================
// IRS Form 1040 Schedule C Expense Line Catalog
// ============================================================================

export const SCHEDULE_C_LINES = Object.freeze([
  Object.freeze({
    lineCode: 'Line 8',
    label: 'Line 8 Advertising',
    shortName: 'Advertising',
    description: 'Advertising',
    defaultDeductiblePct: 100,
    slug: 'advertising',
    sortOrder: 8,
  }),
  Object.freeze({
    lineCode: 'Line 15',
    label: 'Line 15 Insurance',
    shortName: 'Insurance',
    description: 'Insurance (other than health)',
    defaultDeductiblePct: 100,
    slug: 'insurance',
    sortOrder: 15,
  }),
  Object.freeze({
    lineCode: 'Line 17',
    label: 'Line 17 Legal & Professional',
    shortName: 'Legal & Professional',
    description: 'Legal and professional services',
    defaultDeductiblePct: 100,
    slug: 'legal',
    sortOrder: 17,
  }),
  Object.freeze({
    lineCode: 'Line 18',
    label: 'Line 18 Office',
    shortName: 'Office',
    description: 'Office expense',
    defaultDeductiblePct: 100,
    slug: 'office',
    sortOrder: 18,
  }),
  Object.freeze({
    lineCode: 'Line 20b',
    label: 'Line 20b Rent',
    shortName: 'Rent',
    description: 'Rent or lease (other business property)',
    defaultDeductiblePct: 100,
    slug: 'rent',
    sortOrder: 20,
  }),
  Object.freeze({
    lineCode: 'Line 24a',
    label: 'Line 24a Travel',
    shortName: 'Travel',
    description: 'Travel',
    defaultDeductiblePct: 100,
    slug: 'travel',
    sortOrder: 24,
  }),
  Object.freeze({
    lineCode: 'Line 24b',
    label: 'Line 24b Meals',
    shortName: 'Meals (50%)',
    description: 'Deductible meals (50% IRS limit)',
    defaultDeductiblePct: 50,
    slug: 'meals',
    sortOrder: 24.5,
  }),
  Object.freeze({
    lineCode: 'Line 25',
    label: 'Line 25 Utilities',
    shortName: 'Utilities',
    description: 'Utilities',
    defaultDeductiblePct: 100,
    slug: 'utilities',
    sortOrder: 25,
  }),
  Object.freeze({
    lineCode: 'Line 27a',
    label: 'Line 27a Software/Cloud',
    shortName: 'Software/Cloud',
    description: 'Other expenses (Software/Cloud)',
    defaultDeductiblePct: 100,
    slug: 'software',
    sortOrder: 27,
  }),
]);

const LINE_BY_CODE = new Map(SCHEDULE_C_LINES.map((item) => [item.lineCode.toLowerCase(), item]));

export function getScheduleCLine(lineCode) {
  return LINE_BY_CODE.get(String(lineCode || '').trim().toLowerCase()) || LINE_BY_CODE.get('line 27a');
}

function matchExplicitLineCode(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  const codeMatch = /(?:^|[\s_-])(?:schedule\s*c\s*)?(?:line\s*|l)?(8|15|17|18|20b|24a|24b|25|27a)(?:$|[\s:_-])/i.exec(s);
  if (!codeMatch) return null;
  return LINE_BY_CODE.get(`line ${codeMatch[1].toLowerCase()}`) || null;
}

function matchCategoryKeywords(raw) {
  const lower = String(raw || '').toLowerCase();
  if (!lower.trim()) return null;

  if (
    /\b(meals?_?50|meal|meals|dining|dinner|lunch|breakfast|restaurant|bistro|steakhouse|cafe|coffee|grill|osteria|bakery|tavern|catering|doordash|ubereats|grubhub)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 24b');
  }
  if (
    /\b(software_?cloud|software|cloud|saas|aws|amazon\s+web\s+services|vercel|github|gitlab|figma|stripe|datadog|cloudflare|notion|slack|openai|anthropic|hosting|domain|domains|linear|jetbrains|adobe|google\s+workspace|microsoft\s+365|heroku|supabase|netlify|digitalocean)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 27a');
  }
  if (
    /\b(travel|airfare|flight|airline|air\s+lines|delta|united|american\s+airlines|southwest|jetblue|hotel|lodging|marriott|hilton|hyatt|airbnb|uber|lyft|amtrak|rental\s+car|mileage)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 24a');
  }
  if (
    /\b(rent_?coworking|coworking|wework|regus|industrious|rent|lease|office\s+space|workspace\s+desk)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 20b');
  }
  if (
    /\b(legal_?professional|legal|professional|attorney|lawyer|law\s+firm|llp|counsel|trademark|patent|notary|incorporation|accounting|cpa|bookkeep(?:ing|er)?|tax\s+prep|advisory|audit\s+fee)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 17');
  }
  if (
    /\b(insurance|hiscox|hartford|chubb|geico|liability|policy|premium|e&o|errors\s+and\s+omissions|general\s+liability)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 15');
  }
  if (
    /\b(advertising|marketing|promotion|sponsor(?:ship)?|ad\s+spend|linkedin\s+ads|google\s+ads|meta\s+ads|facebook\s+ads|campaign\s+ads)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 8');
  }
  if (
    /\b(utilities|utility|fiber|gigabit|comcast|xfinity|verizon|at&t|t-mobile|sonic|electric|electricity|power|water|internet|telecom|wireless|phone\s+bill)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 25');
  }
  if (
    /\b(office_?equipment|office|supplies|staples|office\s+depot|postage|shipping|usps|ups|fedex|dhl|parcel|courier|stamps|priority\s+mail|printer|toner|keyboard|monitor|desk|chair|stationery)\b/.test(
      lower,
    )
  ) {
    return LINE_BY_CODE.get('line 18');
  }
  return null;
}

/**
 * Resolves an expense entry to one of the 9 IRS Schedule C lines.
 */
export function resolveScheduleCLine({ line = '', category = '', vendor = '', notes = '', fileName = '' } = {}) {
  const fromLine = matchExplicitLineCode(line) || matchCategoryKeywords(line);
  if (fromLine) {
    return { lineMeta: fromLine, categorySource: 'explicit' };
  }

  const fromCategory = matchExplicitLineCode(category) || matchCategoryKeywords(category);
  if (fromCategory) {
    return { lineMeta: fromCategory, categorySource: 'explicit' };
  }

  const inferred = matchCategoryKeywords(`${vendor} ${notes} ${fileName}`);
  if (inferred) {
    return { lineMeta: inferred, categorySource: 'inferred' };
  }

  return { lineMeta: LINE_BY_CODE.get('line 27a'), categorySource: 'fallback' };
}

// ============================================================================
// Exact Integer-Cent Money Math (Zero Floating-Point Drift)
// ============================================================================

const PURE_SIGNED_CURRENCY_RE =
  /^-\s*(?:US\$|CA\$|A\$|NZ\$|USD|EUR|GBP|CAD|AUD|CHF)?\s*[$€£¥]?\s*\d[\d,' .]*$/i;

/**
 * Detects OWASP CSV / spreadsheet formula-injection payloads.
 * Checks raw strings before stripping leading tabs/CRs so \t=cmd and \r=cmd are caught.
 */
export function detectFormulaInjection(raw, { allowNegativeNumber = false } = {}) {
  if (raw === null || raw === undefined) {
    return { isFormula: false, trigger: null, neutralized: '' };
  }
  const str = String(raw);
  if (!str) {
    return { isFormula: false, trigger: null, neutralized: '' };
  }

  if (str[0] === '\t' || str[0] === '\r') {
    const trigger = str[0] === '\t' ? '\\t' : '\\r';
    return { isFormula: true, trigger, neutralized: `'${str}` };
  }

  const trimmedStart = str.replace(/^[ \u00A0]+/, '');
  if (!trimmedStart) {
    return { isFormula: false, trigger: null, neutralized: str };
  }

  const first = trimmedStart[0];
  if (first === '=' || first === '+' || first === '@') {
    return { isFormula: true, trigger: first, neutralized: `'${str}` };
  }

  if (first === '-') {
    const trimmed = trimmedStart.trim();
    if (allowNegativeNumber && PURE_SIGNED_CURRENCY_RE.test(trimmed)) {
      return { isFormula: false, trigger: null, neutralized: str };
    }
    // Single dash placeholder ("-" or "--") is often used as empty value in ledgers, not a formula
    if (/^-+$/.test(trimmed)) {
      return { isFormula: false, trigger: null, neutralized: str };
    }
    return { isFormula: true, trigger: '-', neutralized: `'${str}` };
  }

  return { isFormula: false, trigger: null, neutralized: str };
}

/**
 * Parses currency strings directly into signed integer cents (zero floating-point math).
 * Supports US ($1,234.56), EU (1.234,56), Swiss (1'234.56), accounting parens (($27.55)),
 * trailing minus (42.50-), currency prefixes (USD 47.25), and half-up sub-cent rounding.
 */
export function parseAmountToCents(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'number') {
    if (!Number.isSafeInteger(raw)) return null;
    return raw;
  }

  const str = String(raw);
  if (detectFormulaInjection(str, { allowNegativeNumber: true }).isFormula) {
    return null;
  }

  let cleaned = str.trim();
  if (!cleaned || cleaned === '-' || cleaned === '—' || cleaned === '–' || /^(n\/a|na|tbd|none|null)$/i.test(cleaned)) {
    return null;
  }

  let negative = false;
  if (/^\(.*\)$/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(1, -1).trim();
  }

  if (/^[-−–]/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(1).trim();
  } else if (/[-−–]$/.test(cleaned)) {
    negative = true;
    cleaned = cleaned.slice(0, -1).trim();
  }

  cleaned = cleaned
    .replace(/^(US\$|CA\$|A\$|NZ\$|USD|EUR|GBP|CAD|AUD|CHF)\s*/i, '')
    .replace(/[$€£¥'\s\u00A0]/g, '');

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');
  let normalized = cleaned;

  if (hasComma && hasDot) {
    normalized =
      cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
        ? cleaned.replace(/\./g, '').replace(',', '.')
        : cleaned.replace(/,/g, '');
  } else if (hasComma) {
    const parts = cleaned.split(',');
    const last = parts[parts.length - 1];
    normalized =
      parts.length === 2 && (last.length === 1 || last.length === 2)
        ? `${parts[0]}.${last}`
        : cleaned.replace(/,/g, '');
  }

  if (!/^\d+(?:\.\d+)?$/.test(normalized)) return null;

  const [wholeStr, fracStr = ''] = normalized.split('.');
  const wholeBig = BigInt(wholeStr);
  let fracBig = BigInt(`${fracStr}00`.slice(0, 2));
  if (fracStr.length > 2 && fracStr[2] >= '5') {
    fracBig += 1n;
  }

  const totalBig = wholeBig * 100n + fracBig;
  if (totalBig > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const total = Number(totalBig);
  return negative ? -total : total;
}

/**
 * Computes deductible integer cents using exact half-up integer rounding:
 * floor((amountCents * pct + 50) / 100) via BigInt (zero floats).
 * Example: $47.25 (4725 cents) @ 50% -> (4725 * 50 + 50) / 100 = 2363 cents ($23.63).
 */
export function computeDeductibleCents(amountCents, deductiblePct = 100) {
  if (amountCents === null || amountCents === undefined || !Number.isInteger(amountCents) || amountCents <= 0) {
    return 0;
  }
  const pctNum = Number.isFinite(deductiblePct) ? Math.round(deductiblePct) : 100;
  const clampedPct = Math.max(0, Math.min(100, pctNum));
  return Number((BigInt(amountCents) * BigInt(clampedPct) + 50n) / 100n);
}

export function formatCents(cents, symbol = '$') {
  if (cents === null || cents === undefined || !Number.isInteger(cents)) return '—';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.trunc(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const rem = String(abs % 100).padStart(2, '0');
  return `${sign}${symbol}${dollars}.${rem}`;
}

export function centsToDecimal(cents) {
  if (cents === null || cents === undefined || !Number.isInteger(cents)) return '';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  const dollars = Math.trunc(abs / 100);
  const rem = String(abs % 100).padStart(2, '0');
  return `${sign}${dollars}.${rem}`;
}

// ============================================================================
// Date Parsing & Calendar Day Calculations
// ============================================================================

const MONTH_MAP = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

export function isValidIsoDate(raw) {
  if (typeof raw !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const [y, m, d] = raw.split('-').map((n) => Number.parseInt(n, 10));
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function normalizeDateToIso(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';

  // YYYY-MM-DD, YYYY/MM/DD, YYYY_MM_DD
  const isoMatch = /^(20\d{2}|19\d{2})[-_/](\d{1,2})[-_/](\d{1,2})$/.exec(s);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2].padStart(2, '0')}-${isoMatch[3].padStart(2, '0')}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  // MM/DD/YYYY or MM-DD-YYYY
  const usMatch = /^(\d{1,2})[/-](\d{1,2})[/-](20\d{2}|19\d{2})$/.exec(s);
  if (usMatch) {
    const candidate = `${usMatch[3]}-${usMatch[1].padStart(2, '0')}-${usMatch[2].padStart(2, '0')}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  // "Jan 18, 2026" or "January 18 2026"
  const namedMatch =
    /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(20\d{2}|19\d{2})$/i.exec(
      s,
    );
  if (namedMatch) {
    const month = MONTH_MAP[namedMatch[1].toLowerCase()];
    if (month) {
      const candidate = `${namedMatch[3]}-${month}-${namedMatch[2].padStart(2, '0')}`;
      if (isValidIsoDate(candidate)) return candidate;
    }
  }

  return '';
}

export function extractDateHintFromText(text) {
  const s = String(text || '');
  const isoMatch = /(?<!\d)(20[1-3]\d)[-_/](\d{2})[-_/](\d{2})(?!\d)/.exec(s);
  if (isoMatch) {
    const candidate = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  const usMatch = /(?<!\d)(\d{1,2})[/-](\d{1,2})[/-](20[1-3]\d)(?!\d)/.exec(s);
  if (usMatch) {
    const candidate = `${usMatch[3]}-${usMatch[1].padStart(2, '0')}-${usMatch[2].padStart(2, '0')}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  const namedMatch =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t|tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2}),?\s+(20[1-3]\d)\b/i.exec(
      s,
    );
  if (namedMatch) {
    const month = MONTH_MAP[namedMatch[1].toLowerCase()];
    if (month) {
      const candidate = `${namedMatch[3]}-${month}-${namedMatch[2].padStart(2, '0')}`;
      if (isValidIsoDate(candidate)) return candidate;
    }
  }

  return '';
}

export function calendarDaysBetween(isoA, isoB) {
  if (!isValidIsoDate(isoA) || !isValidIsoDate(isoB)) return null;
  const [ya, ma, da] = isoA.split('-').map(Number);
  const [yb, mb, db] = isoB.split('-').map(Number);
  const msA = Date.UTC(ya, ma - 1, da);
  const msB = Date.UTC(yb, mb - 1, db);
  return Math.round(Math.abs(msA - msB) / 86_400_000);
}

// ============================================================================
// CPA-Safe Standardized Filenames & Unsafe Filename Detection
// ============================================================================

const WINDOWS_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const FORBIDDEN_FILENAME_CHARS_RE = /[<>:"|?*]/;
const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;

export function slugifyVendor(raw, maxLength = 32) {
  const ascii = String(raw || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, maxLength)
    .replace(/-+$/g, '');

  const cleaned = ascii || 'vendor';
  return WINDOWS_RESERVED_RE.test(cleaned) ? `${cleaned}-vendor` : cleaned;
}

export function formatAmountSlug(amountCents) {
  if (amountCents === null || amountCents === undefined || !Number.isInteger(amountCents) || amountCents <= 0) {
    return 'needs-review';
  }
  const dollars = Math.trunc(amountCents / 100);
  const rem = amountCents % 100;
  return `${dollars}-${String(rem).padStart(2, '0')}`;
}

function resolveCanonicalExtension(fileName = '', explicitExt = '') {
  const candidate = String(explicitExt || path.extname(String(fileName || ''))).toLowerCase();
  if (candidate === '.png') return '.png';
  if (candidate === '.jpg' || candidate === '.jpeg') return '.jpg';
  return '.pdf';
}

/**
 * Generates deterministic CPA-safe standardized receipt filename:
 * YYYY-MM-DD_vendor-slug_123-45.pdf
 */
export function generateStandardizedFilename({ date = '', vendor = '', amountCents = null, originalFileName = '', extension = '' } = {}) {
  const safeDate = isValidIsoDate(date) ? date : 'undated';
  const safeVendor = slugifyVendor(vendor, 32);
  const safeAmount = formatAmountSlug(amountCents);
  const ext = resolveCanonicalExtension(originalFileName, extension);
  return `${safeDate}_${safeVendor}_${safeAmount}${ext}`;
}

/**
 * Detects unsafe filename characters, path traversal, Windows reserved device names,
 * control characters, and spreadsheet formula-injection prefixes in a receipt filename.
 */
export function detectUnsafeFilenameIssues(fileName, { allowRelativeSubdirs = false } = {}) {
  const raw = String(fileName || '');
  if (!raw.trim()) return [];

  const issues = [];
  if (CONTROL_CHARS_RE.test(raw)) {
    issues.push('Contains ASCII control character(s)');
  }

  if (raw.includes('..')) {
    issues.push('Contains path traversal sequence ("..")');
  }

  if (allowRelativeSubdirs) {
    if (raw.includes('\\') || raw.startsWith('/')) {
      issues.push('Contains absolute path or backslash separator');
    }
  } else if (raw.includes('/') || raw.includes('\\')) {
    issues.push('Contains directory path separator ("/" or "\\")');
  }

  const baseName = path.posix.basename(raw.replace(/\\/g, '/'));

  if (FORBIDDEN_FILENAME_CHARS_RE.test(baseName)) {
    issues.push('Contains cross-platform forbidden character(s) (< > : " | ? *)');
  }

  if (baseName.startsWith('.') || baseName.endsWith('.') || /\s$/.test(baseName)) {
    issues.push('Has leading/trailing dot or trailing whitespace');
  }

  const stem = baseName.replace(/\.[^.]+$/, '');
  if (WINDOWS_RESERVED_RE.test(stem) || WINDOWS_RESERVED_RE.test(baseName)) {
    issues.push(`Uses Windows reserved device name ("${stem}")`);
  }

  if (detectFormulaInjection(baseName).isFormula) {
    issues.push('Starts with formula-injection or CLI-option character (=, +, -, @, tab, CR)');
  }

  if (baseName.length > 200) {
    issues.push('Exceeds 200-character portable filename limit');
  }

  return issues;
}

// ============================================================================
// Vendor Normalization for Duplicate Detection
// ============================================================================

export function normalizeVendorKey(vendor) {
  return String(vendor || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(inc|incorporated|llc|llp|corp|corporation|co|ltd|limited|spaces|services)\b/g, '')
    .replace(/[^a-z0-9]+/g, '')
    .trim();
}

// ============================================================================
// RFC-4180 CSV Parser (with exact 1-based line tracking & strict quote checks)
// ============================================================================

export function parseCsvWithLineNumbers(text) {
  const clean = String(text || '').replace(/^\uFEFF/, '');
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let lineNumber = 1;
  let rowStartLine = 1;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        if (ch === '\n') lineNumber += 1;
        field += ch;
      }
    } else if (ch === '"') {
      if (field === '') {
        inQuotes = true;
      } else {
        field += ch;
      }
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        records.push({ lineNumber: rowStartLine, cells: row });
      }
      row = [];
      field = '';
      lineNumber += 1;
      rowStartLine = lineNumber;
    } else if (ch === '\n') {
      row.push(field);
      if (row.some((cell) => cell.trim() !== '')) {
        records.push({ lineNumber: rowStartLine, cells: row });
      }
      row = [];
      field = '';
      lineNumber += 1;
      rowStartLine = lineNumber;
    } else {
      field += ch;
    }
  }

  if (inQuotes) {
    throw new Error(`Malformed CSV: unclosed quoted field starting at line ${rowStartLine}.`);
  }

  row.push(field);
  if (row.some((cell) => cell.trim() !== '')) {
    records.push({ lineNumber: rowStartLine, cells: row });
  }

  return records;
}

function detectCsvColumns(headers) {
  const norm = headers.map((h) => String(h || '').trim().toLowerCase());
  const findCol = (patterns) => norm.findIndex((h) => patterns.some((re) => re.test(h)));

  return {
    date: findCol([/^date$/, /receipt.*date/, /trans.*date/, /expense.*date/, /invoice.*date/, /paid.*date/]),
    vendor: findCol([/^vendor$/, /merchant/, /payee/, /supplier/, /store/, /company/, /desc/, /^name$/]),
    amount: findCol([
      /^amount$/,
      /^gross\s*usd$/,
      /^grossusd$/,
      /gross.*amount/,
      /amount.*usd/,
      /^total$/,
      /^cost$/,
      /^price$/,
      /^expense$/,
      /^usd$/,
    ]),
    amountCents: findCol([/gross.*cents/, /amount.*cents/, /^cents$/]),
    category: findCol([/^category$/, /expense.*type/, /^class$/, /^type$/]),
    line: findCol([/schedule.*c/, /irs.*line/, /tax.*line/, /^line$/]),
    deductiblePct: findCol([/deduct.*pct/, /deduct.*%/, /deductible.*percent/, /^pct$/]),
    fileName: findCol([/source.*file/, /receipt.*file/, /file\s*name/, /filename/, /attachment/, /^file$/, /document/]),
    notes: findCol([/^notes?$/, /^memo$/, /^comment/, /purpose/]),
    excluded: findCol([/^excluded$/, /^exclude$/, /^status$/]),
  };
}

function parseDeductiblePct(raw, fallbackPct) {
  const s = String(raw || '').trim().replace(/%$/, '').trim();
  if (!s) return { pct: fallbackPct, explicit: false };
  if (!/^\d{1,3}$/.test(s)) return { pct: fallbackPct, explicit: false };
  const val = Number.parseInt(s, 10);
  if (val < 0 || val > 100) return { pct: fallbackPct, explicit: false };
  return { pct: val, explicit: true };
}

function isExcludedFlag(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return false;
  return s === 'true' || s === 'yes' || s === '1' || s.startsWith('excluded');
}

// ============================================================================
// Core Receipt Audit Evaluator (Shared by CSV Mode & Folder Mode)
// ============================================================================

function evaluateNormalizedEntries(entries, options = {}) {
  const {
    sourceType = 'csv',
    sourcePath = 'receipts.csv',
    sha256 = '',
    dupWindowDays = DEFAULT_DUP_WINDOW_DAYS,
  } = options;

  if (!Number.isInteger(dupWindowDays) || dupWindowDays < 0) {
    throw new Error('--dup-window-days must be a non-negative integer (e.g. 0, 3, 7).');
  }

  const rows = [];
  const issues = [];
  const warnings = [];
  const duplicates = [];
  const missingAmounts = [];
  const unsafeFilenames = [];
  const formulaInjections = [];

  const rollupMap = new Map();
  const seenFileNames = new Map();

  let activeReceipts = 0;
  let excludedReceipts = 0;
  let grossCentsTotal = 0;
  let deductibleCentsTotal = 0;
  let nonDeductibleCentsTotal = 0;
  let mealsGrossCents = 0;
  let mealsDeductibleCents = 0;
  let mealsDisallowedCents = 0;

  let missingFieldIssueCount = 0;

  // Track active rows for duplicate detection
  const activePrior = [];

  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    const rowNumber = i + 1;
    const { lineMeta, categorySource } = resolveScheduleCLine({
      line: entry.rawLine,
      category: entry.rawCategory,
      vendor: entry.vendor,
      notes: entry.notes,
      fileName: entry.originalFileName,
    });

    const { pct: deductiblePct, explicit: explicitPct } = parseDeductiblePct(
      entry.rawDeductiblePct,
      lineMeta.defaultDeductiblePct,
    );

    const amountCents = entry.amountCents;
    const grossCents = Number.isInteger(amountCents) && amountCents > 0 ? amountCents : 0;
    const deductibleCents = computeDeductibleCents(amountCents, deductiblePct);
    const nonDeductibleCents = Math.max(0, grossCents - deductibleCents);

    // Deterministic CPA-safe standardized filename with collision guard
    const baseStandardized = generateStandardizedFilename({
      date: entry.isoDate,
      vendor: entry.vendor,
      amountCents,
      originalFileName: entry.originalFileName,
      extension: entry.extension,
    });
    const lowerKey = baseStandardized.toLowerCase();
    const seenCount = seenFileNames.get(lowerKey) ?? 0;
    seenFileNames.set(lowerKey, seenCount + 1);
    const standardizedFileName =
      seenCount === 0
        ? baseStandardized
        : baseStandardized.replace(/(\.[^.]+)$/, `_${seenCount + 1}$1`);

    const rowIssues = [];
    const rowWarnings = [];

    // 1. CSV Formula Injection checks (always check even on excluded rows for security)
    for (const cellCheck of entry.formulaChecks || []) {
      const finding = {
        type: 'csv_formula_injection',
        rowNumber,
        csvLine: entry.csvLine ?? null,
        column: cellCheck.column,
        trigger: cellCheck.trigger,
        rawValue: cellCheck.rawValue,
        neutralizedValue: cellCheck.neutralizedValue,
        message: `Row #${rowNumber} (${cellCheck.column}): potential CSV formula injection starting with "${cellCheck.trigger}"`,
      };
      formulaInjections.push(finding);
      issues.push(finding);
      rowIssues.push(finding.message);
    }

    // 2. Unsafe filename checks
    const fileIssues = detectUnsafeFilenameIssues(entry.originalFileName, {
      allowRelativeSubdirs: Boolean(entry.allowRelativeSubdirs),
    });
    if (fileIssues.length > 0) {
      const finding = {
        type: 'unsafe_filename',
        rowNumber,
        csvLine: entry.csvLine ?? null,
        originalFileName: entry.originalFileName,
        standardizedFileName,
        reasons: fileIssues,
        message: `Row #${rowNumber}: unsafe filename "${entry.originalFileName}" (${fileIssues.join('; ')})`,
      };
      unsafeFilenames.push(finding);
      issues.push(finding);
      rowIssues.push(finding.message);
    }

    // 3. Corrupt / mismatched magic bytes (folder mode)
    if (entry.fileFormatError) {
      const finding = {
        type: 'invalid_receipt_file',
        rowNumber,
        csvLine: null,
        originalFileName: entry.originalFileName,
        message: `Row #${rowNumber}: ${entry.fileFormatError}`,
      };
      issues.push(finding);
      rowIssues.push(finding.message);
      missingFieldIssueCount += 1;
    }

    let duplicateInfo = null;

    if (entry.excluded) {
      excludedReceipts += 1;
    } else {
      activeReceipts += 1;

      // 4. Missing / zero / negative amount checks
      if (amountCents === null) {
        const finding = {
          type: 'missing_amount',
          rowNumber,
          csvLine: entry.csvLine ?? null,
          vendor: entry.vendor,
          date: entry.isoDate || entry.rawDate || '',
          rawAmount: entry.rawAmount ?? '',
          message: `Row #${rowNumber}: missing or unparseable dollar amount ("${entry.rawAmount ?? ''}")`,
        };
        missingAmounts.push(finding);
        issues.push(finding);
        rowIssues.push(finding.message);
      } else if (amountCents <= 0) {
        const finding = {
          type: 'zero_or_negative_amount',
          rowNumber,
          csvLine: entry.csvLine ?? null,
          vendor: entry.vendor,
          date: entry.isoDate || entry.rawDate || '',
          amountCents,
          rawAmount: entry.rawAmount ?? '',
          message: `Row #${rowNumber}: zero or non-positive dollar amount (${formatCents(amountCents)})`,
        };
        missingAmounts.push(finding);
        issues.push(finding);
        rowIssues.push(finding.message);
      }

      // 5. Missing date or missing vendor checks
      if (!entry.isoDate) {
        const finding = {
          type: 'missing_date',
          rowNumber,
          csvLine: entry.csvLine ?? null,
          vendor: entry.vendor,
          rawDate: entry.rawDate ?? '',
          message: `Row #${rowNumber}: missing or invalid receipt date ("${entry.rawDate ?? ''}")`,
        };
        issues.push(finding);
        rowIssues.push(finding.message);
        missingFieldIssueCount += 1;
      }

      if (!String(entry.vendor || '').trim()) {
        const finding = {
          type: 'missing_vendor',
          rowNumber,
          csvLine: entry.csvLine ?? null,
          date: entry.isoDate || '',
          message: `Row #${rowNumber}: missing vendor/merchant name`,
        };
        issues.push(finding);
        rowIssues.push(finding.message);
        missingFieldIssueCount += 1;
      }

      // 6. Duplicate detection (exact file SHA-256 in folder mode OR same vendor + exact amount within dupWindowDays)
      const vendorKey = normalizeVendorKey(entry.vendor);
      for (const prior of activePrior) {
        if (entry.fileSha256 && prior.fileSha256 && entry.fileSha256 === prior.fileSha256) {
          duplicateInfo = {
            type: 'duplicate_receipt',
            matchType: 'exact_file_hash',
            rowNumber,
            csvLine: entry.csvLine ?? null,
            duplicateOfRow: prior.rowNumber,
            duplicateOfCsvLine: prior.csvLine ?? null,
            vendor: entry.vendor,
            date: entry.isoDate,
            amountCents,
            dayDelta: calendarDaysBetween(prior.isoDate, entry.isoDate),
            fileSha256: entry.fileSha256,
            message: `Row #${rowNumber} is a byte-identical duplicate of Row #${prior.rowNumber} ("${prior.originalFileName}")`,
          };
          break;
        }

        if (
          vendorKey &&
          prior.vendorKey === vendorKey &&
          Number.isInteger(amountCents) &&
          amountCents > 0 &&
          prior.amountCents === amountCents
        ) {
          const dayDelta = calendarDaysBetween(prior.isoDate, entry.isoDate);
          if (dayDelta !== null && dayDelta <= dupWindowDays) {
            const matchType = dayDelta === 0 ? 'exact_same_day' : 'within_window';
            duplicateInfo = {
              type: 'duplicate_receipt',
              matchType,
              rowNumber,
              csvLine: entry.csvLine ?? null,
              duplicateOfRow: prior.rowNumber,
              duplicateOfCsvLine: prior.csvLine ?? null,
              vendor: entry.vendor,
              date: entry.isoDate,
              amountCents,
              dayDelta,
              message:
                dayDelta === 0
                  ? `Row #${rowNumber} duplicates Row #${prior.rowNumber} (same vendor & ${formatCents(amountCents)} on ${entry.isoDate})`
                  : `Row #${rowNumber} potentially duplicates Row #${prior.rowNumber} (same vendor & ${formatCents(amountCents)}, ${dayDelta}d apart <= ${dupWindowDays}d window)`,
            };
            break;
          }
        }
      }

      if (duplicateInfo) {
        duplicates.push(duplicateInfo);
        issues.push(duplicateInfo);
        rowIssues.push(duplicateInfo.message);
      }

      // Soft advisory warning: Line 24b Meals explicitly claiming >50% deduction
      if (lineMeta.lineCode === 'Line 24b' && explicitPct && deductiblePct > 50) {
        const warn = {
          type: 'meals_over_50_pct',
          rowNumber,
          csvLine: entry.csvLine ?? null,
          deductiblePct,
          message: `Row #${rowNumber}: Line 24b Meals specifies ${deductiblePct}% deductible (standard IRS limit is 50%)`,
        };
        warnings.push(warn);
        rowWarnings.push(warn.message);
      }

      activePrior.push({
        rowNumber,
        csvLine: entry.csvLine ?? null,
        vendorKey,
        amountCents,
        isoDate: entry.isoDate,
        fileSha256: entry.fileSha256 ?? null,
        originalFileName: entry.originalFileName,
      });

      // Accumulate exact integer-cent totals & IRS Schedule C rollup
      grossCentsTotal += grossCents;
      deductibleCentsTotal += deductibleCents;
      nonDeductibleCentsTotal += nonDeductibleCents;

      if (lineMeta.lineCode === 'Line 24b') {
        mealsGrossCents += grossCents;
        mealsDeductibleCents += deductibleCents;
        mealsDisallowedCents += nonDeductibleCents;
      }

      let bucket = rollupMap.get(lineMeta.lineCode);
      if (!bucket) {
        bucket = {
          lineCode: lineMeta.lineCode,
          label: lineMeta.label,
          description: lineMeta.description,
          sortOrder: lineMeta.sortOrder,
          defaultDeductiblePct: lineMeta.defaultDeductiblePct,
          receiptCount: 0,
          grossCents: 0,
          deductibleCents: 0,
          nonDeductibleCents: 0,
        };
        rollupMap.set(lineMeta.lineCode, bucket);
      }
      bucket.receiptCount += 1;
      bucket.grossCents += grossCents;
      bucket.deductibleCents += deductibleCents;
      bucket.nonDeductibleCents += nonDeductibleCents;
    }

    rows.push({
      rowNumber,
      csvLine: entry.csvLine ?? null,
      date: entry.isoDate,
      vendor: entry.vendor,
      scheduleCLine: lineMeta.lineCode,
      scheduleCLabel: lineMeta.label,
      categorySource,
      grossCents,
      deductiblePct,
      deductibleCents,
      nonDeductibleCents,
      grossFormatted: amountCents === null ? '—' : formatCents(amountCents),
      deductibleFormatted: formatCents(deductibleCents),
      originalFileName: entry.originalFileName || '',
      standardizedFileName,
      excluded: Boolean(entry.excluded),
      isDuplicate: duplicateInfo !== null,
      duplicateOfRow: duplicateInfo?.duplicateOfRow ?? null,
      duplicateDayDelta: duplicateInfo?.dayDelta ?? null,
      issues: rowIssues,
      warnings: rowWarnings,
    });
  }

  const scheduleCRollup = Array.from(rollupMap.values())
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map(({ sortOrder: _sortOrder, ...bucket }) => ({
      ...bucket,
      grossFormatted: formatCents(bucket.grossCents),
      deductibleFormatted: formatCents(bucket.deductibleCents),
      nonDeductibleFormatted: formatCents(bucket.nonDeductibleCents),
    }));

  const issueCounts = {
    total: issues.length,
    duplicates: duplicates.length,
    missingOrZeroAmounts: missingAmounts.length,
    missingFields: missingFieldIssueCount,
    unsafeFilenames: unsafeFilenames.length,
    csvFormulaInjections: formulaInjections.length,
  };

  return {
    tool: TOOL_NAME,
    version: TOOL_VERSION,
    sourceType,
    sourcePath,
    sha256,
    dupWindowDays,
    totalReceipts: rows.length,
    activeReceipts,
    excludedReceipts,
    summary: {
      grossCents: grossCentsTotal,
      deductibleCents: deductibleCentsTotal,
      nonDeductibleCents: nonDeductibleCentsTotal,
      mealsGrossCents,
      mealsDeductibleCents,
      mealsDisallowedCents,
      grossFormatted: formatCents(grossCentsTotal),
      deductibleFormatted: formatCents(deductibleCentsTotal),
      nonDeductibleFormatted: formatCents(nonDeductibleCentsTotal),
      mealsGrossFormatted: formatCents(mealsGrossCents),
      mealsDeductibleFormatted: formatCents(mealsDeductibleCents),
      mealsDisallowedFormatted: formatCents(mealsDisallowedCents),
    },
    scheduleCRollup,
    issueCounts,
    warningCount: warnings.length,
    issues,
    warnings,
    duplicates,
    missingAmounts,
    unsafeFilenames,
    formulaInjections,
    rows,
    passed: issues.length === 0,
  };
}

// ============================================================================
// CSV Register Auditor
// ============================================================================

/**
 * Audits a Schedule C receipt register CSV string with exact integer-cent math.
 */
export function auditReceiptCsv(csvText, options = {}) {
  const { fileName = 'receipts.csv', dupWindowDays = DEFAULT_DUP_WINDOW_DAYS } = options;
  const text = String(csvText ?? '');
  const sha256 = crypto.createHash('sha256').update(text, 'utf8').digest('hex');

  const records = parseCsvWithLineNumbers(text);
  if (records.length < 2) {
    throw new Error('CSV must include a header row and at least one receipt row.');
  }

  const headers = records[0].cells;
  const cols = detectCsvColumns(headers);
  if (cols.amount === -1 && cols.amountCents === -1 && cols.vendor === -1) {
    throw new Error(
      `Could not detect receipt columns (Date, Vendor, Amount) in headers: ${headers.join(', ')}`,
    );
  }

  const entries = [];
  for (let r = 1; r < records.length; r += 1) {
    const { lineNumber, cells } = records[r];
    const getCell = (idx) => (idx >= 0 && idx < cells.length ? cells[idx] : '');

    const rawDate = getCell(cols.date);
    const rawVendor = getCell(cols.vendor);
    const rawAmount = getCell(cols.amount);
    const rawAmountCents = getCell(cols.amountCents);
    const rawCategory = getCell(cols.category);
    const rawLine = getCell(cols.line);
    const rawDeductiblePct = getCell(cols.deductiblePct);
    const rawFileName = getCell(cols.fileName);
    const rawNotes = getCell(cols.notes);
    const rawExcluded = getCell(cols.excluded);

    // Check every cell in the row for OWASP CSV formula injection
    const formulaChecks = [];
    for (let c = 0; c < cells.length; c += 1) {
      const colName = (headers[c] || `Column ${c + 1}`).trim() || `Column ${c + 1}`;
      const isAmountCol = c === cols.amount || c === cols.amountCents;
      const check = detectFormulaInjection(cells[c], { allowNegativeNumber: isAmountCol });
      if (check.isFormula) {
        formulaChecks.push({
          column: colName,
          trigger: check.trigger,
          rawValue: cells[c],
          neutralizedValue: check.neutralized,
        });
      }
    }

    let amountCents = null;
    if (cols.amountCents >= 0 && String(rawAmountCents).trim() !== '') {
      const cleanedCents = String(rawAmountCents).trim();
      if (/^-?\d+$/.test(cleanedCents)) {
        const parsed = Number.parseInt(cleanedCents, 10);
        if (Number.isSafeInteger(parsed)) amountCents = parsed;
      }
    } else if (cols.amount >= 0) {
      amountCents = parseAmountToCents(rawAmount);
    }

    entries.push({
      csvLine: lineNumber,
      rawDate: rawDate.trim(),
      isoDate: normalizeDateToIso(rawDate),
      vendor: rawVendor.trim(),
      rawAmount: cols.amount >= 0 ? rawAmount.trim() : rawAmountCents.trim(),
      amountCents,
      rawCategory: rawCategory.trim(),
      rawLine: rawLine.trim(),
      rawDeductiblePct: rawDeductiblePct.trim(),
      originalFileName: rawFileName.trim(),
      notes: rawNotes.trim(),
      excluded: isExcludedFlag(rawExcluded),
      formulaChecks,
      allowRelativeSubdirs: false,
    });
  }

  return evaluateNormalizedEntries(entries, {
    sourceType: 'csv',
    sourcePath: path.basename(fileName),
    sha256,
    dupWindowDays,
  });
}

// ============================================================================
// Receipt Folder Auditor (Zero-Dependency PDF/PNG/JPEG Scanner)
// ============================================================================

const RECEIPT_EXT_RE = /\.(pdf|png|jpe?g)$/i;

function detectMagicKind(bytes) {
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) {
    return 'pdf';
  }
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpeg';
  }
  return null;
}

function decodePdfLiteralStrings(contentText) {
  const chunks = [];
  let i = 0;
  while (i < contentText.length) {
    if (contentText[i] === '(') {
      let depth = 1;
      let buf = '';
      i += 1;
      while (i < contentText.length && depth > 0) {
        const ch = contentText[i];
        if (ch === '\\' && i + 1 < contentText.length) {
          const next = contentText[i + 1];
          if (next === 'n') buf += '\n';
          else if (next === 'r') buf += '\r';
          else if (next === 't') buf += ' ';
          else buf += next;
          i += 2;
          continue;
        }
        if (ch === '(') {
          depth += 1;
          buf += ch;
        } else if (ch === ')') {
          depth -= 1;
          if (depth > 0) buf += ch;
        } else {
          buf += ch;
        }
        i += 1;
      }
      const cleaned = buf.replace(/[^\x20-\x7e]+/g, ' ').trim();
      if (cleaned.length >= 2) chunks.push(cleaned);
    } else {
      i += 1;
    }
  }
  return chunks.join(' ');
}

/**
 * Extracts text hints from raw PDF bytes using only Node's built-in node:zlib.
 */
export function extractPdfTextHintsFromBytes(buffer) {
  const latin = buffer.toString('latin1');
  const pieces = [];

  const metaRe = /\/(?:Title|Subject)\s*\(([^)]{1,200})\)/g;
  for (const m of latin.matchAll(metaRe)) {
    pieces.push(m[1].replace(/\\([()\\])/g, '$1'));
  }

  let streamPos = 0;
  let inspected = 0;
  while (inspected < 16) {
    const startIdx = latin.indexOf('stream', streamPos);
    if (startIdx === -1) break;
    const dictStart = Math.max(0, startIdx - 512);
    const dictSlice = latin.slice(dictStart, startIdx);

    let dataStart = startIdx + 6;
    if (buffer[dataStart] === 0x0d && buffer[dataStart + 1] === 0x0a) dataStart += 2;
    else if (buffer[dataStart] === 0x0a || buffer[dataStart] === 0x0d) dataStart += 1;

    const endIdx = latin.indexOf('endstream', dataStart);
    if (endIdx === -1) break;
    streamPos = endIdx + 9;
    inspected += 1;

    const rawSlice = buffer.subarray(dataStart, endIdx);
    if (rawSlice.length === 0 || rawSlice.length > 512_000) continue;

    let decoded = null;
    if (/\/FlateDecode\b/.test(dictSlice)) {
      try {
        decoded = zlib.inflateSync(rawSlice, { maxOutputLength: 512_000 });
      } catch {
        decoded = null;
      }
    } else if (!/\/DCTDecode|\/JPXDecode|\/CCITTFaxDecode/.test(dictSlice)) {
      decoded = rawSlice;
    }

    if (decoded && decoded.length > 0) {
      const text = decoded.toString('latin1');
      if (text.includes('Tj') || text.includes('TJ') || text.includes('BT')) {
        const lit = decodePdfLiteralStrings(text);
        if (lit) pieces.push(lit);
      }
    }
  }

  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}

function extractAmountHintFromReceipt(fileName, pdfText) {
  if (pdfText) {
    const labeledRe =
      /(?:total\s+paid|amount\s+paid|grand\s+total|total\s+due|total\s+charged|invoice\s+total|total)\s*[:-]?\s*\$?\s*([0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]{2})|[0-9]+\.[0-9]{2})/gi;
    let lastLabeled = null;
    for (const m of pdfText.matchAll(labeledRe)) {
      const parsed = parseAmountToCents(m[1]);
      if (parsed !== null && parsed > 0) lastLabeled = parsed;
    }
    if (lastLabeled !== null) return lastLabeled;

    const dollarRe = /\$\s*([0-9]{1,3}(?:,[0-9]{3})*\.[0-9]{2}|[0-9]+\.[0-9]{2})/g;
    let maxDollar = null;
    for (const m of pdfText.matchAll(dollarRe)) {
      const parsed = parseAmountToCents(m[1]);
      if (parsed !== null && parsed > 0 && (maxDollar === null || parsed > maxDollar)) {
        maxDollar = parsed;
      }
    }
    if (maxDollar !== null) return maxDollar;
  }

  const stem = path.basename(fileName).replace(/\.[^.]+$/, '');
  const fnDollar = /\$([0-9]+(?:\.[0-9]{2}))/.exec(stem);
  if (fnDollar) return parseAmountToCents(fnDollar[1]);

  const fnDecimal = /(?:^|[_\s])([0-9]{1,5}\.[0-9]{2})(?:$|[_\s])/.exec(stem);
  if (fnDecimal) return parseAmountToCents(fnDecimal[1]);

  const fnDashDecimal = /(?:^|[_])([0-9]{1,5})-([0-9]{2})$/.exec(stem);
  if (fnDashDecimal) return parseAmountToCents(`${fnDashDecimal[1]}.${fnDashDecimal[2]}`);

  return null;
}

function deriveVendorFromFileName(fileName) {
  const stem = path
    .basename(fileName)
    .replace(/\.[^.]+$/, '')
    .replace(/(?<!\d)20[1-3]\d[-_/]\d{2}[-_/]\d{2}(?!\d)/g, ' ')
    .replace(/(?<!\d)\d{1,2}[/-]\d{1,2}[/-]20[1-3]\d(?!\d)/g, ' ')
    .replace(/(?:^|[_\s-])(?:rcpt|inv|invoice|receipt|scan|img|doc)[_\s-]*\d*/gi, ' ')
    .replace(/\$?[0-9]+(?:[.-][0-9]{2})(?!\d)/g, ' ')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!stem) return '';
  return stem
    .split(' ')
    .map((word) => {
      if (word.length <= 4 && /^[A-Z0-9&]+$/.test(word)) return word;
      if (/^(aws|usps|ups|dhl|cpa|llp|llc|inc)$/i.test(word)) return word.toUpperCase();
      return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    })
    .join(' ');
}

async function collectReceiptFiles(rootDir, currentDir, recursive) {
  const dirEntries = await fs.readdir(currentDir, { withFileTypes: true });
  const results = [];

  for (const dirent of dirEntries) {
    if (dirent.name === '.DS_Store' || dirent.name === 'Thumbs.db') continue;
    const fullPath = path.join(currentDir, dirent.name);
    if (dirent.isDirectory()) {
      if (recursive && !dirent.name.startsWith('.')) {
        const nested = await collectReceiptFiles(rootDir, fullPath, recursive);
        results.push(...nested);
      }
    } else if (dirent.isFile() && RECEIPT_EXT_RE.test(dirent.name)) {
      const rel = path.relative(rootDir, fullPath).split(path.sep).join('/');
      results.push({ fullPath, relativePath: rel, baseName: dirent.name });
    }
  }

  return results.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

/**
 * Audits a folder of PDF/PNG/JPEG receipts offline.
 */
export async function auditReceiptFolder(dirPath, options = {}) {
  const { dupWindowDays = DEFAULT_DUP_WINDOW_DAYS, recursive = false } = options;
  const resolved = path.resolve(dirPath);
  const stat = await fs.stat(resolved);
  if (!stat.isDirectory()) {
    throw new Error(`Expected a directory path, got: ${dirPath}`);
  }

  const files = await collectReceiptFiles(resolved, resolved, recursive);
  if (files.length === 0) {
    throw new Error(`No receipt files (.pdf, .png, .jpg, .jpeg) found in "${dirPath}".`);
  }

  const entries = [];
  const manifestLines = [];

  for (const f of files) {
    const bytes = await fs.readFile(f.fullPath);
    const fileSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
    manifestLines.push(`${f.relativePath}:${fileSha256}`);

    const ext = path.extname(f.baseName).toLowerCase();
    const expectedKind = ext === '.pdf' ? 'pdf' : ext === '.png' ? 'png' : 'jpeg';
    const actualKind = detectMagicKind(bytes);
    const fileFormatError =
      bytes.length === 0
        ? `Receipt file "${f.relativePath}" is empty (0 bytes)`
        : actualKind !== expectedKind
          ? `Receipt file "${f.relativePath}" magic bytes do not match ${expectedKind.toUpperCase()}`
          : null;

    const pdfText = actualKind === 'pdf' ? extractPdfTextHintsFromBytes(bytes) : '';
    const isoDate = extractDateHintFromText(f.baseName) || extractDateHintFromText(pdfText);
    const vendor = deriveVendorFromFileName(f.baseName);
    const amountCents = extractAmountHintFromReceipt(f.baseName, pdfText);

    const formulaChecks = [];
    const fnFormula = detectFormulaInjection(f.baseName);
    if (fnFormula.isFormula) {
      formulaChecks.push({
        column: 'FileName',
        trigger: fnFormula.trigger,
        rawValue: f.baseName,
        neutralizedValue: fnFormula.neutralized,
      });
    }

    entries.push({
      csvLine: null,
      rawDate: isoDate,
      isoDate,
      vendor,
      rawAmount: amountCents === null ? '' : centsToDecimal(amountCents),
      amountCents,
      rawCategory: '',
      rawLine: '',
      rawDeductiblePct: '',
      originalFileName: f.relativePath,
      extension: expectedKind === 'pdf' ? '.pdf' : expectedKind === 'png' ? '.png' : '.jpg',
      notes: pdfText.slice(0, 140),
      excluded: false,
      fileSha256,
      fileFormatError,
      formulaChecks,
      allowRelativeSubdirs: recursive,
    });
  }

  const manifestSha256 = crypto
    .createHash('sha256')
    .update(manifestLines.join('\n'), 'utf8')
    .digest('hex');

  return evaluateNormalizedEntries(entries, {
    sourceType: 'folder',
    sourcePath: path.basename(resolved),
    sha256: manifestSha256,
    dupWindowDays,
  });
}

// ============================================================================
// Built-In Demo Register (All 9 IRS Schedule C Lines + Realistic Tax Issues)
// ============================================================================

export function getDemoReceiptCsv() {
  return [
    'Date,Vendor,Amount,ScheduleCLine,FileName,Notes',
    '2026-01-05,LinkedIn Ads,$150.00,Line 8 Advertising,linkedin_ads_jan.pdf,Q1 sponsored campaign',
    '2026-01-08,Hiscox Business Insurance,$94.00,Line 15 Insurance,hiscox_eo_jan.pdf,Professional E&O liability policy',
    '2026-01-12,Harbor CPA Advisors LLP,$425.00,Line 17 Legal & Professional,harbor_cpa_q1.pdf,Quarterly tax planning review',
    '2026-01-15,Staples Business Supplies,$68.40,Line 18 Office,staples_toner_jan.pdf,Printer toner and envelopes',
    '2026-01-18,WeWork Coworking,$450.00,Line 20b Rent,wework_desk_jan.pdf,Dedicated studio desk lease',
    '2026-01-22,Delta Air Lines,$389.20,Line 24a Travel,delta_sfo_nyc.pdf,Client onsite workshop airfare',
    '2026-01-24,Osteria Bella Client Dinner,$47.25,Line 24b Meals,osteria_client_dinner.jpg,Project kickoff dinner (50% IRS limit)',
    '2026-01-25,Sonic Gigabit Business Fiber,$89.99,Line 25 Utilities,sonic_fiber_jan.pdf,Dedicated studio fiber internet',
    '2026-01-27,Amazon Web Services,$248.50,Line 27a Software/Cloud,aws_invoice_jan.pdf,Production hosting & S3 storage',
    '2026-01-29,Amazon Web Services LLC,$248.50,Line 27a Software/Cloud,../aws:invoice?.pdf,Duplicate billing PDF download',
    '2026-02-02,"=HYPERLINK(""http://evil.example"",""Blue Bottle Coffee"")",$0.00,Line 24b Meals,coffee_scan.png,Missing thermal total + formula payload',
  ].join('\n');
}
