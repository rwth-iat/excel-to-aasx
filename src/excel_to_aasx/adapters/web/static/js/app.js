import { basicSetup, EditorView } from "/static/vendor/codemirror.js";
import * as api from "./api.js";
import { createDiagrams } from "./diagrams.js";
import { createPdfView } from "./pdfview.js";
import { renderPreview, showDiagrams, syncPreview } from "./preview.js";

const $ = (id) => document.getElementById(id);
let workspace = null;
let editor = null;
let builtText = null;
let builds = 0;
let building = null;
let pdfMessage = null;
let pdfView = null;
let previewTimer = null;
let saveTimer = null;
let diagrams = null;

function showError(message) {
  $("error").textContent = message;
  $("error").hidden = false;
}

function setStatus(text) {
  $("status").textContent = text;
}

function listIssues(issues) {
  const errors = issues.filter((i) => i.severity === "error").length;
  $("issues-summary").textContent =
    `${errors} error(s), ${issues.length - errors} warning(s) while preparing the document`;
  const list = $("issues-list");
  list.replaceChildren(...issues.map((issue) => {
    const severity = issue.severity === "error" ? "error" : "warning";
    const tag = document.createElement("span");
    tag.className = `sev sev-${severity}`;
    tag.textContent = severity;
    const item = document.createElement("li");
    item.append(tag, ` ${issue.location}: ${issue.message}`);
    return item;
  }));
  $("issues").hidden = issues.length === 0;
}

const cursorLine = () => editor.state.doc.lineAt(editor.state.selection.main.head).number;

function follow(line) {
  if ($("sync").checked && !$("preview").hidden) syncPreview($("preview"), line);
}

function topLine() {
  const block = editor.lineBlockAtHeight(editor.scrollDOM.scrollTop);
  return editor.state.doc.lineAt(block.from).number;
}

function onEdit() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    await renderPreview($("preview"), text(), api.filesUrl(workspace), diagrams);
    follow(cursorLine());
  }, 300);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => api.saveDocument(workspace, text()).catch((e) => setStatus(e.message)), 1500);
}

const text = () => editor.state.doc.toString();

function openWorkspace(result) {
  workspace = result.id;
  diagrams = createDiagrams(
    (source) => api.renderDiagram(workspace, source),
    () => showDiagrams($("preview"), diagrams),
  );
  $("start").hidden = true;
  $("workspace").hidden = false;
  $("actions").hidden = false;
  $("doc-name").textContent = result.document.name;
  $("download-aasx").href = api.packageUrl(workspace);
  $("download-zip").href = api.zipUrl(workspace);
  listIssues(result.issues);
  editor = new EditorView({
    doc: result.document.text,
    extensions: [
      basicSetup,
      EditorView.cspNonce.of(document.querySelector('meta[name="csp-nonce"]').content),
      EditorView.lineWrapping,
      EditorView.updateListener.of((u) => {
        if (u.docChanged) onEdit();
        else if (u.selectionSet) follow(cursorLine());
      }),
    ],
    parent: $("editor"),
  });
  editor.scrollDOM.addEventListener("scroll", () => follow(topLine()), { passive: true });
  renderPreview($("preview"), result.document.text, api.filesUrl(workspace), diagrams);
}

async function handleFile(file) {
  if (!file) return;
  $("error").hidden = true;
  $("drop").classList.add("busy");
  $("drop").querySelector("span").textContent = `Preparing ${file.name} …`;
  try {
    openWorkspace(await api.upload(file));
  } catch (error) {
    showError(error.message);
    $("drop").querySelector("span").textContent = "Drop a .xlsx or .aasx file here, or click to choose one";
  } finally {
    $("drop").classList.remove("busy");
  }
}

function showTab(which) {
  const pdf = which === "pdf";
  $("preview").hidden = pdf;
  $("pdf").hidden = !pdf || pdfMessage !== null;
  $("pdf-state").hidden = !pdf || pdfMessage === null;
  $("tab-html").classList.toggle("active", !pdf);
  $("tab-pdf").classList.toggle("active", pdf);
}

// Shown in the PDF tab in place of the PDF: build progress, or why the build failed.
function setPdfMessage(message, busy = false) {
  pdfMessage = message;
  $("pdf-text").textContent = message ?? "";
  $("pdf-state").classList.toggle("busy", busy);
  showTab($("tab-pdf").classList.contains("active") ? "pdf" : "html");
}

async function buildPdf() {
  const source = text();
  setPdfMessage("Building PDF … about 10 s", true);
  try {
    const messages = await api.buildPdf(workspace, source);
    builtText = source;
    builds += 1;
    setPdfMessage(null);
    pdfView ??= createPdfView($("pdf"));
    await pdfView.show(api.pdfUrl(workspace, builds));
    $("download-pdf").href = api.pdfUrl(workspace, builds);
    $("download-pdf").hidden = false;
    setStatus(messages.length ? `PDF built with ${messages.length} message(s)` : "PDF built");
  } catch (error) {
    builtText = null;
    setPdfMessage(error.message);
  }
}

// Builds only when the text differs from the last PDF; a click during a build waits for it.
function showPdf() {
  showTab("pdf");
  if (text() !== builtText && !building) building = buildPdf().finally(() => { building = null; });
}

$("file").addEventListener("change", (e) => handleFile(e.target.files[0]));
$("drop").addEventListener("dragover", (e) => { e.preventDefault(); $("drop").classList.add("over"); });
$("drop").addEventListener("dragleave", () => $("drop").classList.remove("over"));
$("drop").addEventListener("drop", (e) => {
  e.preventDefault();
  $("drop").classList.remove("over");
  handleFile(e.dataTransfer.files[0]);
});
$("try-example").addEventListener("click", async () => {
  const button = $("try-example");
  button.disabled = true;
  try {
    const response = await fetch("/static/examples/demo-level-sensor.xlsx");
    if (!response.ok) throw new Error(`example not available (${response.status})`);
    await handleFile(new File([await response.blob()], "demo-level-sensor.xlsx"));
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
});

// Leaving goes through the browser's own "Leave site?" dialog (beforeunload below).
$("new-file").addEventListener("click", () => location.assign("/"));
$("tab-html").addEventListener("click", () => showTab("html"));
$("tab-pdf").addEventListener("click", showPdf);
// The session cannot be reached again once the page is left, edited or not. Browsers
// show their own wording.
window.addEventListener("beforeunload", (event) => {
  if (!workspace) return;
  event.preventDefault();
  event.returnValue = "";  // Safari before 17 ignores preventDefault here
});
// Confirmed: free the session now instead of after two idle hours. A page kept in the
// back-forward cache may come back, so its session stays.
window.addEventListener("pagehide", (event) => {
  if (workspace && !event.persisted) api.closeWorkspace(workspace).catch(() => {});
});
