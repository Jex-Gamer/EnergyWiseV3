const $ = id => document.getElementById(id);
const chartInstances = {};
const WORKSPACE_KEY = "energywise_workspace_id_v1";
const CSV_KEY = "energywise_csv_backup_v1";
let workspaceId = localStorage.getItem(WORKSPACE_KEY);
if (!workspaceId) {
  workspaceId = crypto.randomUUID();
  localStorage.setItem(WORKSPACE_KEY, workspaceId);
}
function fmt(value, digits = 2) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return Number(value).toLocaleString(undefined, { maximumFractionDigits: digits, minimumFractionDigits: digits });
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}
function showMessage(message, isError = false) {
  $("message").textContent = message;
  $("message").style.color = isError ? "#a33d31" : "#176b68";
}
async function api(url, options = {}) {
  const response = await fetch(url, { headers: { "Content-Type": "application/json", "X-Workspace-ID": workspaceId, ...(options.headers || {}) }, ...options });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Request failed.");
  return data;
}
function drawChart(id, config) {
  if (chartInstances[id]) chartInstances[id].destroy();
  const canvas = $(id);
  if (!canvas || typeof Chart === "undefined") return;
  chartInstances[id] = new Chart(canvas, config);
}
function commonOptions(yTitle) {
  return { responsive: true, maintainAspectRatio: false, interaction: { mode: "index", intersect: false }, plugins: { legend: { position: "bottom" } }, scales: { x: { ticks: { maxRotation: 55, minRotation: 0 } }, y: { beginAtZero: true, title: { display: true, text: yTitle } } } };
}
const GOOD = "#2a9d8f", BAD = "#d1495b", WARN = "#e9a23b", LINE = "#33415c";
const money = v => (v === null || v === undefined ? "—" : `$${fmt(v, 0)}`);
function renderMetrics(data) {
  const s = data.summary, nb = data.next_bill, y = data.year_over_year;
  const sign = v => (v > 0 ? "+" : "");
  const big = [
    ["Total cost", money(s.total_charges), `over ${data.recordCount} bills · ${fmt(s.total_kwh, 0)} kWh`],
    ["Average bill", money(s.average_bill), `per period · $${fmt(s.average_cost_per_kwh, 3)}/kWh`],
    ["Next bill estimate", nb && nb.expected_cost !== null ? money(nb.expected_cost) : "—", nb && nb.low_cost !== null ? `likely ${money(nb.low_cost)} – ${money(nb.high_cost)}` : "needs about a year of bills"],
    ["Vs. a year ago", y && y.cost_change_percent !== null ? `${sign(y.cost_change_percent)}${fmt(y.cost_change_percent, 1)}%` : "—", y ? `cost · daily use ${sign(y.daily_use_change_percent)}${fmt(y.daily_use_change_percent, 1)}%` : "needs 13+ months of bills"]
  ];
  $("metrics").innerHTML = big.map(([label, value, note]) => `<article class="metric big"><span>${label}</span><strong>${value}</strong><small>${note}</small></article>`).join("");
  $("recordCount").textContent = `${data.recordCount} billing periods analyzed`;
}
function plainCostSummary(data) {
  const rows = data.chart_data, w = data.waste_summary;
  const high = rows.reduce((b, r) => (r.charges > b.charges ? r : b), rows[0]);
  const low = rows.reduce((b, r) => (r.charges < b.charges ? r : b), rows[0]);
  let text = `Highest: ${money(high.charges)} (${high.period_start}). Lowest: ${money(low.charges)} (${low.period_start}).`;
  if (w && w.flagged_periods.length) text += ` ${w.flagged_periods.length} period${w.flagged_periods.length > 1 ? "s" : ""} cost about ${money(w.excess_cost)} more than your weather explains.`;
  $("costSummary").textContent = text;
}
function renderCostChart(data) {
  const rows = data.chart_data, labels = rows.map(r => r.period_start);
  const hasExpected = rows.some(r => r.expected_cost !== null);
  const colors = rows.map(r => (r.weather_flagged ? BAD : r.price_flag ? WARN : GOOD));
  const typical = hasExpected ? rows.map(r => r.expected_cost) : rows.map(() => data.summary.average_bill);
  const options = commonOptions("Dollars per billing period");
  options.plugins.legend = { display: false };
  options.plugins.tooltip = { callbacks: {
    label: c => (c.dataset.type === "line" ? `${hasExpected ? "Typical for this period" : "Your average bill"}: $${fmt(c.parsed.y, 0)}` : `Cost: $${fmt(c.parsed.y, 0)}`),
    afterLabel: c => { const r = rows[c.dataIndex]; if (c.dataset.type === "line") return ""; const bits = [`${fmt(r.usage_kwh, 0)} kWh · ${r.billing_days} days`]; if (r.weather_flagged) bits.push(`Unusual: ${fmt(r.residual_percent, 0)}% above typical use`); if (r.price_flag) bits.push("Unusual price per kWh"); return bits; }
  } };
  drawChart("costPeriodChart", { type: "bar", data: { labels, datasets: [
    { type: "bar", label: "Cost", data: rows.map(r => r.charges), backgroundColor: colors, borderRadius: 4, order: 2 },
    { type: "line", label: "Typical", data: typical, borderColor: LINE, borderDash: [6, 5], borderWidth: 2, pointRadius: 0, tension: 0.2, order: 1, spanGaps: true }
  ] }, options });
}
function renderCharts(data) {
  const rows = data.chart_data, labels = rows.map(r => r.period_start);
  const small = yTitle => { const o = commonOptions(yTitle); o.plugins.legend = { display: false }; return o; };
  drawChart("usageChart", { type: "bar", data: { labels, datasets: [{ label: "kWh", data: rows.map(r => r.usage_kwh), backgroundColor: "#8aa7c4", borderRadius: 3 }] }, options: small("kWh") });
  drawChart("trendChart", { type: "line", data: { labels, datasets: [{ label: "Actual kWh/day", data: rows.map(r => r.daily_kwh), borderColor: "#8aa7c4", backgroundColor: "#8aa7c4", borderWidth: 2, tension: 0.15, pointRadius: 2 }, { label: "Trend", data: rows.map(r => r.regression_daily_kwh), borderColor: LINE, borderWidth: 2, borderDash: [6, 5], pointRadius: 0 }] }, options: (() => { const o = commonOptions("kWh/day"); return o; })() });
  drawChart("dailyChart", { type: "bar", data: { labels, datasets: [{ label: "Daily-normalized use (kWh/day)", data: rows.map(r => r.daily_kwh), borderWidth: 1 }] }, options: commonOptions("kWh per day") });
  drawChart("costChart", { type: "scatter", data: { datasets: [{ label: "Each billing period", data: rows.map(r => ({ x: r.usage_kwh, y: r.charges })) }] }, options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } }, scales: { x: { title: { display: true, text: "Electricity use (kWh)" } }, y: { title: { display: true, text: "Current charges ($)" } } } } });
  drawChart("dailyCostChart", { type: "bar", data: { labels, datasets: [{ label: "Daily charges ($/day)", data: rows.map(r => r.daily_charge), borderWidth: 1 }] }, options: commonOptions("USD per day") });
}
function renderPlainTrend(data) {
  const t = data.plain_trend;
  if (!t) { $("trendSummary").textContent = "Not enough data for a trend."; return; }
  $("trendSummary").textContent = `${t.change_per_year_kwh_per_day >= 0 ? "Rising" : "Falling"} ${fmt(Math.abs(t.change_per_year_kwh_per_day), 1)} kWh/day per year${t.change_per_year_percent === null ? "" : ` (${t.change_per_year_percent >= 0 ? "+" : ""}${fmt(t.change_per_year_percent, 1)}%)`} · R² ${fmt(t.r_squared, 2)}`;
}
function renderExpectedChart(data) {
  const rows = data.chart_data, eu = data.expected_use, labels = rows.map(r => r.period_start);
  const flagged = rows.map(r => r.weather_flagged);
  const has = rows.some(r => r.expected_daily_kwh !== null);
  const modelName = eu.model === "weather" ? "Weather-adjusted" : eu.model === "seasonal" ? "Time-of-year" : null;
  $("expectedSubtext").textContent = has
    ? `${modelName} model, explains ${fmt((eu.r_squared || 0) * 100, 0)}% of your ups and downs. The shaded band is the normal range; red dots are above it.${eu.model === "seasonal" ? " Add your city for a weather-adjusted version." : ""}`
    : (eu.note || "Not enough data yet. About 10 bills over a year, or 8 bills plus your city, are needed.");
  const lower = rows.map(r => (r.expected_daily_kwh === null ? null : Math.max(0, 2 * r.expected_daily_kwh - r.upper_daily_kwh)));
  const datasets = [];
  if (has) datasets.push(
    { label: "lower", data: lower, borderWidth: 0, pointRadius: 0, fill: false, order: 4 },
    { label: "Normal range", data: rows.map(r => r.upper_daily_kwh), borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: "rgba(42,157,143,0.18)", order: 3 },
    { label: "Typical use", data: rows.map(r => r.expected_daily_kwh), borderColor: GOOD, borderWidth: 2, borderDash: [6, 5], tension: 0.15, pointRadius: 0, order: 2 }
  );
  datasets.push({ label: "Your actual use", data: rows.map(r => r.daily_kwh), borderColor: LINE, backgroundColor: LINE, borderWidth: 2, tension: 0.15, pointRadius: flagged.map(f => (f ? 7 : 3)), pointBackgroundColor: flagged.map(f => (f ? BAD : LINE)), pointBorderColor: flagged.map(f => (f ? BAD : LINE)), order: 1 });
  const o = commonOptions("kWh per day");
  o.plugins.legend = { position: "bottom", labels: { filter: item => item.text !== "lower" } };
  drawChart("expectedChart", { type: "line", data: { labels, datasets }, options: o });
}
function renderDeviationChart(data) {
  const rows = data.chart_data, labels = rows.map(r => r.period_start);
  const vals = rows.map(r => r.residual_percent);
  const o = commonOptions("% above or below typical");
  o.scales.y.beginAtZero = true;
  o.plugins.legend = { display: false };
  o.plugins.tooltip = { callbacks: { label: c => (c.parsed.y === null ? "No comparison" : `${c.parsed.y > 0 ? "+" : ""}${fmt(c.parsed.y, 1)}% vs typical`) } };
  drawChart("deviationChart", { type: "bar", data: { labels, datasets: [{ label: "% vs typical", data: vals, backgroundColor: rows.map(r => (r.weather_flagged ? BAD : GOOD)), borderRadius: 3 }] }, options: o });
}
function renderUnusual(data) {
  const w = data.waste_summary;
  $("unusualVerdict").textContent = w ? w.verdict : "";
  $("unusualVerdict").className = `verdict-line ${w ? w.level : ""}`;
}
function renderPeriodsTable(data) {
  $("periodsTable").innerHTML = `<table><thead><tr><th>Period</th><th>Days</th><th>kWh</th><th>Cost</th><th>$/kWh</th><th>Typical kWh/day</th><th>vs typical</th><th>Status</th></tr></thead><tbody>${data.chart_data.map(r => `<tr><td>${escapeHtml(r.period)}</td><td>${r.billing_days}</td><td>${fmt(r.usage_kwh, 0)}</td><td>$${fmt(r.charges)}</td><td>${fmt(r.cost_per_kwh, 3)}</td><td>${r.expected_daily_kwh === null ? "—" : fmt(r.expected_daily_kwh, 1)}</td><td>${r.residual_percent === null ? "—" : (r.residual_percent > 0 ? "+" : "") + fmt(r.residual_percent, 1) + "%"}</td><td class="${r.weather_flagged ? "flag" : "normal"}">${r.weather_flagged ? "Unusual use" : r.price_flag ? "Odd price" : "Normal"}</td></tr>`).join("")}</tbody></table>`;
}
function renderStatistics(data) {
  const s = data.statistics;
  const rows = [["Mean daily use", s.mean_daily_kwh, "kWh/day"], ["Median daily use", s.median_daily_kwh, "kWh/day"], ["Sample standard deviation", s.sample_standard_deviation, "kWh/day"], ["Sample variance", s.sample_variance, "(kWh/day)²"], ["Minimum daily use", s.minimum_daily_kwh, "kWh/day"], ["Maximum daily use", s.maximum_daily_kwh, "kWh/day"], ["First quartile (Q1)", s.q1, "kWh/day"], ["Third quartile (Q3)", s.q3, "kWh/day"], ["Interquartile range", s.iqr, "kWh/day"], ["Median absolute deviation", s.mad, "kWh/day"], ["Coefficient of variation", s.coefficient_of_variation, "ratio"]];
  $("statisticsTable").innerHTML = `<table><thead><tr><th>Statistic</th><th>Value</th><th>Unit</th></tr></thead><tbody>${rows.map(([name, value, unit]) => `<tr><td>${name}</td><td>${fmt(value, 4)}</td><td>${unit}</td></tr>`).join("")}</tbody></table>`;
}
function renderModels(data) {
  const r = data.relationships, m = data.regression;
  const items = [["Correlation: usage vs charges", r.correlation_usage_and_charges, "Pearson r; −1 to +1"], ["Correlation: daily use vs daily charge", r.correlation_daily_usage_and_daily_charge, "Pearson r; −1 to +1"], ["Linear regression R²", m?.r_squared, "Fit of trend against daily use"], ["Regression slope", m?.slope_daily_kwh_per_period, "Change in kWh/day per period"]];
  $("modelResults").innerHTML = items.map(([label, value, note]) => `<div class="result-item"><span>${label}</span><strong>${fmt(value, 4)}</strong><span>${note}</span></div>`).join("");
}
function renderAnomalies(data) {
  $("anomalyTable").innerHTML = `<table><thead><tr><th>Period start</th><th>Period end</th><th>kWh</th><th>kWh/day</th><th>Z-score</th><th>Robust Z</th><th>IQR flag</th><th>MAD flag</th><th>Screening</th></tr></thead><tbody>${data.anomalies.map(row => `<tr><td>${escapeHtml(row.period_start)}</td><td>${escapeHtml(row.period_end)}</td><td>${fmt(row.electricity_kwh, 0)}</td><td>${fmt(row.daily_kwh)}</td><td>${fmt(row.z_score, 3)}</td><td>${fmt(row.robust_z_score, 3)}</td><td>${row.iqr_flag ? "Yes" : "No"}</td><td>${row.mad_flag ? "Yes" : "No"}</td><td class="${row.flagged ? "flag" : "normal"}">${row.flagged ? "Unusual" : "Within screen"}</td></tr>`).join("")}</tbody></table>`;
}
function renderForecast(data) {
  const f = data.forecast;
  $("forecast").innerHTML = `<div class="results-grid"><div class="result-item"><span>Estimated daily use</span><strong>${fmt(f.estimated_next_period_daily_kwh)} kWh/day</strong></div><div class="result-item"><span>Assumed period length</span><strong>${fmt(f.assumed_next_period_days, 1)} days</strong></div><div class="result-item"><span>Estimated period use</span><strong>${fmt(f.estimated_next_period_kwh)} kWh</strong></div></div><p class="subtext"><strong>Method:</strong> ${escapeHtml(f.method)}. ${escapeHtml(f.caution)}</p>`;
}
/* Compact, collapsible findings used by both the Hidden Waste and Appliances tabs. */
function renderFindingList(items, scope) {
  const impact = i => (i.potential_savings !== null && i.potential_savings !== undefined && i.potential_savings > 0 ? `up to $${fmt(i.potential_savings, 0)}/yr` : i.potential_kwh ? `${fmt(i.potential_kwh, 0)} kWh/yr` : "");
  const row = (i, open) => {
    const chip = impact(i);
    const periods = i.periods?.length ? `<p class="mini"><strong>Periods:</strong> ${i.periods.map(escapeHtml).join(" · ")}</p>` : "";
    return `<details class="finding ${escapeHtml(i.severity)}"${open ? " open" : ""}><summary><i class="dot"></i><span class="ft">${escapeHtml(i.title)}</span>${chip ? `<span class="fchip">${escapeHtml(chip)}</span>` : ""}</summary><div class="fbody"><p>${escapeHtml(i.evidence)}</p><p class="faction"><strong>Next step:</strong> ${escapeHtml(i.action)}</p>${periods}<button class="ask-btn" data-ask="${scope}" data-question="${escapeHtml(`Explain this in plain language and tell me what to do: ${i.title}`)}">Ask the AI</button></div></details>`;
  };
  const main = items.filter(i => i.severity !== "info"), other = items.filter(i => i.severity === "info");
  const html = main.map(i => row(i, i.severity === "investigate")).join("") || `<p class="subtext">Nothing needs attention here.</p>`;
  return html + (other.length ? `<details class="other-notes"><summary>Other notes (${other.length})</summary>${other.map(i => row(i, false)).join("")}</details>` : "");
}
function renderWaste(data) {
  const w = data.waste_summary;
  if (!w) { $("wasteCard").innerHTML = ""; return; }
  const tile = (label, value, note, cls = "") => `<div class="wtile ${cls}"><span>${label}</span><strong>${value}</strong><small>${note}</small></div>`;
  const climate = (w.cooling_cost_per_year ?? 0) + (w.heating_cost_per_year ?? 0);
  const tiles = [
    tile("Unexplained extra use", w.flagged_periods.length ? money(w.excess_cost) : "$0", w.flagged_periods.length ? `${fmt(w.excess_kwh, 0)} kWh over ${w.flagged_periods.length} period${w.flagged_periods.length > 1 ? "s" : ""}` : "no period stands out", w.flagged_periods.length ? "bad" : "ok"),
    tile("Always-on electricity", w.always_on_cost_per_year === null ? "—" : `${money(w.always_on_cost_per_year)}/yr`, w.always_on_cost_per_year === null ? "add your city to estimate" : "runs every day, any weather"),
    tile("Heating and cooling", w.cooling_cost_per_year === null ? "—" : `${money(climate)}/yr`, w.cooling_cost_per_year === null ? "add your city to estimate" : `cooling ${money(w.cooling_cost_per_year)} · heating ${money(w.heating_cost_per_year)}`),
    tile("Odd prices", String(w.price_flag_count), w.price_flag_count ? "check these bills for errors" : "all prices look consistent", w.price_flag_count ? "warn" : "ok")
  ];
  const chips = w.flagged_periods.map(f => `<span class="period-chip">${escapeHtml(f.period_start)} · <b>+${fmt(f.percent_above, 0)}%</b> · ≈ ${money(f.excess_cost)} extra</span>`).join("");
  $("wasteCard").innerHTML = `<h2>Waste scan</h2><p class="verdict-line ${w.level}">${escapeHtml(w.verdict)}</p>${chips ? `<div class="chip-row">${chips}</div>` : ""}<div class="wtiles">${tiles.join("")}</div>`;
  $("weatherTip").hidden = data.expected_use.model === "weather";
}
function renderInsights(data) {
  $("insightsList").innerHTML = renderFindingList(data.insights || [], "waste");
}
const LOC_KEY = "energywise_location_v1";
function showWeatherMessage(message, isError = false) {
  $("weatherMessage").textContent = message;
  $("weatherMessage").style.color = isError ? "#a33d31" : "#176b68";
}
async function applyLocation(query) {
  const result = await api("/api/weather/location", { method: "POST", body: JSON.stringify({ query }) });
  localStorage.setItem(LOC_KEY, query);
  showWeatherMessage(result.message);
  return result;
}
async function refresh() {
  const savedLocation = localStorage.getItem(LOC_KEY);
  if (savedLocation) $("locationInput").value = savedLocation;
  if (savedLocation) { try { await applyLocation(savedLocation); } catch (error) { showWeatherMessage(error.message, true); } }
  try {
    const data = await api("/api/analysis");
    renderMetrics(data); plainCostSummary(data); renderCostChart(data); renderCharts(data); renderPlainTrend(data);
    renderStatistics(data); renderModels(data); renderAnomalies(data); renderForecast(data); renderPeriodsTable(data);
    renderExpectedChart(data); renderDeviationChart(data); renderUnusual(data); renderWaste(data); renderInsights(data);
    showMessage("Analysis refreshed for this browser workspace.");
    if (window.EnergyAI) window.EnergyAI.notifyData("waste", `${data.recordCount}|${data.summary.total_kwh}|${data.weather_location || ""}|${data.expected_use.model}`);
  } catch (error) {
    $("recordCount").textContent = "No valid dataset loaded yet.";
    showMessage(error.message, true);
    $("wasteCard").innerHTML = `<p class="verdict-line">Import at least 3 billing periods to run the waste scan.</p>`;
  }
  if (typeof refreshAppliances === "function") await refreshAppliances();
}
$("locationButton").addEventListener("click", async () => {
  const q = $("locationInput").value.trim();
  if (!q) return showWeatherMessage("Enter a city and state (for example Garner, NC) or a 5-digit ZIP.", true);
  $("locationButton").disabled = true; showWeatherMessage("Looking up weather…");
  try { await applyLocation(q); await refresh(); }
  catch (error) { showWeatherMessage(error.message, true); }
  finally { $("locationButton").disabled = false; }
});
$("locationInput").addEventListener("keydown", e => { if (e.key === "Enter") $("locationButton").click(); });
$("locationClear").addEventListener("click", async () => {
  try { await api("/api/weather", { method: "DELETE" }); localStorage.removeItem(LOC_KEY); $("locationInput").value = ""; showWeatherMessage("Weather location removed."); await refresh(); }
  catch (error) { showWeatherMessage(error.message, true); }
});

