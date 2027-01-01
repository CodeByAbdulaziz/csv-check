"""Check common CSV problems using only the Python standard library."""

import argparse
from collections import Counter
import csv
import json
from pathlib import Path
import sys


def check_csv(
    path: Path,
    delimiter: str = ",",
    unique_columns: list[str] | None = None,
    required_columns: list[str] | None = None,
) -> dict:
    with path.open(encoding="utf-8-sig", newline="") as file:
        reader = csv.reader(file, delimiter=delimiter, strict=True)
        headers = next(reader, None)
        if headers is None:
            raise ValueError("The file is empty.")

        names = [name.strip() for name in headers]
        header_issues = []
        if not names:
            header_issues.append("The header row is empty.")
        for index, name in enumerate(names, start=1):
            if not name:
                header_issues.append(f"Column {index} has no name.")
        header_counts = Counter(names)
        for name, count in header_counts.items():
            if name and count > 1:
                header_issues.append(f"Header {name!r} is repeated.")

        missing_required = []
        for name in dict.fromkeys(name.strip() for name in required_columns or []):
            if not name:
                raise ValueError("Use a non-empty column name with --require.")
            if name not in header_counts:
                header_issues.append(f"Required column {name!r} is missing.")
                missing_required.append(name)

        unique_checks = []
        unique_seen = []
        for name in dict.fromkeys(name.strip() for name in unique_columns or []):
            if not name:
                raise ValueError("Use a non-empty column name with --unique.")
            matches = [index for index, header in enumerate(names) if header == name]
            if not matches:
                raise ValueError(f"Unique column {name!r} was not found in the header.")
            if len(matches) > 1:
                raise ValueError(f"Unique column {name!r} is ambiguous because its header is repeated.")
            unique_checks.append({"column": matches[0] + 1, "name": name, "duplicates": []})
            unique_seen.append({})

        missing = [0] * len(headers)
        seen = set()
        duplicate_rows = []
        row_width_issues = []
        row_count = 0

        for row_number, row in enumerate(reader, start=2):
            row_count += 1
            if len(row) != len(headers):
                row_width_issues.append({
                    "row": row_number,
                    "expected": len(headers),
                    "actual": len(row),
                })
            for index in range(len(headers)):
                if index >= len(row) or not row[index].strip():
                    missing[index] += 1

            for check, values_seen in zip(unique_checks, unique_seen):
                index = check["column"] - 1
                if index >= len(row) or not row[index].strip():
                    continue
                value = row[index]
                if value in values_seen:
                    check["duplicates"].append({
                        "value": value,
                        "first_row": values_seen[value],
                        "row": row_number,
                    })
                else:
                    values_seen[value] = row_number

            values = tuple(row)
            if values in seen:
                duplicate_rows.append(row_number)
            else:
                seen.add(values)

    report = {
        "file": str(path),
        "rows": row_count,
        "columns": len(headers),
        "header_issues": header_issues,
        "missing_cells": sum(missing),
        "missing_by_column": [
            {"column": index + 1, "name": names[index], "missing": count}
            for index, count in enumerate(missing)
        ],
        "duplicate_rows": duplicate_rows,
        "row_width_issues": row_width_issues,
        "has_issues": bool(header_issues or sum(missing) or duplicate_rows or row_width_issues
                           or any(check["duplicates"] for check in unique_checks)),
    }
    if required_columns:
        report["missing_required_columns"] = missing_required
    if unique_checks:
        report["unique_columns"] = unique_checks
    return report


def print_report(report: dict) -> None:
    print("CSV Check")
    print(f"File: {report['file']}")
    print(f"Rows: {report['rows']} | Columns: {report['columns']}")
    print(f"Missing cells: {report['missing_cells']}")
    print(f"Repeated rows: {len(report['duplicate_rows'])}")
    print(f"Rows with wrong column count: {len(report['row_width_issues'])}")
    print(f"Header issues: {len(report['header_issues'])}")
    if "unique_columns" in report:
        print(f"Unique columns checked: {len(report['unique_columns'])}")
        print(f"Repeated column values: {sum(len(check['duplicates']) for check in report['unique_columns'])}")

    if report["header_issues"]:
        print("\nHeader problems:")
        for issue in report["header_issues"]:
            print(f"  {issue}")
    if report["missing_cells"]:
        print("\nMissing by column:")
        for column in report["missing_by_column"]:
            if column["missing"]:
                print(f"  Column {column['column']} ({column['name']!r}): {column['missing']}")
    if report["duplicate_rows"]:
        numbers = ", ".join(str(row) for row in report["duplicate_rows"])
        print(f"\nRepeated row numbers: {numbers}")
    if report["row_width_issues"]:
        print("\nRow width problems:")
        for issue in report["row_width_issues"]:
            print(f"  Row {issue['row']}: expected {issue['expected']}, found {issue['actual']}")
    for check in report.get("unique_columns", []):
        if check["duplicates"]:
            print(f"\nRepeated values in column {check['column']} ({check['name']!r}):")
            for duplicate in check["duplicates"]:
                print(f"  Row {duplicate['row']}: {duplicate['value']!r} (first seen at row {duplicate['first_row']})")

    result = "Issues found." if report["has_issues"] else "No issues found in these basic checks."
    print(f"\nResult: {result}")


def parse_delimiter(value: str) -> str:
    if len(value) != 1 or value in "\r\n\0":
        raise argparse.ArgumentTypeError("Use one character, such as ',' or ';', not a newline or NUL.")
    return value


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Check a CSV file for common data problems.")
    parser.add_argument("file", type=Path, help="Path to a UTF-8 CSV file")
    parser.add_argument("--delimiter", type=parse_delimiter, default=",", help="Field separator (default: comma)")
    parser.add_argument("--json", action="store_true", help="Print the report as JSON")
    parser.add_argument("--require", action="append", default=[], metavar="COLUMN",
                        help="Check that the header includes this column. Repeat for more columns.")
    parser.add_argument("--unique", action="append", default=[], metavar="COLUMN",
                        help="Check that non-empty values in this column are unique; repeat for more columns")
    args = parser.parse_args(argv)

    try:
        report = check_csv(args.file, delimiter=args.delimiter, unique_columns=args.unique,
                           required_columns=args.require)
    except (OSError, UnicodeError, csv.Error, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 2

    if args.json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
    else:
        print_report(report)
    return 1 if report["has_issues"] else 0


if __name__ == "__main__":
    sys.exit(main())
