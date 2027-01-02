const separators = [",", ";", "\t"];
const maxIssues = 500;
const maxColumns = 500;
const maxRows = 100_000;
const maxCells = 1_000_000;
const maxFieldLength = 131_072;

function csvError(code, row) {
  return Object.assign(new Error(code), { code, row });
}

function detectDelimiter(text) {
  // Only use the header. Commas in prices or notes can skew a whole-file count.
  const counts = new Map(separators.map(separator => [separator, 0]));
  let quoted = false;
  for (const char of text) {
    if (char === '"') quoted = !quoted;
    if (quoted) continue;
    if (char === "\r" || char === "\n") break;
    if (counts.has(char)) counts.set(char, counts.get(char) + 1);
  }
  return separators.reduce((best, char) => counts.get(char) > counts.get(best) ? char : best);
}

function* records(text, delimiter) {
  let cursor = 0;
  let row = 1;
  while (cursor < text.length) {
    if (row > maxRows + 1) throw csvError("limit", row);
    const fields = [];
    // A blank record has no fields. A trailing delimiter adds an empty field.
    if (text[cursor] !== "\r" && text[cursor] !== "\n") {
      while (true) {
        if (fields.length === maxColumns) throw csvError("limit", row);
        let value;
        if (text[cursor] === '"') {
          const start = ++cursor;
          while (true) {
            cursor = text.indexOf('"', cursor);
            if (cursor < 0) throw csvError("parse", row);
            // Even an all-quote value needs at most two source characters per field character.
            if (cursor - start > 2 * maxFieldLength) throw csvError("limit", row);
            if (text[cursor + 1] !== '"') break;
            cursor += 2;
          }
          value = text.slice(start, cursor).replaceAll('""', '"');
          cursor++;
        } else {
          const start = cursor;
          while (cursor < text.length && text[cursor] !== delimiter &&
                 text[cursor] !== "\r" && text[cursor] !== "\n") {
            if (text[cursor] === '"') throw csvError("parse", row);
            cursor++;
          }
          value = text.slice(start, cursor);
        }
        if (value.length > maxFieldLength) throw csvError("limit", row);
        fields.push(value);
        if (text[cursor] !== delimiter) break;
        cursor++;
      }
    }
    if (text[cursor] === "\r") {
      cursor++;
      if (text[cursor] === "\n") cursor++;
    } else if (text[cursor] === "\n") {
      cursor++;
    } else if (cursor < text.length) {
      throw csvError("parse", row);
    }
    yield fields;
    row++;
  }
}

function checkHeaders(headers, required, unique, addIssue) {
  const columns = new Map();
  const repeated = new Set();
  if (!headers.length) addIssue("blankHeader", 1, { value: "" });
  headers.forEach((value, index) => {
    const column = index + 1;
    if (!value) {
      addIssue("blankHeader", 1, { column, value });
    } else if (!columns.has(value)) {
      columns.set(value, column);
    } else if (!repeated.has(value)) {
      repeated.add(value);
      addIssue("duplicateHeader", 1, { column, value });
    }
  });

  const names = list => new Set(list.map(name => name.trim()).filter(Boolean));
  for (const value of names(required)) {
    if (!columns.has(value)) addIssue("required", 1, { value });
  }
  const checks = [];
  for (const value of names(unique)) {
    const column = columns.get(value);
    if (!column) addIssue("unknownUnique", 1, { value });
    else if (repeated.has(value)) addIssue("ambiguousUnique", 1, { value, column });
    else checks.push({ column, value, seen: new Map() });
  }
  return checks;
}

export function inspectCsv(text, { delimiter = "auto", required = [], unique = [] } = {}) {
  if (typeof text !== "string") throw csvError("parse");
  if (text.length > 5 * 1024 * 1024) throw csvError("limit");
  if (text.includes("\0")) throw csvError("parse");
  if (text.startsWith("\ufeff")) text = text.slice(1);
  if (!text.length) throw csvError("empty");
  if (delimiter === "auto") delimiter = detectDelimiter(text);
  if (!separators.includes(delimiter)) throw csvError("parse");

  const source = records(text, delimiter);
  const headers = source.next().value.map(name => name.trim());
  const columns = headers.length;
  const issues = [];
  let issueCount = 0;
  function addIssue(type, row, details) {
    issueCount++;
    if (issues.length < maxIssues) issues.push({ type, row, ...details });
  }

  const checks = checkHeaders(headers, required, unique, addIssue);
  const headerIssues = issueCount;
  const seenRows = new Map();
  const preview = [];
  const flaggedPreviewRows = [];
  let flaggedRows = 0;
  let rows = 0;
  let cells = 0;
  let missingCells = 0;
  let duplicateValues = 0;
  let duplicateRows = 0;
  let wrongWidth = 0;

  for (const fields of source) {
    rows++;
    const row = rows + 1;
    const issuesBefore = issueCount;
    // Count absent fields too, so a wide header and many short rows stay bounded.
    cells += Math.max(columns, fields.length);
    if (cells > maxCells) throw csvError("limit", row);
    if (preview.length < 100) preview.push(fields);
    if (fields.length !== columns) {
      wrongWidth++;
      addIssue("width", row, { expected: columns, actual: fields.length });
    }
    for (let index = 0; index < columns; index++) {
      if (!fields[index]?.trim()) {
        missingCells++;
        addIssue("missing", row, { column: index + 1, value: headers[index] });
      }
    }
    for (const { column, value, seen } of checks) {
      const cell = fields[column - 1];
      if (!cell?.trim()) continue;
      if (seen.has(cell)) {
        duplicateValues++;
        addIssue("unique", row, { column, value, duplicateValue: cell, firstRow: seen.get(cell) });
      } else {
        seen.set(cell, row);
      }
    }
    // Preserve field boundaries even when a cell contains the separator.
    const key = JSON.stringify(fields);
    if (seenRows.has(key)) {
      duplicateRows++;
      addIssue("duplicate", row, { firstRow: seenRows.get(key) });
    } else {
      seenRows.set(key, row);
    }
    if (issueCount > issuesBefore) {
      flaggedRows++;
      if (rows <= preview.length) flaggedPreviewRows.push(row);
    }
  }
  return {
    delimiter, headers, rows, columns, missingCells, duplicateRows, wrongWidth,
    headerIssues, duplicateValues, issues, preview, flaggedRows, flaggedPreviewRows,
    issueCount, truncated: issueCount > issues.length,
  };
}
