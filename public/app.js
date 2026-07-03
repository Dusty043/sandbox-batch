// ponytail: vanilla JS, no build step — this is ~a form, two tables, and one poller.
// Reach for a framework only if this genuinely outgrows that shape.

const KEY_STORAGE = "sandbox_api_key";
const POLL_MS = 3_000;
const TERMINAL_STATUSES = new Set(["succeeded", "failed", "cancelled", "expired", "policy_denied"]);

const PRESETS = [
  {
    id: "tiny-smoke",
    label: "tiny — smoke test (proven image, ~5s runtime)",
    manifest: {
      apiVersion: "sandbox/v1",
      kind: "Workload",
      metadata: { name: "ui-smoke", project: "project-intake-os", owner: "ai-platform" },
      spec: {
        type: "job",
        image: { uri: "docker.io/pxm03/sandbox-workload:v0.1.0" },
        command: [],
        resources: { preset: "tiny" },
        network: { exposure: "none" },
        persistence: { mode: "ephemeral" },
        artifacts: { collect: [], retentionDays: 3 },
        logs: { retentionDays: 7 },
        lifecycle: { ttlHours: 1, maxRuntimeMinutes: 5, retryAttempts: 0 }
      }
    }
  },
  {
    id: "small-artifact",
    label: "small — writes an artifact to S3",
    manifest: {
      apiVersion: "sandbox/v1",
      kind: "Workload",
      metadata: { name: "ui-artifact-job", project: "project-intake-os", owner: "ai-platform" },
      spec: {
        type: "job",
        image: { uri: "docker.io/pxm03/sandbox-workload:v0.1.0" },
        command: [],
        resources: { preset: "small" },
        network: { exposure: "none" },
        persistence: { mode: "artifact" },
        artifacts: { collect: ["/output"], retentionDays: 7 },
        logs: { retentionDays: 14 },
        lifecycle: { ttlHours: 4, maxRuntimeMinutes: 60, retryAttempts: 0 }
      }
    }
  }
];

// ---------- API client ----------

function getKey() {
  return sessionStorage.getItem(KEY_STORAGE) || "";
}

function setKey(key) {
  if (key) sessionStorage.setItem(KEY_STORAGE, key);
  else sessionStorage.removeItem(KEY_STORAGE);
  renderKeyStatus();
}

async function api(path, opts = {}) {
  const headers = { "content-type": "application/json", ...(opts.headers || {}) };
  const key = getKey();
  if (key) headers.authorization = `Bearer ${key}`;

  const res = await fetch(path, { ...opts, headers });
  if (res.status === 401) {
    openKeyModal();
    throw new Error("unauthorized — enter a valid API key");
  }
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

// ---------- Key modal ----------

const keyModal = document.getElementById("key-modal");
const keyInput = document.getElementById("key-input");

function openKeyModal() {
  keyInput.value = getKey();
  keyModal.classList.remove("is-hidden");
}

function closeKeyModal() {
  keyModal.classList.add("is-hidden");
}

function renderKeyStatus() {
  const hasKey = Boolean(getKey());
  document.getElementById("key-dot").classList.toggle("is-set", hasKey);
  document.getElementById("key-label").textContent = hasKey ? "key set" : "no key";
}

document.getElementById("change-key-btn").addEventListener("click", openKeyModal);
document.getElementById("key-skip-btn").addEventListener("click", () => { setKey(""); closeKeyModal(); });
document.getElementById("key-save-btn").addEventListener("click", () => { setKey(keyInput.value.trim()); closeKeyModal(); });

// ---------- Tabs ----------

for (const tab of document.querySelectorAll(".tab")) {
  tab.addEventListener("click", () => {
    for (const t of document.querySelectorAll(".tab")) t.classList.toggle("is-active", t === tab);
    for (const p of document.querySelectorAll(".panel")) p.classList.toggle("is-active", p.id === `panel-${tab.dataset.tab}`);
    if (tab.dataset.tab === "ops") loadOpsList(currentOpsFilter);
  });
}

// ---------- Shared rendering helpers ----------

function pillHtml(status) {
  return `<span class="pill st-${status}">${status.replace(/_/g, " ")}</span>`;
}

function fmtTime(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function renderReportInto(container, report) {
  const timelineItems = report.timeline
    .map((e) => `<li><span class="t-when">${fmtTime(e.createdAt)}</span><span>${escapeHtml(e.type)}</span></li>`)
    .join("");

  const logsText = report.logs.length ? report.logs.join("\n") : "(no logs yet)";
  const isTerminal = TERMINAL_STATUSES.has(report.status);
  const isPendingApproval = report.status === "pending_approval";

  container.innerHTML = `
    <div class="report-head">
      <div>
        <span class="report-id">${escapeHtml(report.workloadId)}</span>
      </div>
      ${pillHtml(report.status)}
    </div>
    <div class="report-section">
      <div class="report-section-label">Submitted by</div>
      <div class="mono">${escapeHtml(report.submittedBy)} · ${escapeHtml(report.project)}</div>
    </div>
    ${isPendingApproval ? `
    <div class="report-section">
      <div class="report-section-label">Held for approval</div>
      <ul class="timeline">${(report.policyDecision?.reasons || []).map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>
    </div>` : ""}
    <div class="report-section">
      <div class="report-section-label">Timeline</div>
      <ul class="timeline">${timelineItems}</ul>
    </div>
    <div class="report-section">
      <div class="report-section-label">Logs</div>
      <div class="log-box">${escapeHtml(logsText)}</div>
    </div>
    <div class="report-actions">
      ${isPendingApproval ? `<button class="btn btn-primary approve-btn" data-id="${escapeHtml(report.workloadId)}">Approve</button>` : ""}
      ${!isTerminal ? `<button class="btn cancel-btn" data-id="${escapeHtml(report.workloadId)}">Cancel</button>` : ""}
    </div>
  `;

  const cancelBtn = container.querySelector(".cancel-btn");
  if (cancelBtn) {
    cancelBtn.addEventListener("click", async () => {
      cancelBtn.disabled = true;
      await api(`/sandbox/workloads/${cancelBtn.dataset.id}/cancel`, { method: "POST" });
    });
  }

  const approveBtn = container.querySelector(".approve-btn");
  if (approveBtn) {
    approveBtn.addEventListener("click", async () => {
      approveBtn.disabled = true;
      const { status, body } = await api(`/sandbox/workloads/${approveBtn.dataset.id}/approve`, { method: "POST" });
      if (status !== 200) {
        showToast(`${body.result || "error"}: ${(body.reasons || []).join("; ")}`);
        approveBtn.disabled = false;
      }
    });
  }
}

// A poll-driven panel gets its innerHTML replaced every tick, which would wipe
// an inline error banner before anyone could read it — so action feedback
// lives in a toast outside the polled container instead.
function showToast(message, timeoutMs = 5000) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = message;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), timeoutMs);
}

