const fs = require('fs');
const os = require('os');
const path = require('path');
const csvParse = require('csv-parse/lib/sync');
const DkbGirokonto2026Strategy = require('../src/strategy/DkbGirokonto2026Strategy');

const HEADER = [
  '﻿"Girokonto";"DE88120300001056358037"',
  '"Zeitraum:";"30.10.2026 - 08.12.2026"',
  '"Kontostand vom 08.12.2026:";"2.675,60 €"',
  '""',
  '"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"',
].join('\n');

const q = value => `"${value}"`;
const row = ({ booked = '09.11.26', value = '09.11.26', status = 'Gebucht', payer = 'ISSUER', payee = 'Booking.com', memo = '', type = 'Ausgang', iban = 'DE96120300009005290904', amount = '-268,08', creditor = '', mandate = '', reference = '306308751364778' }) =>
  [booked, value, status, payer, payee, memo, type, iban, amount, creditor, mandate, reference].map(q).join(';');

const file = (...rows) => [HEADER, ...rows].join('\n') + '\n';

describe('DkbGirokonto2026Strategy.toGm2', () => {
  test('keeps the real-life date of a card payment, with booking and value date alongside', () => {
    const { rows } = DkbGirokonto2026Strategy.toGm2(file(
      row({ memo: 'VISA Debitkartenumsatz vom 04.11.2026', booked: '09.11.26', value: '10.11.26' }),
    ));

    const [date, payee, category, memo, outflow, inflow, booked, id, status, details] = rows[0];
    expect([date, payee, category, memo, outflow, inflow, booked, status]).toEqual([
      '2026-11-04', 'Booking.com', '', 'VISA Debitkartenumsatz vom 04.11.2026', 268.08, '', '2026-11-09', 'booked',
    ]);
    expect(id).toMatch(/^dkb:[0-9a-f]{16}:0$/);
    expect(JSON.parse(details)).toEqual({
      value_date: '2026-11-10',
      reference: '306308751364778',
      type: 'Ausgang',
      counterparty_iban: 'DE96120300009005290904',
      source: 'dkb-csv',
    });
  });

  test('takes a Sparplan trade date from "Wertp.Abrechn."', () => {
    const { rows } = DkbGirokonto2026Strategy.toGm2(file(
      row({ payee: 'DKB AG', memo: 'Depot 0504700881 Wertp.Abrechn. 05.11.2026 000002421428900 WKN A142N1', amount: '-501,5', booked: '09.11.26' }),
    ));

    expect(rows[0][0]).toBe('2026-11-05');
    expect(rows[0][6]).toBe('2026-11-09');
  });

  test('falls back to the booking date when the memo date is implausible (too old, or after booking)', () => {
    const { rows } = DkbGirokonto2026Strategy.toGm2(file(
      row({ memo: 'VISA Debitkartenumsatz vom 01.01.2026', booked: '09.11.26', reference: '1' }),
      row({ memo: 'VISA Debitkartenumsatz vom 12.11.2026', booked: '09.11.26', reference: '2' }),
    ));

    expect(rows.map(r => r[0])).toEqual(['2026-11-09', '2026-11-09']);
  });

  test('uses the booking date for rows that carry no date in their text', () => {
    const { rows } = DkbGirokonto2026Strategy.toGm2(file(row({ payee: 'Vodafone GmbH', memo: '11/2026 K-NR. 332683297', booked: '19.11.26', amount: '-29,99' })));

    expect(rows[0][0]).toBe('2026-11-19');
  });

  test('inflows take the payer as payee and parse German thousands separators', () => {
    const { rows } = DkbGirokonto2026Strategy.toGm2(file(
      row({ payer: 'VERISK PROPERTY GMBH', payee: 'Milen Voutchev', memo: 'LOHN / GEHALT 11/26', type: 'Eingang', amount: '3.981,41', booked: '24.11.26' }),
    ));

    expect(rows[0].slice(1, 6)).toEqual(['VERISK PROPERTY GMBH', '', 'LOHN / GEHALT 11/26', '', 3981.41]);
  });

  test('cleans padded names and memos for display', () => {
    const { rows } = DkbGirokonto2026Strategy.toGm2(file(row({ payee: 'Vodafone Deutschland GmbH        Beta-Str', memo: 'Rechnung    online' })));

    expect(rows[0][1]).toBe('Vodafone Deutschland GmbH Beta-Str');
    expect(rows[0][3]).toBe('Rechnung online');
  });

  test('skips zero-amount info rows', () => {
    const { rows } = DkbGirokonto2026Strategy.toGm2(file(row({ payee: 'DKB AG', memo: 'Abrechnung 30.09.2026 siehe Anlage', amount: '0' })));

    expect(rows).toEqual([]);
  });

  test('omits pending rows but accounts for them in the balance metadata', () => {
    const result = DkbGirokonto2026Strategy.toGm2(file(
      row({ status: 'Vorgemerkt', amount: '-31,92', reference: 'p1' }),
      row({ amount: '-10,00', reference: 'b1' }),
    ));

    expect(result.rows).toHaveLength(1);
    expect(result.skippedPending).toBe(1);
    expect(result.meta).toEqual({
      source: 'dkb-csv',
      account_iban: 'DE88120300001056358037',
      balance: '2675.60',
      balance_as_of: '2026-12-08',
      balance_includes_pending: true,
      omitted_pending_total: '-31.92',
    });
  });

  test('gives identical raw rows distinct, ordered ids, and the same ids again in another export', () => {
    const duplicate = row({ memo: 'two of a kind' });
    const first = DkbGirokonto2026Strategy.toGm2(file(duplicate, duplicate)).rows.map(r => r[7]);
    const again = DkbGirokonto2026Strategy.toGm2(file(row({ memo: 'something else' }), duplicate, duplicate)).rows.map(r => r[7]);

    expect(first[0]).toMatch(/:0$/);
    expect(first[1]).toMatch(/:1$/);
    expect(first[0].split(':')[1]).toBe(first[1].split(':')[1]);
    expect(again.slice(1)).toEqual(first);
  });

  test('derives the id from the raw fields: whitespace cleanup of the memo cannot change it, a different reference does', () => {
    const base = DkbGirokonto2026Strategy.toGm2(file(row({ memo: 'a  b' }))).rows[0][7];
    const other = DkbGirokonto2026Strategy.toGm2(file(row({ memo: 'a  b', reference: '999' }))).rows[0][7];

    expect(base).toBe(DkbGirokonto2026Strategy.toGm2(file(row({ memo: 'a  b' }))).rows[0][7]);
    expect(other).not.toBe(base);
  });

  test('leaves out the balance and IBAN metadata when the header block lacks them', () => {
    const text = ['"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"', row({})].join('\n');

    const { rows, meta } = DkbGirokonto2026Strategy.toGm2(text);

    expect(rows).toHaveLength(1);
    expect(meta).toEqual({ source: 'dkb-csv', account_iban: undefined });
  });

  test('refuses a file that is not a DKB Girokonto export', () => {
    expect(() => DkbGirokonto2026Strategy.toGm2('Date,Payee\n2026-01-01,x\n')).toThrow(/Buchungsdatum/);
  });
});

