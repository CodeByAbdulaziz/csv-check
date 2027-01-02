import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspectCsv } from "../docs/inspect.js";

function example(name, options) {
  const path = new URL(`../examples/${name}.csv`, import.meta.url);
  return inspectCsv(readFileSync(path, "utf8"), options);
}

test("the audit counts a repeated row once when reporting affected orders", () => {
  function audit(file) {
    const path = new URL(`../docs/order-audit/${file}.csv`, import.meta.url);
    return inspectCsv(readFileSync(path, "utf8"), { required: ["total_sar"], unique: ["order_id"] });
  }
  const original = audit("orders");
  const corrected = audit("corrected");
  assert.deepEqual(original.flaggedPreviewRows, [5, 7, 8]);
  assert.equal(original.flaggedRows, 3);
  assert.equal(original.issueCount, 4);
  assert.equal(corrected.issueCount, 0);
  const sum = data => data.preview.reduce((total, row) => total + Number(row[2]), 0);
  assert.equal(sum(original), 665);
  assert.equal(sum(corrected), 540);
});

test("sales fixtures match the Python checks", () => {
  const sample = example("saudi_sales");
  assert.equal(sample.rows, 5);
  assert.equal(sample.columns, 3);
  assert.equal(sample.missingCells, 2);
  assert.equal(sample.duplicateRows, 1);
  assert.deepEqual(sample.issues, [
    { type: "duplicate", row: 4, firstRow: 3 },
    { type: "missing", row: 5, column: 3, value: "sales_sar" },
    { type: "missing", row: 6, column: 2, value: "city" },
  ]);
  assert.equal(example("clean_sales").issueCount, 0);
  const semicolon = example("semicolon_sales");
  assert.equal(semicolon.issueCount, 0);
  assert.equal(semicolon.delimiter, ";");
  assert.equal(semicolon.preview[0][1], "Store A; morning shift");
});

test("order IDs can repeat even when the entire row is unique", () => {
  const report = example("orders", { unique: ["order_id", " order_id ", "customer_id"] });
  assert.equal(report.duplicateValues, 2);
  assert.equal(report.duplicateRows, 0);
  assert.deepEqual(report.flaggedPreviewRows, [4, 5]);
  assert.deepEqual(report.issues[0], {
    type: "unique", row: 4, column: 1, value: "order_id", duplicateValue: "A100", firstRow: 2,
  });
});

test("Arabic, BOM, quoted separators and embedded newlines preserve record numbers", () => {
  const text = '\ufeff"المدينة, الحي"\tملاحظة\r\nالرياض\t"نص ""أول""\r\nثان"\r\nالرياض\t"نص ""أول""\r\nثان"';
  const report = inspectCsv(text);
  assert.equal(report.delimiter, "\t");
  assert.deepEqual(report.headers, ["المدينة, الحي", "ملاحظة"]);
  assert.equal(report.preview[0][1], 'نص "أول"\r\nثان');
  assert.deepEqual(report.issues, [{ type: "duplicate", row: 3, firstRow: 2 }]);
});

test("header checks count each repeated name once and skip ambiguous checks", () => {
  const report = inspectCsv(" id , , id,id\n1,2,3,4", {
    required: ["id", "city", " city "], unique: ["id", "order"],
  });
  assert.equal(report.headerIssues, 5);
  assert.equal(report.flaggedRows, 0);
  assert.deepEqual(report.issues.map(issue => issue.type), [
    "blankHeader", "duplicateHeader", "required", "ambiguousUnique", "unknownUnique",
  ]);
});

test("short records and blank cells count once per missing field, even on blank lines", () => {
  const report = inspectCsv("id;name\rA1; \rA1\r\r;X;Y\r", { unique: ["id"] });
  assert.equal(report.rows, 4);
  assert.equal(report.missingCells, 5);
  assert.equal(report.wrongWidth, 3);
  assert.equal(report.duplicateValues, 1);
  assert.equal(report.flaggedRows, 4);
  assert.deepEqual(report.issues.find(issue => issue.type === "width"), {
    type: "width", row: 3, expected: 2, actual: 1,
  });
  assert.equal(inspectCsv("a,b\n1,").missingCells, 1);
  assert.equal(inspectCsv("\n").headerIssues, 1);
});

test("issue limits never alter counts or hide flagged records in the preview", () => {
  const report = inspectCsv("a,b,c,d,e,f\n" + ",,,,,\n".repeat(110));
  assert.equal(report.rows, 110);
  assert.equal(report.preview.length, 100);
  assert.equal(report.issues.length, 500);
  assert.equal(report.truncated, true);
  assert.equal(report.issueCount, 6 * 110 + 109);
  assert.equal(report.flaggedRows, 110);
  assert.deepEqual(report.flaggedPreviewRows, Array.from({ length: 100 }, (_, i) => i + 2));
});

test("invalid input fails with a specific error code and record where available", () => {
  assert.throws(() => inspectCsv("\ufeff"), { code: "empty" });
  for (const bad of ['"open', '"closed"unexpected', 'bad"quote']) {
    assert.throws(() => inspectCsv("id,note\n1," + bad), { code: "parse", row: 2 });
  }
  assert.throws(() => inspectCsv("a\0b"), { code: "parse" });
  assert.throws(() => inspectCsv("a,".repeat(500)), { code: "limit", row: 1 });
  assert.throws(() => inspectCsv("a\n" + "x".repeat(131073)), { code: "limit", row: 2 });
});
