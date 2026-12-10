const fs = require('fs');
const os = require('os');
const path = require('path');
const HanseaticbankJsonStrategy = require('../src/strategy/HanseaticbankJsonStrategy');

const transaction = (overrides = {}) => ({
  transactionDate: '30.10.2026',
  transactionTime: '17:41',
  date: '02.11.2026',
  amount: -11.68,
  booked: true,
  description: 'OBI SAGT DANKE Berlin-Weddin',
  transactionId: '486303601072727',
  currencyCode: 978,
  merchantName: 'OBI SAGT DANKE',
  merchantData: { name: 'OBI', category: 'Shopping' },
  city: 'Berlin-Weddin',
  mcc: '5251',
  foreignAmount: '11,68 EUR',
  ...overrides,
});

describe('HanseaticbankJsonStrategy.gm2Row', () => {
  test('maps a card payment: real-life date, booking date, id and bank details', () => {
    const [date, payee, category, memo, outflow, inflow, booked, id, status, details] = HanseaticbankJsonStrategy.gm2Row(transaction());

    expect([date, payee, category, memo, outflow, inflow, booked, id, status]).toEqual([
      '2026-10-30', 'OBI SAGT DANKE', '', 'Berlin-Weddin · Shopping', 11.68, '', '2026-11-02', 'hb:486303601072727', 'booked',
    ]);
    expect(JSON.parse(details)).toEqual({
      merchant: 'OBI',
      city: 'Berlin-Weddin',
      mcc: '5251',
      bank_category: 'Shopping',
      transaction_at: '2026-10-30T17:41',
      description_raw: 'OBI SAGT DANKE Berlin-Weddin',
      source: 'hanseatic-json',
    });
  });

  test('does not export pending transactions', () => {
    expect(HanseaticbankJsonStrategy.gm2Row(transaction({ booked: false }))).toBeNull();
  });

  test('puts credits in the inflow column', () => {
    const row = HanseaticbankJsonStrategy.gm2Row(transaction({ amount: 25 }));

    expect(row.slice(4, 6)).toEqual(['', 25]);
  });

  test('shows a foreign-currency amount in the memo, not a same-currency one', () => {
    const foreign = HanseaticbankJsonStrategy.gm2Row(transaction({ city: 'SOFIA', merchantData: { name: 'Shop' }, foreignAmount: '29,00 BGN' }));

    expect(foreign[3]).toBe('SOFIA · 29,00 BGN');
  });

  test('keeps the bank description as the memo for rows with no place (the monthly settlement)', () => {
    const row = HanseaticbankJsonStrategy.gm2Row(transaction({
      transactionDate: '30.10.2026', transactionTime: null, date: '30.10.2026', amount: 779.8,
      description: 'Kartenabrechnung 10/2026 Hanseatic Bank', transactionId: undefined, city: '', merchantName: '',
      merchantData: { name: 'Hanseatic Bank', category: 'Finance & Insurance' }, mcc: null, foreignAmount: undefined,
    }));

    expect(row[1]).toBe('Hanseatic Bank');
    expect(row[3]).toBe('Kartenabrechnung 10/2026 Hanseatic Bank');
    expect(JSON.parse(row[9]).transaction_at).toBeUndefined();
  });

  test('gives id-less rows a stable fingerprint id from their raw fields', () => {
    const settlement = () => transaction({ transactionId: undefined, description: 'Kartenabrechnung 10/2026 Hanseatic Bank', amount: 779.8 });

    const id = HanseaticbankJsonStrategy.gm2Row(settlement())[7];

    expect(id).toMatch(/^hb:fp:[0-9a-f]{16}$/);
    expect(HanseaticbankJsonStrategy.gm2Row(settlement())[7]).toBe(id);
    expect(HanseaticbankJsonStrategy.gm2Row(transaction({ transactionId: undefined, description: 'Kartenabrechnung 11/2026 Hanseatic Bank', amount: 779.8 }))[7]).not.toBe(id);
  });

  test('falls back to the booking date when there is no transaction date, and tolerates a missing merchantData', () => {
    const row = HanseaticbankJsonStrategy.gm2Row(transaction({ transactionDate: undefined, merchantData: undefined, merchantName: '', city: '' }));

    expect(row[0]).toBe('2026-11-02');
    expect(row[1]).toBe('OBI SAGT DANKE Berlin-Weddin'); // payee falls back to the description
    expect(row[3]).toBe('OBI SAGT DANKE Berlin-Weddin');
  });

  test('decodes HTML entities in the payee', () => {
    const row = HanseaticbankJsonStrategy.gm2Row(transaction({ merchantName: 'A&amp;O HOTELS AND HOSTELS' }));

    expect(row[1]).toBe('A&O HOTELS AND HOSTELS');
  });

  test('uses only the city as memo when the merchant has no bank category', () => {
    const row = HanseaticbankJsonStrategy.gm2Row(transaction({ merchantData: { name: 'OBI' } }));

    expect(row[3]).toBe('Berlin-Weddin');
  });
});

describe('HanseaticbankJsonStrategy#convertGm2', () => {
  test('writes the booked rows with a source-only preamble (the JSON has no balance)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm2-'));
    const input = path.join(dir, 'hanseaticbank.json');
    const output = path.join(dir, 'out-GM2.csv');
    fs.writeFileSync(input, JSON.stringify({ transactions: [transaction(), transaction({ booked: false, transactionId: '2' })] }));

    await new HanseaticbankJsonStrategy().convertGm2(input, output);

    const written = fs.readFileSync(output, 'utf8').split('\n');
    expect(written.slice(0, 3)).toEqual([
      '# good-money-import: 2',
      '# source: hanseatic-json',
      'Date,Payee,Category,Memo,Outflow,Inflow,Booked Date,External ID,Status,Details',
    ]);
    expect(written.filter(line => line.includes('hb:'))).toHaveLength(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
