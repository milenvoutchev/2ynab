# 2ynab
Bank CSV to YNAB converter.

Command-line tool to convert account transaction reports (.csv) to YNAB4 import-ready format (.csv). The currently supported reports are:
- Deutsche KreditBank (DKB) - Girokonto (e.g. VPay), credit card (e.g. Visa)
- DeutscheBank (db) - Girokonto (e.g. Maestro card), credit card (e.g. MasterCard)
- Hanseaticbank - credit card (see below for how to get the transactions)

Based on Node.js®.

## Requirements
- A running Node.js environment (http://lmgtfy.com/?q=install+node)

## Installation
- Clone the script's repository in a local folder (http://lmgtfy.com/?q=clone+a+github+repository)

## Usage

To run the conversion tool:

```
$ node 2ynab.js FILE [TYPE]
```

Parameters:
- _[--in=]FILE_ (required) The transactions export as downloaded from the bank.
- _[--type=]TYPE_ (optional) The type of export/conversion to run. Must be any of:
  - DbDebitCard
  - DbCreditCard
  - DkbCreditCard
  - DkbGirokonto
  - HanseaticBank

For instance, to convert credit card transactions from DKB:

```
node 2ynab.js 1234________5678.csv

// or, if TYPE could not be automatically detected from the file name
node 2ynab.js 1234________5678.csv DkbCreditCard
```

### Type auto-detect
The script could try to detect the type of conversion, based on the filename. When run without the `--type` parameter, the file name will be matched against hard-coded patterns.

```
$ node 2ynab.js 1234________5678.csv
Matched by filename: DkbCreditCardStrategy
[...]
Written: 1234________5678-YNAB.csv
```

### HanseaticBank
HanseaticBank does not provide any option to download the transaction list. Luckily, using the browser's Developer Tools (e.g. in Chrome, but similar in FF, Edge) we can save the resuls of the AJAX request, listing all the transactions. 

![image](https://user-images.githubusercontent.com/8949578/197753328-3adce229-1013-41a6-a06f-209ee59a37b3.png)

Find the request (it has the number of your account in the request URL) and save the results as .json. Then parse with 2ynab, like so:

```
$ node 2ynab.js hanseaticbank-or-so.json HanseaticBank
```

#### HanseaticBank PDF (Kontoauszug)

HanseaticBank does send monthly PDF account statements (Kontoauszug) over email. These are named like `Kontoauszug-GenialCard-YYYY-MM_<account>.pdf` and are automatically detected:

```
$ node 2ynab.js Kontoauszug-GenialCard-2026-04_1234567890.pdf
```

Or explicitly:

```
$ node 2ynab.js Kontoauszug-GenialCard-2026-04_1234567890.pdf HanseticbankPdf
```

### Good Money format (`--format=gm2`)

Besides the YNAB4 CSV (the default), DKB Girokonto (2026 export) and Hanseatic (JSON) can be converted to
**Good Money import format v2**, which carries what the YNAB columns cannot:

```
node 2ynab.js --in 08-12-2026_Umsatzliste_Girokonto_DE88….csv --type=DkbGirokonto2026 --format=gm2
node 2ynab.js --in Hanseatic-transactions-20261208.json --type=HanseaticbankJson --format=gm2
```

Output is `<name>-GM2.csv`: an optional `# key: value` preamble (`balance`, `balance_as_of`, `account_iban`, …)
followed by `Date, Payee, Category, Memo, Outflow, Inflow, Booked Date, External ID, Status, Details`.

- **`Date`** is the real-life date (DKB: parsed from "Debitkartenumsatz vom …" / "Wertp.Abrechn. …", else the
  booking date; Hanseatic: `transactionDate`). **`Booked Date`** is the bank's booking date; DKB's value date is in `Details`.
- **`External ID`** is derived from the bank's *raw* fields only (DKB: a fingerprint of the raw row plus an occurrence
  counter; Hanseatic: `transactionId`, or a fingerprint for the id-less settlement rows), so changing how dates or memos
  are rendered never changes it.
- **Pending** rows are left out (DKB: `Vorgemerkt`; Hanseatic: `booked: false`). DKB's header balance includes them,
  which the preamble says (`balance_includes_pending`, `omitted_pending_total`). The Hanseatic JSON has no balance.
- The Hanseatic memo is `"<city> · <bank category>"` (plus a foreign amount), because the bank's `description` mostly
  repeats the payee; the description is kept in `Details`.

Spec and importer: the Good Money repo, `_docs/features/import-format-v2.md`. Other strategies still produce YNAB CSV only.

## Alternatives
If you've made it here, chances are you might be interested in conversion tools for your bank or YNAB. So why don't you also check out this useful tool: https://github.com/bank2ynab/bank2ynab
