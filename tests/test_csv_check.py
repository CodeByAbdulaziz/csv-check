import contextlib
import io
import json
from pathlib import Path
import tempfile
import unittest

from csv_check import check_csv, main


class CsvCheckTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.path = Path(self.folder.name) / "data.csv"

    def write_csv(self, text):
        self.path.write_text(text, encoding="utf-8")

    def run_cli(self, *args):
        output, errors = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(output), contextlib.redirect_stderr(errors):
            code = main([str(self.path), *args])
        return code, output.getvalue(), errors.getvalue()

    def test_bom_quoted_commas_and_newlines(self):
        self.write_csv('\ufeffcity,note\nRiyadh,"one, two"\nJeddah,"two\nlines"\n')
        report = check_csv(self.path)
        self.assertEqual(report["rows"], 2)
        self.assertFalse(report["has_issues"])
        self.assertEqual(self.run_cli()[0], 0)

    def test_missing_cells_duplicate_headers_and_rows(self):
        self.write_csv(" city,city, \nRiyadh, ,\nRiyadh, ,\n")
        report = check_csv(self.path)
        self.assertEqual(report["missing_cells"], 4)
        self.assertEqual(report["duplicate_rows"], [3])
        self.assertEqual(report["header_issues"], ["Column 3 has no name.", "Header 'city' is repeated."])
        self.assertEqual([column["missing"] for column in report["missing_by_column"]], [0, 2, 2])
        self.assertEqual(self.run_cli()[0], 1)

    def test_short_and_long_rows(self):
        self.write_csv("city,sales_sar\nRiyadh\nJeddah,900,extra\n")
        report = check_csv(self.path)
        self.assertEqual(report["row_width_issues"], [
            {"row": 2, "expected": 2, "actual": 1},
            {"row": 3, "expected": 2, "actual": 3},
        ])
        self.assertEqual(report["missing_cells"], 1)

    def test_json_output_is_valid_and_has_no_text(self):
        self.write_csv("city,sales_sar\nRiyadh,1200\n")
        code, output, errors = self.run_cli("--json")
        self.assertEqual(code, 0)
        self.assertEqual(errors, "")
        self.assertEqual(json.loads(output)["rows"], 1)

    def test_empty_file_and_empty_header(self):
        self.write_csv("")
        code, output, errors = self.run_cli()
        self.assertEqual((code, output), (2, ""))
        self.assertIn("The file is empty.", errors)
        self.write_csv("\n")
        self.assertEqual(check_csv(self.path)["header_issues"], ["The header row is empty."])
        self.assertEqual(self.run_cli()[0], 1)

    def test_missing_file_and_bad_quotes(self):
        code, output, errors = self.run_cli("--json")
        self.assertEqual((code, output), (2, ""))
        self.assertTrue(errors.startswith("Error:"))
        self.write_csv('city,note\nRiyadh,"not closed\n')
        code, output, errors = self.run_cli()
        self.assertEqual((code, output), (2, ""))
        self.assertIn("unexpected end of data", errors)

    def test_row_numbers_count_records_including_header(self):
        self.write_csv('city,note\nRiyadh,"two\nlines"\nRiyadh,"two\nlines"\n')
        self.assertEqual(check_csv(self.path)["duplicate_rows"], [3])

    def test_duplicates_use_exact_cell_values(self):
        self.write_csv("city\nRiyadh\n Riyadh\nRiyadh\n")
        self.assertEqual(check_csv(self.path)["duplicate_rows"], [4])

    def test_semicolon_separator_keeps_quoted_separators_and_commas(self):
        self.write_csv('city;note;sales_sar\nRiyadh;"one; two, three";1200\nJeddah;;900\nJeddah;;900\n')
        report = check_csv(self.path, delimiter=";")
        self.assertEqual(report["columns"], 3)
        self.assertEqual(report["missing_cells"], 2)
        self.assertEqual(report["duplicate_rows"], [4])
        self.assertEqual(report["row_width_issues"], [])
        code, output, errors = self.run_cli("--delimiter", ";", "--json")
        self.assertEqual(code, 1)
        self.assertEqual(json.loads(output), report)
        self.assertEqual(errors, "")

    def test_tab_separator_and_short_rows(self):
        self.write_csv("city\tsales_sar\nRiyadh\nJeddah\t900\n")
        report = check_csv(self.path, delimiter="\t")
        self.assertEqual(report["columns"], 2)
        self.assertEqual(report["missing_cells"], 1)
        self.assertEqual(report["row_width_issues"], [{"row": 2, "expected": 2, "actual": 1}])

    def test_invalid_delimiters_show_a_cli_error(self):
        self.write_csv("city,sales_sar\nRiyadh,1200\n")
        for delimiter in ("", "::", "\n", "\r", "\0"):
            with self.subTest(delimiter=repr(delimiter)):
                errors = io.StringIO()
                with contextlib.redirect_stderr(errors), self.assertRaises(SystemExit) as raised:
                    main([str(self.path), "--delimiter", delimiter])
                self.assertEqual(raised.exception.code, 2)
                self.assertIn("Use one character", errors.getvalue())
                self.assertNotIn("Traceback", errors.getvalue())

    def test_missing_required_columns_are_reported_once_in_requested_order(self):
        self.write_csv("city,total_sar\nRiyadh,12\n")
        self.assertNotIn("missing_required_columns", check_csv(self.path))
        args = ("--require", "city", "--require", "order_id", "--require", "City",
                "--require", " order_id ")
        code, output, errors = self.run_cli(*args)
        self.assertEqual((code, errors), (1, ""))
        self.assertIn("Header issues: 2", output)
        self.assertEqual(output.count("Required column 'order_id' is missing."), 1)
        code, output, errors = self.run_cli(*args, "--json")
        report = json.loads(output)
        self.assertEqual((code, errors), (1, ""))
        self.assertEqual(report["missing_required_columns"], ["order_id", "City"])
        self.assertTrue(report["has_issues"])

    def test_required_columns_allow_extra_fields_and_any_order(self):
        self.write_csv("\ufeff order_id ;note;city\nA1;first;Riyadh\n")
        code, output, errors = self.run_cli(
            "--delimiter", ";", "--require", " city ", "--require", "order_id",
            "--unique", "order_id", "--json"
        )
        self.assertEqual((code, errors), (0, ""))
        report = json.loads(output)
        self.assertEqual(report["missing_required_columns"], [])
        self.assertEqual(report["unique_columns"][0]["name"], "order_id")

    def test_missing_required_columns_do_not_stop_row_checks(self):
        self.write_csv("city,amount\nRiyadh,\nRiyadh,\n")
        report = check_csv(self.path, required_columns=["order_id"])
        self.assertEqual(report["missing_required_columns"], ["order_id"])
        self.assertEqual(report["missing_cells"], 2)
        self.assertEqual(report["duplicate_rows"], [3])

    def test_blank_required_name_is_an_option_error(self):
        self.write_csv("city\nRiyadh\n")
        code, output, errors = self.run_cli("--require", "  ", "--json")
        self.assertEqual((code, output), (2, ""))
        self.assertIn("non-empty column name", errors)

    def test_unique_column_finds_repeats_in_different_rows(self):
        self.write_csv("order_id,amount\nA100,120\nA101,85\nA100,150\nA100,99\n")
        self.assertFalse(check_csv(self.path)["has_issues"])
        self.assertNotIn("unique_columns", check_csv(self.path))
        report = check_csv(self.path, unique_columns=["order_id"])
        self.assertEqual(report["duplicate_rows"], [])
        self.assertEqual(report["unique_columns"], [{
            "column": 1, "name": "order_id", "duplicates": [
                {"value": "A100", "first_row": 2, "row": 4},
                {"value": "A100", "first_row": 2, "row": 5},
            ],
        }])
        code, output, errors = self.run_cli("--unique", "order_id")
        self.assertEqual(code, 1)
        self.assertEqual(errors, "")
        self.assertIn("Repeated column values: 2", output)
        self.assertIn("Row 4: 'A100' (first seen at row 2)", output)

    def test_multiple_unique_columns_are_checked_independently(self):
        self.write_csv(" order_id ,customer_id\nA1,C1\nA2,C1\nA1,C2\n")
        code, output, errors = self.run_cli(
            "--unique", " order_id ", "--unique", "customer_id", "--unique", "order_id", "--json"
        )
        self.assertEqual(code, 1)
        self.assertEqual(errors, "")
        checks = json.loads(output)["unique_columns"]
        self.assertEqual(len(checks), 2)
        self.assertEqual(checks[0]["duplicates"], [{"value": "A1", "first_row": 2, "row": 4}])
        self.assertEqual(checks[1]["duplicates"], [{"value": "C1", "first_row": 2, "row": 3}])

    def test_unique_skips_blank_values_and_absent_fields(self):
        self.write_csv("note,id\nfirst,\nsecond,  \nthird\nfourth,A1\nfifth,A1\n")
        report = check_csv(self.path, unique_columns=["id"])
        self.assertEqual(report["missing_cells"], 3)
        self.assertEqual(report["unique_columns"][0]["duplicates"], [
            {"value": "A1", "first_row": 5, "row": 6},
        ])

    def test_unique_values_keep_spaces_and_case(self):
        self.write_csv("id\nA1\na1\n A1\nA1 \nA1\n")
        report = check_csv(self.path, unique_columns=["id"])
        self.assertEqual(report["unique_columns"][0]["duplicates"], [
            {"value": "A1", "first_row": 2, "row": 6},
        ])

    def test_unique_clean_column_returns_zero(self):
        self.write_csv("id,city\nA1,Riyadh\nA2,Jeddah\n")
        code, output, errors = self.run_cli("--unique", "id", "--json")
        self.assertEqual(code, 0)
        self.assertEqual(errors, "")
        self.assertFalse(json.loads(output)["has_issues"])
        self.assertEqual(json.loads(output)["unique_columns"], [
            {"column": 1, "name": "id", "duplicates": []},
        ])

    def test_invalid_unique_columns_report_errors_without_json(self):
        cases = [
            ("id,city\nA1,Riyadh\n", "unknown", "was not found"),
            ("id,city\nA1,Riyadh\n", "ID", "was not found"),
            ("id,city\nA1,Riyadh\n", "  ", "non-empty column name"),
            ("id, id \nA1,A2\n", "id", "ambiguous"),
        ]
        for content, name, message in cases:
            with self.subTest(name=name, message=message):
                self.write_csv(content)
                code, output, errors = self.run_cli("--unique", name, "--json")
                self.assertEqual((code, output), (2, ""))
                self.assertIn(message, errors)
                self.assertNotIn("Traceback", errors)

    def test_unique_with_custom_separator_and_multiline_records(self):
        self.write_csv('id;note\n"A;1";"two\nlines"\n"A;1";different\n')
        code, output, errors = self.run_cli("--delimiter", ";", "--unique", "id", "--json")
        self.assertEqual(code, 1)
        self.assertEqual(errors, "")
        self.assertEqual(json.loads(output)["unique_columns"][0]["duplicates"], [
            {"value": "A;1", "first_row": 2, "row": 3},
        ])


if __name__ == "__main__":
    unittest.main()