async function renderValidation() {
  const box = $("validationBody");
  try {
    const response = await fetch("validation_results.json");
    if (!response.ok) throw new Error("missing");
    const v = await response.json();
    const sc = v.scenarios[0], sc2 = v.scenarios[1];
    const table = scenario => `<div class="table-wrap"><table><thead><tr><th>Detector</th><th>Finds +20%</th><th>Finds +40%</th><th>Finds +60%</th><th>False alarms on normal bills</th><th>Precision</th><th>F1</th></tr></thead><tbody>${scenario.results.map(r => { const b = r.by_magnitude; return `<tr${/Weather-adjusted/.test(r.detector) ? ' class="highlight-row"' : ""}><td>${escapeHtml(r.detector)}</td><td>${b[20].recall_percent}%</td><td>${b[40].recall_percent}%</td><td>${b[60].recall_percent}%</td><td>${b[0].false_alarm_percent_of_normal_bills}%</td><td>${r.overall.precision_percent}%</td><td>${r.overall.f1_percent}%</td></tr>`; }).join("")}</tbody></table></div>`;
    box.innerHTML = `<p class="subtext"><strong>Question:</strong> if extra electricity use is secretly added to some bills, does the detector find it, and how often does it cry wolf? <strong>Method:</strong> ${v.households_per_scenario} simulated households, ${v.periods_per_household} bills each, daily weather driving baseload + cooling + heating. ${escapeHtml(v.injected)} Tested ${escapeHtml(v.generated)}, seed ${v.seed}.</p>
      <h3 class="small-heading">${escapeHtml(sc.scenario)}</h3>${table(sc)}
      <div class="chart-wrap"><canvas id="validationChart"></canvas></div>
      <h3 class="small-heading">${escapeHtml(sc2.scenario)}</h3>${table(sc2)}
      <p class="subtext"><strong>Reading this:</strong> “Finds +40%” is the share of bills with 40% extra use that the detector flagged. “False alarms” is the share of normal bills it wrongly flagged. The app uses the weather-adjusted model when it has weather and the time-of-year model otherwise.</p>
      <p class="subtext"><strong>Gemini alone:</strong> ${v.gemini_alone?.skipped ? "not included in this run. " : ""}Run <code>node validation/run_validation.js --gemini 20</code> locally with your key to add a row for Gemini reading the raw bills without ENERGYWISE's weather model.</p>
      <h3 class="small-heading">Limitations</h3><ul class="plain-list">${v.limitations.map(l => `<li>${escapeHtml(l)}</li>`).join("")}</ul>`;
    drawChart("validationChart", { type: "bar", data: { labels: ["+20% extra use", "+40% extra use", "+60% extra use"], datasets: sc.results.map(r => ({ label: r.detector, data: [r.by_magnitude[20].recall_percent, r.by_magnitude[40].recall_percent, r.by_magnitude[60].recall_percent], borderWidth: 1 })) }, options: { ...commonOptions("% of unusual bills found"), scales: { y: { beginAtZero: true, max: 100, title: { display: true, text: "% of bills with extra use that were found" } } } } });
  } catch { box.innerHTML = '<p class="subtext">Test results are not available. Run <code>node validation/run_validation.js</code> to generate them.</p>'; }
}
$("validationBox").addEventListener("toggle", () => { Object.values(chartInstances).forEach(c => c.resize()); });
$("technicalDetails").addEventListener("toggle", () => { Object.values(chartInstances).forEach(c => c.resize()); });
renderValidation();

