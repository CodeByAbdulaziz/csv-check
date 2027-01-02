import { inspectCsv } from "./inspect.js";
import { labels } from "./labels.js";

const $ = selector => document.querySelector(selector);
const blankRules = { delimiter: "auto", required: [], unique: [] };
const sampleRules = { delimiter: "auto", required: ["total_sar"], unique: ["order_id"] };
const separators = { ",": "comma", ";": "semicolon", "\t": "tab" };
let language = new URLSearchParams(location.search).get("lang") === "ar" ? "ar" : "en";
let t = labels[language];
let current = null;
let report = null;
let failure = null;
let view = "preview";
let loadId = 0;
let reading = false;

function showText() {
  t = labels[language];
  document.documentElement.lang = language;
  document.documentElement.dir = language === "ar" ? "rtl" : "ltr";
  document.title = "CSV Check · " + t.title;
  document.querySelectorAll("[data-t]").forEach(el => el.textContent = t[el.dataset.t]);
  $("#close").setAttribute("aria-label", t.close);
  render();
}

function render() {
  const sample = current?.sample;
  $("#switch span").textContent = sample === "orders" ? t.after : sample ? t.before : t.demo;
  $("#switch").disabled = reading;
  $("#options").disabled = !current;
  $("#export").disabled = !report;
  $("#sample").hidden = !sample;
  $("#name").textContent = current?.name || (reading ? t.loading : t.ready);
  $("#meta").textContent = "";
  $("#overview").hidden = !report;
  $("#audit").hidden = !report || !sample || current.rules !== sampleRules;
  $("#lesson").textContent = sample === "orders" ? t.originalLesson : t.fixedLesson;
  $("#error").hidden = !failure;
  if (failure) {
    const row = failure.row ? " (" + t.row + " " + failure.row + ")" : "";
    $("#error").textContent = (t.errors[failure.code] || t.errors.read) + row;
  }
  if (!report) {
    $("thead").replaceChildren();
    $("tbody").replaceChildren();
    return;
  }
  const { rows, columns, flaggedRows, delimiter } = report;
  $("#meta").textContent = t.size(rows, columns) + " · " + t[separators[delimiter]];
  const passed = rows - flaggedRows;
  const rate = rows ? passed / rows * 100 : 0;
  $("#arc").setAttribute("stroke-dasharray", rate + " 100");
  const rounded = report.flaggedRows ? Math.min(99, Math.round(rate)) : 100;
  $("#percent").textContent = rows ? rounded + "%" : "—";
  $("#passed").textContent = t.passed(passed, rows);
  $("#missing").textContent = report.missingCells;
  $("#duplicate").textContent = report.duplicateRows;
  $("#unique").textContent = current.rules.unique.length ? report.duplicateValues : t.off;
  $("#structure").textContent = report.headerIssues + report.wrongWidth;
  $("#count").textContent = report.issueCount;
  renderTable();
}

function cell(row, value, className = "") {
  const el = document.createElement(row.parentElement === $("thead") ? "th" : "td");
  el.className = className;
  // File contents are plain text even when a cell contains markup.
  const content = document.createElement("bdi");
  content.textContent = value;
  el.append(content);
  row.append(el);
  return el;
}

function heading(names) {
  const row = $("thead").insertRow();
  for (const name of names) cell(row, name);
}

function addStatus(parent, type) {
  const badge = document.createElement("span");
  badge.className = "badge " + type;
  badge.textContent = t[type];
  parent.append(badge);
}

function showPreview(body) {
  const width = Math.max(report.columns, ...report.preview.map(row => row.length));
  const headers = Array.from({ length: width }, (_, col) => {
    const fallback = col < report.columns ? t.unnamed : t.extra;
    return report.headers[col] || fallback + " " + (col + 1);
  });
  heading(["#", ...headers, t.status]);
  const flags = new Set(report.flaggedPreviewRows);
  report.preview.forEach((record, index) => {
    const number = index + 2;
    if ($("#filter").checked && !flags.has(number)) return;
    const row = body.insertRow();
    const issues = report.issues.filter(item => item.row === number);
    const repeated = new Set(issues.filter(i => i.type === "unique").map(i => i.column));
    cell(row, number, "number");
    for (let col = 0; col < width; col++) {
      const value = record[col] ?? "";
      const empty = col < report.columns && !value.trim();
      const mark = repeated.has(col + 1) ? "repeat-cell" : "";
      cell(row, empty ? "—" : value, empty ? "empty-cell" : mark);
    }
    const status = cell(row, "", "status");
    const types = { missing: "absent", unique: "key", duplicate: "repeated", width: "mismatch" };
    const badges = new Set(issues.map(issue => types[issue.type]));
    if (!badges.size) badges.add(flags.has(number) ? "flagged" : "ok");
    for (const badge of badges) addStatus(status, badge);
  });
}