describe('DkbGirokonto2026Strategy#convertGm2', () => {
  test('writes a gm2 file whose preamble, header and rows read back', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm2-'));
    const input = path.join(dir, '08-12-2026_Umsatzliste_Girokonto_DE88120300001056358037.csv');
    const output = path.join(dir, 'out-GM2.csv');
    fs.writeFileSync(input, file(row({ memo: 'VISA Debitkartenumsatz vom 04.11.2026' }), row({ status: 'Vorgemerkt', amount: '-1,00', reference: 'p' })));

    await new DkbGirokonto2026Strategy().convertGm2(input, output);

    const written = fs.readFileSync(output, 'utf8');
    expect(written.split('\n').slice(0, 7)).toEqual([
      '# good-money-import: 2',
      '# source: dkb-csv',
      '# account_iban: DE88120300001056358037',
      '# balance: 2675.60',
      '# balance_as_of: 2026-12-08',
      '# balance_includes_pending: true',
      '# omitted_pending_total: -1.00',
    ]);
    const parsed = csvParse(written.split('\n').slice(7).join('\n'), { columns: true });
    expect(parsed).toHaveLength(1);
    expect(parsed[0]['Booked Date']).toBe('2026-11-09');
    expect(parsed[0].Date).toBe('2026-11-04');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('converts a file with nothing pending', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm2-'));
    const input = path.join(dir, 'in.csv');
    const output = path.join(dir, 'out-GM2.csv');
    fs.writeFileSync(input, file(row({})));

    await new DkbGirokonto2026Strategy().convertGm2(input, output);

    expect(fs.readFileSync(output, 'utf8')).toContain('# omitted_pending_total: 0.00');
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
