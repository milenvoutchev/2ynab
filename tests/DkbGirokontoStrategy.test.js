const DkbGirokontoStrategy = require('../src/strategy/DkbGirokontoStrategy');

describe('DkbGirokontoStrategy (legacy 10-digit export) lineTransform', () => {
  const row = (overrides = {}) => ({ Date: '30.04.26', Payee: 'Jane Doe', Memo: 'verwendungszweck', Inflow: '-123,12', ...overrides });

  test('puts a negative amount in the outflow column', () => {
    expect(DkbGirokontoStrategy.lineTransform(row())).toEqual(['30.04.26', 'Jane Doe', '', 'verwendungszweck', 123.12, 0]);
  });

  test('puts a positive amount in the inflow column and reads German thousands separators', () => {
    expect(DkbGirokontoStrategy.lineTransform(row({ Inflow: '1.234,12' }))).toEqual(['30.04.26', 'Jane Doe', '', 'verwendungszweck', 0, 1234.12]);
  });

  test('gives zero in both columns for a zero amount', () => {
    expect(DkbGirokontoStrategy.lineTransform(row({ Inflow: '0,00' })).slice(4)).toEqual([0, 0]);
  });
});
