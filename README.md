# CSV Check

[![Tests](https://github.com/CodeByAbdulaziz/csv-check/actions/workflows/tests.yml/badge.svg)](https://github.com/CodeByAbdulaziz/csv-check/actions/workflows/tests.yml)

Check a CSV before you use it in a report. Open a file in your browser or use the Python command line.

**[Try CSV Check](https://codebyabdulaziz.github.io/csv-check/)** · [العربية](https://codebyabdulaziz.github.io/csv-check/?lang=ar) · [Order audit example](docs/order-audit/README.md)

## Try the order audit

The demo starts with seven fictional Saudi orders. One amount is missing and two order IDs repeat. One of those repeats is also an exact copy of a row. The four findings affect three rows.

Open **Issues** to see the row numbers, then select **View corrected**. The original total was SAR 125 too high. The [case study](docs/order-audit/README.md) explains how the sample receipts were used to correct it.

## Check your own file

Open or drop a UTF-8 CSV or TSV. The browser checks your file locally. In **Check settings**, choose the separator, required columns and any columns that should have unique values. Export the findings as JSON. The report can include repeated key values and column names.

The web version accepts files up to 5 MiB, 100,000 data rows, 500 columns, one million cells and 131,072 characters per field. It previews up to 100 rows and lists up to 500 issues. Counts cover the whole file. To run it locally, use `python -m http.server 8000 --directory docs --bind 127.0.0.1` and open [localhost](http://127.0.0.1:8000/).

## What it checks

- Empty and whitespace-only cells
- Repeated rows
- Repeated values in selected columns, such as order IDs
- Missing or repeated column names
- Required columns missing from an export
- Rows with too many or too few columns
- Empty files and CSV parsing errors

## Run in Python

You need Python 3.10 or newer. There are no packages to install.

```bash
git clone https://github.com/CodeByAbdulaziz/csv-check.git
cd csv-check
python csv_check.py examples/saudi_sales.csv
```

The sample has two empty cells and one repeated row:

```text
CSV Check
File: examples/saudi_sales.csv
Rows: 5 | Columns: 3
Missing cells: 2
Repeated rows: 1
Rows with wrong column count: 0
Header issues: 0

Missing by column:
  Column 2 ('city'): 1
  Column 3 ('sales_sar'): 1

Repeated row numbers: 4

Result: Issues found.
```

Try a file without these problems:

```bash
python csv_check.py examples/clean_sales.csv
```

The sample files contain made-up sales data for Saudi cities. Amounts are in Saudi riyals (SAR).

## Other separators

The default separator is a comma. Use `--delimiter` for files that use another character, such as a semicolon:

```bash
python csv_check.py examples/semicolon_sales.csv --delimiter ";"
```

This sample has three rows and no issues. Quoted separators stay inside the cell, so `"Store A; morning shift"` is one value.

You can also combine this option with `--json`. The separator must be one character; newlines and NUL are not allowed. Pass an actual tab character for tab-separated files.

## Required columns

If a report needs a specific set of columns, check each name with `--require`.

```bash
python csv_check.py examples/clean_sales.csv --require city --require sales_sar
```

Both columns are present, so this example passes. Try a missing column with JSON output.

```bash
python csv_check.py examples/clean_sales.csv --require order_id --json
```

The report includes `"missing_required_columns": ["order_id"]` and the command returns exit code 1. The other checks still run. Column order and extra columns are fine. Names are case-sensitive and ignore spaces at the start and end.

## Unique values in a column

Two rows can have different values but still use the same order ID. Use `--unique` to check a column:

```bash
python csv_check.py examples/orders.csv --unique order_id
```

This reports `A100` at row 4, first seen at row 2. It returns exit code 1 because the order ID is repeated. The sample orders are made up.

Repeat the option to check more columns. Each column is checked on its own; this does not check a combined key.

```bash
python csv_check.py examples/orders.csv --unique order_id --unique customer_id --json
```

The report adds a `unique_columns` list with each column's name, position, and repeats. Every repeat includes its value, row number, and first row number. Without `--unique`, the report stays the same as before.

Column names are case-sensitive and ignore outer spaces. A missing or repeated header name returns exit code 2 because the tool cannot choose a column. Empty cells and cells containing only spaces are skipped by this check; they are still counted as missing cells. Other values are compared exactly, including spaces and letter case. The first copy is kept as the reference for every later repeat. You can combine `--unique` with `--delimiter`.

## JSON report

```bash
python csv_check.py examples/saudi_sales.csv --json
```

The report includes missing values per column and row numbers for repeats and wrong column counts. Errors go to stderr, so JSON output stays valid.

## How the checks work

Empty cells include spaces and missing fields in short rows. Extra fields are reported as row width problems. Duplicate rows must have exactly the same cell values. Column names are checked after removing outer spaces; letter case is kept.

Row numbers count CSV records, including the header as row 1. A quoted value with a newline still counts as one record. Blank records are checked too. Repeated row counts include repeats after the first copy.

## Exit codes

| Code | Meaning |
| --- | --- |
| 0 | No issues found in these basic checks |
| 1 | Data or header issues found |
| 2 | File, encoding, parsing, or option error |

## Tests

```bash
python -m unittest discover -s tests -v
```

For the browser checks, use Node.js 24 and run `node --test tests/inspect.test.mjs`. Both suites run on GitHub for pushes and pull requests.

## Limits

This tool reads UTF-8 files, including files with a UTF-8 BOM, using a comma or the separator set with `--delimiter`. It reports problems and leaves the file unchanged. It does not check data types, dates, business rules, or whether numbers are correct. Duplicate detection keeps row values in memory, so it is best for small and medium files.
