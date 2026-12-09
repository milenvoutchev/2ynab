const argv = require('yargs').argv;
const fs = require('fs');
const ConverterFactory = require('./src/ConverterFactory');
const { getOutFromInfile } = require('./src/lib/helper');

// Check input
const inFile = argv['in'] || argv['_'][0];

let errorMessages = [];
if (!fs.existsSync(inFile)) {
  errorMessages.push('Input file is required: [--in=]FILE');
}

let strategy = argv['type'] || argv['_'][1];
if (!strategy) {
  ConverterFactory.getStrategies().some(strategyToCheck => {
    if (ConverterFactory.getStrategy(strategyToCheck).isMatch(inFile)) {
      strategy = strategyToCheck;

      return true;
    }
  });
}
if (!strategy) {
  errorMessages.push('Could not match convert strategy by file name. Please specify it manually: [--type=]' + ConverterFactory.getStrategies().join('|'));
}

if (errorMessages.length) {
  console.error(errorMessages.join("\r\n"));
  return 0;
}

// --format=ynab (default) | gm2 — Good Money import format v2 (stable ids, real-life + booking dates, balance, details)
const format = argv['format'] || 'ynab';
if (!['ynab', 'gm2'].includes(format)) {
  console.error('Unknown --format. Use ynab or gm2.');
  return 0;
}

const outFile = argv['out'] || argv['_'][2] || getOutFromInfile(inFile, format);

const converter = new ConverterFactory(strategy);
if (format === 'gm2') {
  if (typeof converter.convertGm2 !== 'function') {
    console.error(`--format=gm2 is not supported for ${strategy} yet (DkbGirokonto2026, HanseaticbankJson).`);
    return 0;
  }
  converter.convertGm2(inFile, outFile);
} else {
  converter.convert(inFile, outFile);
}