function pollReport(workloadId, container, onUpdate) {
  let timer = null;
  async function tick() {
    const { status, body } = await api(`/sandbox/workloads/${workloadId}/report`).catch(() => ({ status: 0, body: null }));
    if (status !== 200 || !body.report) return;
    renderReportInto(container, body.report);
    if (onUpdate) onUpdate(body.report);
    if (TERMINAL_STATUSES.has(body.report.status)) {
      clearInterval(timer);
    }
  }
  tick();
  timer = setInterval(tick, POLL_MS);
  return () => clearInterval(timer);
}

// ---------- Submit tab ----------

const presetSelect = document.getElementById("preset-select");
const manifestInput = document.getElementById("manifest-input");
const submitBtn = document.getElementById("submit-btn");
const submitOutcome = document.getElementById("submit-outcome");
const reportEmpty = document.getElementById("report-empty");
const reportView = document.getElementById("report-view");

for (const preset of PRESETS) {
  const opt = document.createElement("option");
  opt.value = preset.id;
  opt.textContent = preset.label;
  presetSelect.appendChild(opt);
}

function loadPreset(id) {
  const preset = PRESETS.find((p) => p.id === id) || PRESETS[0];
  manifestInput.value = JSON.stringify(preset.manifest, null, 2);
}

presetSelect.addEventListener("change", () => loadPreset(presetSelect.value));
loadPreset(PRESETS[0].id);

let stopActivePoll = null;
const sessionHistory = [];

submitBtn.addEventListener("click", async () => {
  submitOutcome.className = "outcome-banner is-hidden";

  let manifest;
  try {
    manifest = JSON.parse(manifestInput.value);
  } catch {
    submitOutcome.className = "outcome-banner invalid";
    submitOutcome.innerHTML = `<span class="outcome-title">invalid JSON</span>Fix the manifest and try again.`;
    return;
  }

  submitBtn.disabled = true;
  try {
    const { body } = await api("/sandbox/workloads", { method: "POST", body: JSON.stringify({ manifest }) });

    const result = body.result || "invalid";
    submitOutcome.className = `outcome-banner ${result}`;
    const reasons = (body.validationErrors || body.policyDecision?.reasons || []).map((r) =>
      typeof r === "string" ? r : `${r.path}: ${r.message}`
    );
    submitOutcome.innerHTML = `
      <span class="outcome-title">${result.replace(/_/g, " ")}</span>
      <div class="mono">workload: ${escapeHtml(body.workloadId || "—")}</div>
      ${reasons.length ? `<ul>${reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join("")}</ul>` : ""}
    `;

    if (body.workloadId) {
      sessionHistory.unshift({
        workloadId: body.workloadId,
        name: manifest?.metadata?.name || "—",
        status: body.status || result,
        submittedAt: new Date().toISOString()
      });
      renderHistory();
    }

    if (result === "allow" && body.workloadId) {
      reportEmpty.classList.add("is-hidden");
      reportView.classList.remove("is-hidden");
      if (stopActivePoll) stopActivePoll();
      stopActivePoll = pollReport(body.workloadId, reportView, (report) => {
        const row = sessionHistory.find((h) => h.workloadId === report.workloadId);
        if (row) { row.status = report.status; renderHistory(); }
      });
    }
  } finally {
    submitBtn.disabled = false;
  }
});

