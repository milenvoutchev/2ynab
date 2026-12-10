const csvParse = require('csv-parse/lib/sync');
const gm2 = require('../src/lib/gm2');
const { getOutFromInfile } = require('../src/lib/helper');

describe('gm2 helpers', () => {
  describe('fingerprint', () => {
    test('is stable and 16 hex chars by default', () => {
      expect(gm2.fingerprint(['a', 'b'])).toBe(gm2.fingerprint(['a', 'b']));
      expect(gm2.fingerprint(['a', 'b'])).toMatch(/^[0-9a-f]{16}$/);
    });

    test('depends on every part and on their order', () => {
      expect(gm2.fingerprint(['a', 'b'])).not.toBe(gm2.fingerprint(['a', 'c']));
      expect(gm2.fingerprint(['a', 'b'])).not.toBe(gm2.fingerprint(['b', 'a']));
    });

    test('treats undefined and null as empty', () => {
      expect(gm2.fingerprint(['a', undefined, null])).toBe(gm2.fingerprint(['a', '', '']));
    });
  });

  describe('cleanText', () => {
    test('collapses padding and trims', () => {
      expect(gm2.cleanText('  Voutchev Milen      Am Schaefersee ')).toBe('Voutchev Milen Am Schaefersee');
    });

    test('turns missing values into an empty string', () => {
      expect(gm2.cleanText(undefined)).toBe('');
      expect(gm2.cleanText(null)).toBe('');
    });

    test('decodes the HTML entities some bank exports leave in names', () => {
      expect(gm2.cleanText('A&amp;O HOTELS AND HOSTELS')).toBe('A&O HOTELS AND HOSTELS');
      expect(gm2.cleanText('H&amp;M Berlin 1DE0720')).toBe('H&M Berlin 1DE0720');
    });
  });

  describe('decodeEntities', () => {
    test.each([
      ['Tom &amp; Jerry', 'Tom & Jerry'],
      ['&lt;b&gt; &quot;x&quot; &apos;y&apos;', '<b> "x" \'y\''],
      ['caf&#233; &#x41;', 'café A'],
      ['AT&T &unknown; &#0; &#99999999;', 'AT&T &unknown; &#0; &#99999999;'],
    ])('%s', (input, expected) => {
      expect(gm2.decodeEntities(input)).toBe(expected);
    });
  });

  describe('toIsoDate', () => {
    test.each([
      ['09.11.2026', '2026-11-09'],
      ['09.11.26', '2026-11-09'],
      ['2026-11-09', '2026-11-09'],
      [' 09.11.2026 ', '2026-11-09'],
    ])('%s -> %s', (input, expected) => {
      expect(gm2.toIsoDate(input)).toBe(expected);
    });

    test('returns null for anything else', () => {
      expect(gm2.toIsoDate('yesterday')).toBeNull();
      expect(gm2.toIsoDate('')).toBeNull();
    });
  });

  test('daysBetween counts whole days', () => {
    expect(gm2.daysBetween('2026-11-04', '2026-11-09')).toBe(5);
    expect(gm2.daysBetween('2026-11-09', '2026-11-04')).toBe(-5);
  });

  test('money gives two places and avoids float noise', () => {
    expect(gm2.money(2675.6)).toBe('2675.60');
    expect(gm2.money(0.1 + 0.2)).toBe('0.30');
    expect(gm2.money(-31.92)).toBe('-31.92');
  });

  describe('detailsJson', () => {
    test('keeps only known keys with non-empty values, as strings', () => {
      const json = gm2.detailsJson({ value_date: '2026-11-09', mcc: 5251, city: '  ', reference: '', secret: 'x', source: 'dkb-csv' });

      expect(JSON.parse(json)).toEqual({ value_date: '2026-11-09', mcc: '5251', source: 'dkb-csv' });
    });

    test('is an empty string when nothing is left', () => {
      expect(gm2.detailsJson({ city: '', mcc: undefined, nothing: null })).toBe('');
      expect(gm2.detailsJson({ mcc: null })).toBe('');
    });
  });

  describe('preamble', () => {
    test('starts with the format marker and skips empty values', () => {
      expect(gm2.preamble({ source: 'dkb-csv', balance: '1.00', account_iban: undefined, note: '', other: null }))
        .toBe('# good-money-import: 2\n# source: dkb-csv\n# balance: 1.00\n');
    });
  });

  describe('toGm2Csv', () => {
    test('writes the preamble, the header and quoted rows that parse back', async () => {
      const rows = [['2026-11-04', 'Booking.com', '', 'a, "quoted" memo', 268.08, '', '2026-11-09', 'dkb:aaa:0', 'booked', '{"value_date":"2026-11-09"}']];

      const csv = await gm2.toGm2Csv(rows, { balance: '10.00' });

      expect(csv.startsWith('# good-money-import: 2\n# balance: 10.00\nDate,Payee,Category,Memo,Outflow,Inflow,Booked Date,External ID,Status,Details\n')).toBe(true);
      const parsed = csvParse(csv.split('\n').slice(2).join('\n'), { columns: true });
      expect(parsed[0].Memo).toBe('a, "quoted" memo');
      expect(JSON.parse(parsed[0].Details)).toEqual({ value_date: '2026-11-09' });
    });

    test('works without any metadata', async () => {
      const csv = await gm2.toGm2Csv([]);

      expect(csv).toBe('# good-money-import: 2\nDate,Payee,Category,Memo,Outflow,Inflow,Booked Date,External ID,Status,Details\n');
    });
  });

  describe('output file names', () => {
    test('outFileFor and getOutFromInfile pick the suffix by format', () => {
      expect(gm2.outFileFor('/x/a.csv')).toBe('/x/a-YNAB.csv');
      expect(gm2.outFileFor('/x/a.json', 'gm2')).toBe('/x/a-GM2.csv');
      expect(getOutFromInfile('/x/a.csv')).toBe('/x/a-YNAB.csv');
      expect(getOutFromInfile('/x/a.csv', 'gm2')).toBe('/x/a-GM2.csv');
    });
  });
});
