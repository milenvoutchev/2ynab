/**
 * Good Money import format v2 ("gm2") helpers.
 *
 * Spec: Good Money repo, `_docs/features/import-format-v2.md`. A gm2 file is a CSV with an optional
 * `# key: value` metadata preamble (balance, IBAN, …) and the YNAB columns plus
 * `Booked Date, External ID, Status, Details`.
 *
 * The one rule that matters: an External ID is derived from the bank's RAW fields only, never from the
 * rendered date or memo, so improving how those are rendered later can never change an ID.
 */
const crypto = require('crypto');
const stringify = require('csv-stringify');

const GM2_COLUMNS = ['Date', 'Payee', 'Category', 'Memo', 'Outflow', 'Inflow', 'Booked Date', 'External ID', 'Status', 'Details'];

/** Keys the importer accepts under Details; anything else would be dropped server-side. */
const DETAIL_KEYS = [
  'value_date', 'merchant_raw', 'merchant', 'city', 'mcc', 'bank_category',
  'transaction_at', 'counterparty_iban', 'reference', 'type', 'description_raw', 'source',
];

/** First `length` hex chars of the SHA-1 of the given parts joined with `|`. */
const fingerprint = (parts, length = 16) =>
  crypto.createHash('sha1').update(parts.map(p => (p === undefined || p === null ? '' : String(p))).join('|')).digest('hex').slice(0, length);

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Decode the HTML entities some bank JSON exports leave in names ("A&amp;O" → "A&O"). */
const decodeEntities = text => String(text).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
  if (body[0] === '#') {
    const code = body[1].toLowerCase() === 'x' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  }
  const named = NAMED_ENTITIES[body.toLowerCase()];

  return named === undefined ? whole : named;
});

/** Decode entities, collapse runs of whitespace and trim (banks pad names with spaces). */
const cleanText = value => decodeEntities(value === undefined || value === null ? '' : value).replace(/\s+/g, ' ').trim();

/** "DD.MM.YYYY" or "DD.MM.YY" (or already ISO) → "YYYY-MM-DD"; null when unparseable. */
const toIsoDate = value => {
  const text = cleanText(value);
  let match = text.match(/^(\d{2})\.(\d{2})\.(\d{4})$/);
  if (match) {
    return `${match[3]}-${match[2]}-${match[1]}`;
  }
  match = text.match(/^(\d{2})\.(\d{2})\.(\d{2})$/);
  if (match) {
    return `20${match[3]}-${match[2]}-${match[1]}`;
  }
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
};

const daysBetween = (isoA, isoB) => Math.round((Date.parse(isoB) - Date.parse(isoA)) / 86400000);

/** Money as a plain decimal string with two places ("2675.60"). */
const money = number => (Math.round(number * 100) / 100).toFixed(2);

/** Build the Details JSON string: only allowed keys, only non-empty values; '' when nothing is left. */
const detailsJson = object => {
  const clean = {};
  DETAIL_KEYS.forEach(key => {
    const value = object[key];
    if (value !== undefined && value !== null && String(value).trim() !== '') {
      clean[key] = String(value).trim();
    }
  });

  return Object.keys(clean).length ? JSON.stringify(clean) : '';
};

/** `# key: value` lines; undefined/empty values are left out. */
const preamble = meta => {
  const lines = ['# good-money-import: 2'];
  Object.keys(meta).forEach(key => {
    if (meta[key] !== undefined && meta[key] !== null && meta[key] !== '') {
      lines.push(`# ${key}: ${meta[key]}`);
    }
  });

  return lines.join('\n') + '\n';
};

/**
 * @param {Array<Array>} rows rows in GM2_COLUMNS order
 * @param {object} meta preamble key/values
 * @returns {Promise<string>}
 */
const toGm2Csv = (rows, meta = {}) => new Promise((resolve, reject) => {
  const out = [];
  const stringifier = stringify({ header: true, delimiter: ',', columns: GM2_COLUMNS });
  stringifier
    .on('error', reject)
    .on('data', buffer => out.push(buffer.toString()))
    .on('end', () => resolve(preamble(meta) + out.join('')));
  rows.forEach(row => stringifier.write(row));
  stringifier.end();
});

/** Out file name for a format: "x.csv" → "x-GM2.csv" (v1: "x-YNAB.csv"). */
const outFileFor = (filename, format = 'ynab') => {
  const basename = filename.slice(0, (filename.lastIndexOf('.') >>> 0));

  return `${basename}-${format === 'gm2' ? 'GM2' : 'YNAB'}.csv`;
};

module.exports = {
  GM2_COLUMNS,
  DETAIL_KEYS,
  fingerprint,
  cleanText,
  decodeEntities,
  toIsoDate,
  daysBetween,
  money,
  detailsJson,
  preamble,
  toGm2Csv,
  outFileFor,
};
