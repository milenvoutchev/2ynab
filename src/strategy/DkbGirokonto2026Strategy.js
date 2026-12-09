const fs = require('fs');
const parse = require('csv-parse/lib/sync');
const parseDecimalNumber = require('parse-decimal-number');
const { loadCsvConfig, getBankConfig } = require('../lib/configLoader.js');
const { writeOut } = require('../lib/file.js');
const gm2 = require('../lib/gm2.js');
const CsvStrategy = require('./CsvStrategy');

const CONFIG = loadCsvConfig('DE Deutsche Kreditbank checking new', getBankConfig);

// Add row filter to exclude zero-amount transactions
CONFIG.rowFilter = (row) => {
  const amount = parseDecimalNumber(row.Inflow, ".,");
  return amount !== 0;
};

class DkbGirokonto2026Strategy extends CsvStrategy {

  constructor() {
    super(CONFIG);
    console.log('DkbGirokonto2026Strategy');
  }

  /**
   * E.g. 05-05-2026_Umsatzliste_Girokonto_DE88120300001056358037.csv
   */
  static get filenamePattern() {
    return CONFIG.filenamePattern;
  }

  /**
   * Convert German dot-separated date to slash-separated.
   * @param {string} dateStr
   * @returns {string}
   */
  static convertDate(dateStr) {
    return dateStr.replace(/\./g, '/');
  }

  /**
   * @param {object} data - parsed CSV row keyed by column names (Date, Payer, Payee, Memo, Inflow)
   * @returns {Array} YNAB row: [Date, Payee, Category, Memo, Outflow, Inflow]
   */
  static lineTransform(data) {
    const amount  = parseDecimalNumber(data.Inflow, ".,");
    const date    = DkbGirokonto2026Strategy.convertDate(data.Date);
    const outflow = Math.abs(Math.min(amount, 0));
    const inflow  = Math.abs(Math.max(amount, 0));
    const payee   = amount > 0 ? data.Payer : data.Payee;

    return [date, payee, '', data.Memo, outflow > 0 ? outflow : '', inflow > 0 ? inflow : ''];
  }
}

/** Card payments and Sparplan trades name the day the payment really happened in their text. */
const REAL_DATE_RE = /(?:Debitkartenumsatz vom|Wertp\.Abrechn\.)\s+(\d{2}\.\d{2}\.\d{4})/;

/** The booking date can trail the real-life date by a few days (weekends); anything wilder is not a real date. */
const MAX_BOOKING_LAG_DAYS = 10;

/**
 * Convert one raw DKB Girokonto export (all columns, incl. the header block) to Good Money format v2.
 *
 * @param {string} text file contents
 * @returns {{rows: Array<Array>, meta: object, skippedPending: number}}
 */
DkbGirokonto2026Strategy.toGm2 = function toGm2(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

  const headerIndex = lines.findIndex(line => line.startsWith('"Buchungsdatum"'));
  if (headerIndex < 0) {
    throw new Error('Not a DKB Girokonto export: no "Buchungsdatum" header row found');
  }

  const ibanMatch = lines.slice(0, headerIndex).join('\n').match(/"Girokonto";"([^"]+)"/);
  const balanceMatch = lines.slice(0, headerIndex).join('\n').match(/"Kontostand vom (\d{2}\.\d{2}\.\d{4}):";"([^"]+)"/);

  const records = parse(lines.slice(headerIndex).join('\n'), { columns: true, delimiter: ';', skip_empty_lines: true, relax_column_count: true });

  const occurrences = {};
  const rows = [];
  let omittedPendingTotal = 0;
  let skippedPending = 0;

  records.forEach(record => {
    const amount = parseDecimalNumber(record['Betrag (€)'], '.,');
    if (amount === 0) {
      return;
    }

    // Pending ("Vorgemerkt") rows have no stable identity — their raw fields change when they book.
    // They are left out of the file; the balance in the preamble still contains them.
    if (record.Status !== 'Gebucht') {
      omittedPendingTotal += amount;
      skippedPending += 1;
      return;
    }

    const booked = gm2.toIsoDate(record.Buchungsdatum);
    const valueDate = gm2.toIsoDate(record.Wertstellung);
    const memo = gm2.cleanText(record.Verwendungszweck);

    let date = booked;
    const realMatch = memo.match(REAL_DATE_RE);
    if (realMatch) {
      const real = gm2.toIsoDate(realMatch[1]);
      const lag = gm2.daysBetween(real, booked);
      if (lag >= 0 && lag <= MAX_BOOKING_LAG_DAYS) {
        date = real;
      }
    }

    // Identity: the raw fields only, plus how many identical rows came before it in this file.
    const base = gm2.fingerprint([
      record.Buchungsdatum, record.Wertstellung, record['Betrag (€)'], record['Zahlungspflichtige*r'],
      record['Zahlungsempfänger*in'], record.Verwendungszweck, record.Umsatztyp,
      record.Kundenreferenz, record.Mandatsreferenz,
    ]);
    const occurrence = occurrences[base] || 0;
    occurrences[base] = occurrence + 1;

    const payee = gm2.cleanText(amount > 0 ? record['Zahlungspflichtige*r'] : record['Zahlungsempfänger*in']);
    const details = gm2.detailsJson({
      value_date: valueDate,
      reference: gm2.cleanText(record.Kundenreferenz),
      type: gm2.cleanText(record.Umsatztyp),
      counterparty_iban: gm2.cleanText(record.IBAN),
      source: 'dkb-csv',
    });

    rows.push([
      date,
      payee,
      '',
      memo,
      amount < 0 ? Math.abs(amount) : '',
      amount > 0 ? amount : '',
      booked,
      `dkb:${base}:${occurrence}`,
      'booked',
      details,
    ]);
  });

  const meta = { source: 'dkb-csv', account_iban: ibanMatch ? ibanMatch[1] : undefined };
  if (balanceMatch) {
    meta.balance = gm2.money(parseDecimalNumber(balanceMatch[2].replace(/[^\d.,-]/g, ''), '.,'));
    meta.balance_as_of = gm2.toIsoDate(balanceMatch[1]);
    // DKB's balance includes the bank's pending items; the file leaves those out.
    meta.balance_includes_pending = true;
    meta.omitted_pending_total = gm2.money(omittedPendingTotal);
  }

  return { rows, meta, skippedPending };
};

/**
 * @param {string} inFile
 * @param {string} outFile
 * @returns {Promise<void>}
 */
DkbGirokonto2026Strategy.prototype.convertGm2 = async function convertGm2(inFile, outFile) {
  console.log(`In: ${inFile}`);

  const { rows, meta, skippedPending } = DkbGirokonto2026Strategy.toGm2(fs.readFileSync(inFile, { encoding: 'utf8' }));
  console.log(`Transform: ${rows.length}${skippedPending ? ` (${skippedPending} pending omitted)` : ''}`);

  writeOut(outFile, await gm2.toGm2Csv(rows, meta));
  console.log(`Written: ${outFile}`);
};

module.exports = DkbGirokonto2026Strategy;
