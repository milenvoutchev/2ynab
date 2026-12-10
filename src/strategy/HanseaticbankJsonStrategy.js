const { getFileContentsJson, writeOut } = require('../lib/file.js');
const gm2 = require('../lib/gm2.js');
const BaseStrategy = require('./BaseStrategy');

class HanseaticbankJsonStrategy extends BaseStrategy {

  constructor() {
    super();
    console.log('HanseaticbankJsonStrategy');
  }

  /**
   *
   * @param data
   * @returns {*[]}
   */
  static lineTransform(transaction) {
    if (!transaction.booked)
    {
      return;
    }
    const date = transaction.transactionDate || transaction.date;
    const payee = HanseaticbankJsonStrategy.getPayee(transaction);
    const category = transaction.merchantData.category || "";
    const memo = HanseaticbankJsonStrategy.getMemo(transaction);
    // Date,Payee,Category,Memo,Outflow,Inflow
    const result = [
      date,
      payee,
      category,
      memo,
      Math.abs(Math.min(transaction.amount, 0)),
      Math.abs(Math.max(transaction.amount, 0))
    ];

    return result;
  }

  /**
   *
   * @param inFile
   * @param outFile
   * @returns {Promise<void>}
   */
  async convert(inFile, outFile) {
    console.log(`In: ${inFile}`);

    const data = getFileContentsJson(inFile);
    const transactions = data.transactions;

    console.log(`Transform: ${transactions.length}`);

    const result = await super.transformAsync(transactions, HanseaticbankJsonStrategy.lineTransform);

    writeOut(outFile, result);
    console.log(`Written: ${outFile}`);
  }

  /**
   *
   * @param inFile
   * @returns {boolean}
   */
  static isMatch(inFile) {
    return !!inFile.match(/hanseaticbank\.json$/g);
  }

  /**
   * One booked JSON transaction as a Good Money format v2 row.
   * Pending (`booked: false`) transactions are not exported yet (the importer does not take them in phase 1a).
   *
   * @param {object} transaction
   * @returns {Array|null} row in gm2.GM2_COLUMNS order
   */
  static gm2Row(transaction) {
    if (!transaction.booked) {
      return null;
    }

    const merchantData = transaction.merchantData || {};
    const bookedDate = gm2.toIsoDate(transaction.date);
    const date = gm2.toIsoDate(transaction.transactionDate) || bookedDate;
    const description = gm2.cleanText(transaction.description);
    const city = gm2.cleanText(transaction.city);
    const bankCategory = gm2.cleanText(merchantData.category);
    const foreign = gm2.cleanText(transaction.foreignAmount);

    // Memo: where and what kind of place; `description` mostly repeats the payee, so it only stays as the
    // memo for rows that have no place (e.g. the monthly "Kartenabrechnung …" settlement), and always
    // travels in Details. A foreign-currency amount is worth showing; a same-currency one is noise.
    let memo = city ? [city, bankCategory].filter(Boolean).join(' · ') : description;
    if (foreign && !/\bEUR$/.test(foreign)) {
      memo = [memo, foreign].filter(Boolean).join(' · ');
    }

    // Identity: the bank's transaction id; the settlement rows have none, so those get a raw-field fingerprint.
    const externalId = transaction.transactionId
      ? `hb:${transaction.transactionId}`
      : `hb:fp:${gm2.fingerprint([transaction.date, transaction.amount, transaction.description])}`;

    const time = gm2.cleanText(transaction.transactionTime);
    const details = gm2.detailsJson({
      merchant: gm2.cleanText(merchantData.name),
      city,
      mcc: transaction.mcc,
      bank_category: bankCategory,
      transaction_at: date && time ? `${date}T${time}` : '',
      description_raw: description,
      source: 'hanseatic-json',
    });

    return [
      date,
      gm2.cleanText(HanseaticbankJsonStrategy.getPayee(transaction)),
      '',
      memo,
      transaction.amount < 0 ? Math.abs(transaction.amount) : '',
      transaction.amount > 0 ? transaction.amount : '',
      bookedDate,
      externalId,
      'booked',
      details,
    ];
  }

  /**
   * @param {string} inFile
   * @param {string} outFile
   * @returns {Promise<void>}
   */
  async convertGm2(inFile, outFile) {
    console.log(`In: ${inFile}`);

    const transactions = getFileContentsJson(inFile).transactions;
    const rows = transactions.map(HanseaticbankJsonStrategy.gm2Row).filter(Boolean);
    console.log(`Transform: ${rows.length} (${transactions.length - rows.length} pending omitted)`);

    // The JSON carries no balance, so the preamble has none (the import's balance check is then "unavailable").
    writeOut(outFile, await gm2.toGm2Csv(rows, { source: 'hanseatic-json' }));
    console.log(`Written: ${outFile}`);
  }

  static getPayee({ merchantName, merchantData, description }) {
    if (merchantName)
    {
      return merchantName;
    }

    if (merchantData && merchantData.name)
    {
        return merchantData.name;
    }

    // @comment merchantData.name already is Hanseatic Bank for Kartenabrechnung
    // if (description.match(/Kartenabrechnung \d{2}\/\d{4} Hanseatic Bank/)) {
    //   return "Hanseatic Bank";
    // }

    return description;
  }

  static getMemo({ description }) {
    return description;

    // @comment description already contains foreignCurrency when foreign
    // const matchForeignCurrency = description.match(/(.*) (\d+,\d{2} \w{3})/)
    // if (matchForeignCurrency) {
    //   return matchForeignCurrency[2];
    // }
    //
    // return "";
  }
}

module.exports = HanseaticbankJsonStrategy;