const historyEmpty = document.getElementById("history-empty");
const historyTable = document.getElementById("history-table");
const historyBody = document.getElementById("history-body");

function renderHistory() {
  if (!sessionHistory.length) {
    historyEmpty.classList.remove("is-hidden");
    historyTable.classList.add("is-hidden");
    return;
  }
  historyEmpty.classList.add("is-hidden");
  historyTable.classList.remove("is-hidden");
  historyBody.innerHTML = sessionHistory
    .map(
      (h) => `
      <tr class="is-clickable" data-id="${escapeHtml(h.workloadId)}">
        <td class="mono">${escapeHtml(h.workloadId)}</td>
        <td>${escapeHtml(h.name)}</td>
        <td>${pillHtml(h.status)}</td>
        <td>${fmtTime(h.submittedAt)}</td>
        <td><span class="link-btn">view</span></td>
      </tr>`
    )
    .join("");

  for (const row of historyBody.querySelectorAll("tr")) {
    row.addEventListener("click", () => {
      reportEmpty.classList.add("is-hidden");
      reportView.classList.remove("is-hidden");
      if (stopActivePoll) stopActivePoll();
      stopActivePoll = pollReport(row.dataset.id, reportView);
      reportView.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }
}

// ---------- Ops tab ----------

const FILTERS = [
  { key: "all", label: "All", status: null },
  { key: "pending_approval", label: "Pending approval", status: "pending_approval" },
  { key: "policy_denied", label: "Denied", status: "policy_denied" },
  { key: "running", label: "Running", status: "running" },
  { key: "succeeded", label: "Succeeded", status: "succeeded" },
  { key: "failed", label: "Failed", status: "failed" }
];

let currentOpsFilter = "all";
const filterRow = document.getElementById("filter-row");
const opsEmpty = document.getElementById("ops-empty");
const opsTable = document.getElementById("ops-table");
const opsBody = document.getElementById("ops-body");
const opsReportPanel = document.getElementById("ops-report");
const opsReportView = document.getElementById("ops-report-view");

document.getElementById("ops-report-close").addEventListener("click", () => {
  opsReportPanel.classList.add("is-hidden");
  if (stopActivePoll) stopActivePoll();
});

async function loadOpsList(filterKey) {
  currentOpsFilter = filterKey;
  const { body: allBody } = await api("/sandbox/workloads");
  const all = allBody.records || [];

  const counts = { all: all.length };
  for (const f of FILTERS) if (f.status) counts[f.key] = all.filter((r) => r.status === f.status).length;

  filterRow.innerHTML = FILTERS.map(
    (f) => `<button class="filter-chip ${f.key === filterKey ? "is-active" : ""}" data-key="${f.key}">
      ${f.label} <span class="count">${counts[f.key] ?? 0}</span>
    </button>`
  ).join("");

  for (const chip of filterRow.querySelectorAll(".filter-chip")) {
    chip.addEventListener("click", () => loadOpsList(chip.dataset.key));
  }

  const filter = FILTERS.find((f) => f.key === filterKey) || FILTERS[0];
  const records = filter.status ? all.filter((r) => r.status === filter.status) : all;

  if (!records.length) {
    opsEmpty.classList.remove("is-hidden");
    opsTable.classList.add("is-hidden");
    return;
  }
  opsEmpty.classList.add("is-hidden");
  opsTable.classList.remove("is-hidden");

  opsBody.innerHTML = records
    .map(
      (r) => `
      <tr class="is-clickable" data-id="${escapeHtml(r.id)}">
        <td class="mono">${escapeHtml(r.id)}</td>
        <td class="mono">${escapeHtml(r.actorId)}</td>
        <td>${escapeHtml(r.project)}</td>
        <td>${pillHtml(r.status)}</td>
        <td>${fmtTime(r.createdAt)}</td>
      </tr>`
    )
    .join("");

  for (const row of opsBody.querySelectorAll("tr")) {
    row.addEventListener("click", () => {
      opsReportPanel.classList.remove("is-hidden");
      if (stopActivePoll) stopActivePoll();
      stopActivePoll = pollReport(row.dataset.id, opsReportView);
    });
  }
}

// ---------- Boot ----------

renderKeyStatus();
renderHistory();
if (!getKey()) openKeyModal();