function activateTab(tabId) {
  document.querySelectorAll(".tab-button").forEach(button => button.classList.toggle("active", button.dataset.tab === tabId));
  document.querySelectorAll(".tab-panel").forEach(panel => panel.classList.toggle("active", panel.id === tabId));
  Object.values(chartInstances).forEach(chart => chart.resize());
  if (window.EnergyAI) window.EnergyAI.onTab(tabId);
}
document.querySelectorAll(".tab-button").forEach(button => button.addEventListener("click", () => activateTab(button.dataset.tab)));
document.addEventListener("click", e => { const g = e.target.closest("[data-gotab]"); if (g) { e.preventDefault(); activateTab(g.dataset.gotab); window.scrollTo({ top: 0, behavior: "smooth" }); } });
async function checkServer() {
  try { await api("/api/health"); $("connection").textContent = "Server connected"; }
  catch { $("connection").textContent = "Server unavailable"; }
}
$("importButton").addEventListener("click", async () => {
  const file = $("csvFile").files[0];
  if (!file) return showMessage("Choose your CSV file first.", true);
  try {
    const csv = await file.text();
    const result = await api("/api/import", { method: "POST", body: JSON.stringify({ csv }) });
    localStorage.setItem(CSV_KEY, csv);
    showMessage(result.message); await refresh();
  } catch (error) { showMessage(error.message, true); }
});
$("demoButton").addEventListener("click", async () => {
  try {
    const response = await fetch("demo_dataset.csv");
    if (!response.ok) throw new Error("Could not load the demonstration dataset.");
    const csv = await response.text();
    await api("/api/bills", { method: "DELETE" });
    const result = await api("/api/import", { method: "POST", body: JSON.stringify({ csv }) });
    localStorage.setItem(CSV_KEY, csv);
    await loadApplianceCsvFromUrl("demo_appliances.csv");
    showMessage("Loaded 12 months of synthetic demonstration bills and a synthetic appliance list. These are not real household data.");
    await refresh();
  } catch (error) { showMessage(error.message, true); }
});
$("sampleButton").addEventListener("click", async () => {
  try {
    const response = await fetch("sample_data/my_energy_data.csv");
    if (!response.ok) throw new Error("Could not load the project energy data.");
    const csv = await response.text();
    await api("/api/bills", { method: "DELETE" });
    await api("/api/import", { method: "POST", body: JSON.stringify({ csv }) });
    localStorage.setItem(CSV_KEY, csv);
    await loadApplianceCsvFromUrl("sample_data/my_appliance_data.csv");
    showMessage("Loaded the project's own billing history and appliance list.");
    await refresh();
  } catch (error) { showMessage(error.message, true); }
});
$("refreshButton").addEventListener("click", refresh);
$("clearButton").addEventListener("click", async () => {
  if (!confirm("Delete all billing and appliance records stored by ENERGYWISE on this computer?")) return;
  try { const result = await api("/api/bills", { method: "DELETE" }); localStorage.removeItem(CSV_KEY); await clearAppliances(); showMessage(result.message); location.reload(); }
  catch (error) { showMessage(error.message, true); }
});
async function initialize() {
  try {
    await checkServer();
    const savedCsv = localStorage.getItem(CSV_KEY);
    if (savedCsv) {
      await api("/api/restore", { method: "POST", body: JSON.stringify({ csv: savedCsv }) });
    }
    if (typeof restoreAppliances === "function") await restoreAppliances();
    await refresh();
  } catch (error) {
    showMessage(error.message, true);
  }
}
// Wait for appliances.js and ai.js (deferred) before starting.
window.addEventListener("load", initialize);