function renderTable() {
  const preview = view === "preview";
  $("#preview").setAttribute("aria-pressed", String(preview));
  $("#issues").setAttribute("aria-pressed", String(!preview));
  $("#only").hidden = !preview;
  $(".scroll").setAttribute("aria-labelledby", view);
  $(".scroll").scrollTop = 0;
  $("thead").replaceChildren();
  const body = document.createElement("tbody");
  if (preview) {
    showPreview(body);
  } else {
    heading([t.row, t.column, t.issue]);
    for (const issue of report.issues) {
      const row = body.insertRow();
      cell(row, issue.row, "number");
      cell(row, issue.value || issue.column || "—");
      cell(row, t.detail[issue.type](issue));
    }
  }
  $("tbody").replaceWith(body);
  $("#empty").hidden = body.rows.length > 0;
  $("#empty").textContent = preview ? ($("#filter").checked ? t.emptyFilter : t.emptyRows) : t.emptyIssues;
  const notes = [t.caption];
  if (preview && report.headerIssues) notes.push(t.ruleNote);
  if (preview && report.preview.length < report.rows) notes.push(t.limit);
  if (report.truncated) notes.push(t.truncated);
  $("#caption").textContent = notes.join(" ");
}

function check() {
  failure = null;
  report = null;
  view = "preview";
  $("#filter").checked = false;
  try {
    report = inspectCsv(current.text, current.rules);
  } catch (error) {
    failure = error;
  }
  render();
}

async function loadFile(file, sample = null) {
  const id = ++loadId;
  reading = true;
  current = report = failure = null;
  render();
  try {
    let text;
    if (sample) {
      const response = await fetch("./order-audit/" + sample + ".csv");
      if (!response.ok) throw new Error();
      text = await response.text();
    } else {
      if (file.size > 5 * 1024 * 1024) throw Object.assign(new Error(), { code: "limit" });
      text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    }
    if (id !== loadId) return;
    current = { name: sample ? sample + ".csv" : file.name, sample, text, rules: sample ? sampleRules : blankRules };
  } catch (error) {
    if (id !== loadId) return;
    failure = { code: sample ? "sample" : error.code || "read" };
  }
  reading = false;
  if (current) check();
  else render();
}

function fillSettings(rules) {
  $("#delimiter").value = rules.delimiter === "\t" ? "tab" : rules.delimiter;
  $("#required").value = rules.required.join("\n");
  $("#ids").value = rules.unique.join("\n");
}

function columnNames(selector) {
  return $(selector).value.split("\n").map(value => value.trim()).filter(Boolean);
}

$("#options").onclick = () => {
  fillSettings(current.rules);
  $("#dialog").showModal();
};
$("#close").onclick = () => $("#dialog").close();
$("#clear").onclick = () => fillSettings(blankRules);
$("#apply").onclick = () => {
  const delimiter = $("#delimiter").value;
  current.rules = {
    delimiter: delimiter === "tab" ? "\t" : delimiter,
    required: columnNames("#required"),
    unique: columnNames("#ids"),
  };
  $("#dialog").close();
  check();
};
$("#language").onclick = () => {
  language = language === "en" ? "ar" : "en";
  const url = new URL(location.href);
  url.searchParams.set("lang", language);
  history.replaceState(null, "", url);
  showText();
};
$("#open").onclick = () => $("#file").click();
$("#file").onchange = event => {
  const file = event.target.files[0];
  if (file) loadFile(file);
  event.target.value = "";
};
$("#switch").onclick = () => loadFile(null, current?.sample === "orders" ? "corrected" : "orders");
$("#filter").onchange = renderTable;
for (const name of ["preview", "issues"]) {
  $("#" + name).onclick = () => {
    view = name;
    renderTable();
  };
}
$("#export").onclick = () => {
  const { preview, flaggedPreviewRows, ...results } = report;
  const payload = { file: current.name, rules: current.rules, ...results };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = current.name + ".report.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
};

window.ondragover = event => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  if (!$("#dialog").open) $("#drop").hidden = false;
};
window.ondragleave = event => {
  if (!event.relatedTarget) $("#drop").hidden = true;
};
window.ondrop = event => {
  event.preventDefault();
  $("#drop").hidden = true;
  if ($("#dialog").open) return;
  const files = event.dataTransfer.files;
  if (files.length === 1) loadFile(files[0]);
  else {
    failure = { code: "many" };
    render();
  }
};

showText();
loadFile(null, "orders");
