'use strict';

// ChronoLedger Zero-CDN CSP-Hardened Webview Renderer
// Renders both the Full Editor Dashboard and Compact Activity Bar Sidebar View.

const crypto = require('node:crypto');
const { formatDuration, formatMoney } = require('./analytics');
const { escapeHtml } = require('./exporter');

const PALETTE = ['#10b981', '#06b6d4', '#f59e0b', '#8b5cf6', '#ec4899', '#3b82f6'];

function generateNonce() {
  return crypto.randomBytes(16).toString('base64');
}

function renderDailyBarSvg(dailySeries) {
  const days = dailySeries.slice(-14);
  const w = 680;
  const h = 190;
  const padL = 42;
  const padR = 14;
  const padT = 18;
  const padB = 30;
  const chartW = w - padL - padR;
  const chartH = h - padT - padB;
  const maxHrs = Math.max(2, ...days.map((d) => d.hours));
  const slot = chartW / Math.max(1, days.length);
  const barW = Math.max(14, Math.min(34, slot - 10));

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = Math.round(padT + chartH * (1 - ratio));
    const val = (maxHrs * ratio).toFixed(1);
    return `
      <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(148,163,184,0.16)" stroke-dasharray="${ratio === 0 ? '' : '3 3'}" />
      <text x="${padL - 8}" y="${y + 3}" text-anchor="end" font-size="10" fill="#94a3b8">${val}h</text>
    `;
  }).join('');

  const bars = days.map((d, idx) => {
    const barH = Math.round((d.hours / maxHrs) * chartH);
    const x = Math.round(padL + idx * slot + (slot - barW) / 2);
    const y = padT + (chartH - barH);
    const isLast = idx === days.length - 1;
    const fill = isLast ? 'url(#barGradActive)' : 'url(#barGrad)';
    return `
      <g class="bar-group">
        <title>${escapeHtml(d.date)}: ${formatDuration(d.durationSec)} (${d.hours.toFixed(2)}h)</title>
        <rect x="${x}" y="${Math.min(padT + chartH - 3, y)}" width="${barW}" height="${Math.max(3, barH)}" rx="5" fill="${fill}" />
        ${d.hours > 0 ? `<text x="${x + barW / 2}" y="${Math.max(12, y - 5)}" text-anchor="middle" font-size="9.5" font-weight="600" fill="${isLast ? '#34d399' : '#cbd5e1'}">${d.hours.toFixed(1)}</text>` : ''}
        <text x="${x + barW / 2}" y="${h - 10}" text-anchor="middle" font-size="9.5" fill="#94a3b8">${escapeHtml(d.date.slice(5))}</text>
      </g>
    `;
  }).join('');

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="barGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#06b6d4" stop-opacity="0.95" />
        <stop offset="100%" stop-color="#0f766e" stop-opacity="0.72" />
      </linearGradient>
      <linearGradient id="barGradActive" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#34d399" stop-opacity="1" />
        <stop offset="100%" stop-color="#059669" stop-opacity="0.85" />
      </linearGradient>
    </defs>
    ${gridLines}
    ${bars}
  </svg>`;
}

function renderHeatmapSvg(heatmap) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  let maxVal = 1;
  for (let d = 0; d < 7; d += 1) {
    for (let h = 0; h < 24; h += 1) {
      if (heatmap[d][h] > maxVal) maxVal = heatmap[d][h];
    }
  }
  const cellW = 19;
  const cellH = 16;
  const gap = 3;
  const padL = 34;
  const padT = 18;
  const width = padL + 24 * (cellW + gap) + 6;
  const height = padT + 7 * (cellH + gap) + 6;

  const hourLabels = [0, 3, 6, 9, 12, 15, 18, 21].map((hr) => {
    const x = padL + hr * (cellW + gap) + cellW / 2;
    return `<text x="${x}" y="12" text-anchor="middle" font-size="9" fill="#94a3b8">${String(hr).padStart(2, '0')}h</text>`;
  }).join('');

  let cells = '';
  for (let d = 0; d < 7; d += 1) {
    const y = padT + d * (cellH + gap);
    cells += `<text x="0" y="${y + 11}" font-size="9.5" fill="#94a3b8">${days[d]}</text>`;
    for (let h = 0; h < 24; h += 1) {
      const x = padL + h * (cellW + gap);
      const sec = heatmap[d][h];
      const intensity = sec > 0 ? Math.max(0.2, Math.min(1, sec / maxVal)) : 0;
      const fill = sec > 0 ? `rgba(16, 185, 129, ${intensity.toFixed(2)})` : 'rgba(148, 163, 184, 0.1)';
      cells += `<rect x="${x}" y="${y}" width="${cellW}" height="${cellH}" rx="3" fill="${fill}"><title>${days[d]} ${String(h).padStart(2, '0')}:00 — ${formatDuration(sec)}</title></rect>`;
    }
  }
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg">${hourLabels}${cells}</svg>`;
}

function renderLanguageBars(languages) {
  if (!languages.length) {
    return '<div class="empty-note">Start editing any file to populate language analytics.</div>';
  }
  return languages.slice(0, 6).map((lang, idx) => {
    const color = PALETTE[idx % PALETTE.length];
    const barW = Math.max(8, Math.round((Math.min(100, Math.max(3, lang.sharePct)) / 100) * 320));
    return `
      <div class="lang-row">
        <div class="lang-head">
          <span class="lang-name">
            <svg width="10" height="10" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4.5" fill="${color}" /></svg>
            ${escapeHtml(lang.language)}
          </span>
          <span class="lang-val">${escapeHtml(formatDuration(lang.durationSec))} · ${lang.sharePct}%</span>
        </div>
        <svg class="lang-bar-svg" viewBox="0 0 320 8" width="100%" height="8" preserveAspectRatio="none">
          <rect x="0" y="0" width="320" height="8" rx="4" fill="rgba(148,163,184,0.16)" />
          <rect x="0" y="0" width="${barW}" height="8" rx="4" fill="${color}" />
        </svg>
      </div>
    `;
  }).join('');
}

function renderDashboardHtml(report, entitlements, liveState = {}, options = {}) {
  const nonce = options.nonce || generateNonce();
  const isDemo = Boolean(options.isDemo);
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; img-src data:;`;

  const ranges = [
    { key: 'today', label: 'Today', pro: false },
    { key: '7d', label: '7D', pro: false },
    { key: '14d', label: '14D', pro: false },
    { key: '30d', label: '30D', pro: true },
    { key: '90d', label: '90D', pro: true },
    { key: 'all', label: 'All Time', pro: true }
  ];

  const rangeButtons = ranges.map((r) => {
    const locked = r.pro && !entitlements.isPro;
    const active = report.range === r.key ? 'active' : '';
    const lockTag = locked ? ' 🔒' : '';
    return `<button class="pill ${active} ${locked ? 'locked' : ''}" data-action="range" data-range="${r.key}">${r.label}${lockTag}</button>`;
  }).join('');

  const projectRows = report.projects.map((p) => `
    <tr>
      <td>
        <div class="cell-title">${escapeHtml(p.project)}</div>
        <div class="cell-sub">${escapeHtml(p.topLanguage)} · ${p.branchCount} branch · ${p.activeDays}d</div>
      </td>
      <td class="num">${escapeHtml(formatDuration(p.durationSec))}</td>
      <td class="num">${p.sharePct}%</td>
      <td>
        <input class="inline-input client-input" type="text" value="${escapeHtml(p.client || '')}" placeholder="Client name" data-project="${escapeHtml(p.project)}" />
      </td>
      <td class="num">
        <input class="inline-input rate-input" type="number" min="0" step="5" value="${p.hourlyRate}" data-project="${escapeHtml(p.project)}" />
      </td>
      <td class="num money">${escapeHtml(formatMoney(p.billableAmount, p.currency))}</td>
      <td class="num">
        <button class="mini-btn" data-action="saveMeta" data-project="${escapeHtml(p.project)}">Save</button>
      </td>
    </tr>
  `).join('') || `<tr><td colspan="7" class="empty-note">No coding activity recorded in this period yet. Start editing or click <b>Demo Preview</b> / <b>Import JSON Export</b>.</td></tr>`;

  const branchPills = report.branches.slice(0, 8).map((b) => `
    <div class="branch-item">
      <div class="branch-name"><code>${escapeHtml(b.branch)}</code> <span class="muted">${escapeHtml(b.project)}</span></div>
      <div class="branch-time">${escapeHtml(formatDuration(b.durationSec))}</div>
    </div>
  `).join('') || '<div class="empty-note">No Git branches recorded yet.</div>';

  const statusText = liveState.paused
    ? 'Paused'
    : (liveState.activeProject ? `${liveState.activeProject} · ${liveState.activeBranch || 'no-git'}` : 'Ready · Watching Active Editor');

  const proBadge = entitlements.isPro
    ? `<span class="badge badge-pro">PRO ${escapeHtml(String(entitlements.tier || 'solo').toUpperCase())} · ${escapeHtml(entitlements.licenseId || 'VERIFIED')}</span>`
    : `<button class="badge badge-upgrade" data-action="activatePro">Unlock Pro Lifetime ($15) 🔑</button>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>ChronoLedger — Local Time &amp; Billing Dashboard</title>
<style nonce="${nonce}">
  :root {
    --bg: #0b1120;
    --panel: #111a2e;
    --panel-2: #16223a;
    --border: rgba(148, 163, 184, 0.16);
    --text: #f1f5f9;
    --muted: #94a3b8;
    --emerald: #10b981;
    --cyan: #06b6d4;
    --amber: #f59e0b;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; padding: 20px 24px 36px; line-height: 1.45; }
  .wrap { max-width: 1320px; margin: 0 auto; }
  .topbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 18px; padding-bottom: 14px; border-bottom: 1px solid var(--border); }
  .brand-block { display: flex; align-items: center; gap: 12px; }
  .logo-dot { width: 34px; height: 34px; border-radius: 9px; background: linear-gradient(135deg, #10b981, #06b6d4); display: flex; align-items: center; justify-content: center; font-weight: 900; color: #04131c; font-size: 16px; }
  .brand-title { font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }
  .brand-sub { font-size: 12px; color: var(--muted); display: flex; align-items: center; gap: 8px; margin-top: 2px; }
  .live-dot { width: 8px; height: 8px; border-radius: 50%; background: ${liveState.paused ? '#f59e0b' : '#10b981'}; display: inline-block; }
  .top-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
  .badge { font-size: 11px; font-weight: 700; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--border); background: var(--panel); color: var(--text); }
  .badge-privacy { color: #34d399; border-color: rgba(16, 185, 129, 0.35); background: rgba(16, 185, 129, 0.08); }
  .badge-pro { color: #fde68a; border-color: rgba(245, 158, 11, 0.45); background: rgba(245, 158, 11, 0.12); }
  .badge-upgrade { cursor: pointer; color: #04131c; background: linear-gradient(135deg, #34d399, #06b6d4); border: none; }
  .badge-demo { color: #fbbf24; border-color: rgba(251, 191, 36, 0.45); background: rgba(251, 191, 36, 0.12); }
  .toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; margin-bottom: 18px; }
  .pills { display: flex; gap: 6px; flex-wrap: wrap; }
  .pill { background: var(--panel); color: var(--muted); border: 1px solid var(--border); padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; }
  .pill.active { background: rgba(16, 185, 129, 0.18); color: #34d399; border-color: rgba(16, 185, 129, 0.5); }
  .pill.locked { opacity: 0.78; }
  .btn-group { display: flex; flex-wrap: wrap; gap: 8px; }
  .btn { background: var(--panel-2); color: var(--text); border: 1px solid var(--border); padding: 7px 12px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; }
  .btn:hover { border-color: rgba(6, 182, 212, 0.6); }
  .btn-primary { background: #0f766e; border-color: #14b8a6; color: #f0fdfa; }
  .kpi-grid { display: grid; grid-template-columns: repeat(5, minmax(150px, 1fr)); gap: 12px; margin-bottom: 18px; }
  .kpi { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
  .kpi-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .kpi-val { font-size: 24px; font-weight: 800; letter-spacing: -0.02em; margin-top: 5px; font-variant-numeric: tabular-nums; }
  .kpi-sub { font-size: 11.5px; color: var(--muted); margin-top: 4px; }
  .kpi.emerald .kpi-val { color: #34d399; }
  .kpi.cyan .kpi-val { color: #22d3ee; }
  .kpi.amber .kpi-val { color: #fbbf24; }
  .grid-2 { display: grid; grid-template-columns: 1.6fr 1fr; gap: 16px; margin-bottom: 16px; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
  .card-title { font-size: 13px; font-weight: 700; letter-spacing: 0.02em; color: #e2e8f0; margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center; }
  .card-title span.hint { font-size: 11px; font-weight: 500; color: var(--muted); }
  .lang-row { margin-bottom: 12px; }
  .lang-head { display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 5px; }
  .lang-name { font-weight: 600; display: flex; align-items: center; gap: 7px; }
  .lang-bar-svg { display: block; border-radius: 99px; }
  .lang-val { color: var(--muted); font-variant-numeric: tabular-nums; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); padding: 8px 8px; border-bottom: 1px solid var(--border); }
  td { padding: 9px 8px; border-bottom: 1px solid rgba(148, 163, 184, 0.1); vertical-align: middle; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .money { color: #34d399; font-weight: 700; }
  .cell-title { font-weight: 700; color: #f8fafc; }
  .cell-sub { font-size: 11px; color: var(--muted); margin-top: 2px; }
  .inline-input { background: #0b1120; border: 1px solid var(--border); color: var(--text); border-radius: 6px; padding: 4px 7px; font-size: 12px; }
  .client-input { width: 132px; }
  .rate-input { width: 72px; text-align: right; }
  .mini-btn { background: rgba(6, 182, 212, 0.14); color: #22d3ee; border: 1px solid rgba(6, 182, 212, 0.35); border-radius: 6px; padding: 4px 9px; font-size: 11px; font-weight: 600; cursor: pointer; }
  .branch-list { display: flex; flex-direction: column; gap: 8px; }
  .branch-item { display: flex; justify-content: space-between; align-items: center; background: var(--panel-2); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; font-size: 12px; }
  .branch-name code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; color: #34d399; background: rgba(16, 185, 129, 0.12); padding: 2px 6px; border-radius: 4px; margin-right: 6px; }
  .muted { color: var(--muted); font-size: 11px; }
  .branch-time { font-weight: 700; font-variant-numeric: tabular-nums; }
  .empty-note { color: var(--muted); font-size: 12px; padding: 14px 4px; }
  .footer-note { margin-top: 16px; font-size: 11px; color: var(--muted); display: flex; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
  @media (max-width: 960px) {
    .kpi-grid { grid-template-columns: repeat(2, 1fr); }
    .grid-2 { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="wrap">
  <div class="topbar">
    <div class="brand-block">
      <div class="logo-dot">CL</div>
      <div>
        <div class="brand-title">ChronoLedger</div>
        <div class="brand-sub"><span class="live-dot"></span><span>${escapeHtml(statusText)}</span></div>
      </div>
    </div>
    <div class="top-actions">
      <span class="badge badge-privacy">100% Local · 0 Cloud Calls · 0 Daemon</span>
      ${isDemo ? '<span class="badge badge-demo">DEMO PREVIEW MODE</span>' : ''}
      ${proBadge}
    </div>
  </div>

  <div class="toolbar">
    <div class="pills">${rangeButtons}</div>
    <div class="btn-group">
      <button class="btn" data-action="togglePause">${liveState.paused ? '▶ Resume' : '⏸ Pause'}</button>
      <button class="btn" data-action="copyStandup">📋 Copy Standup</button>
      <button class="btn" data-action="importJsonExport">⬇ Import JSON Export</button>
      <button class="btn" data-action="estimateGit">⎇ Git Log Estimate</button>
      <button class="btn" data-action="toggleDemo">${isDemo ? '✕ Exit Demo' : '✨ Demo Preview'}</button>
      <button class="btn btn-primary" data-action="exportCsv">Export CSV${entitlements.isPro ? '' : ' 🔒'}</button>
      <button class="btn btn-primary" data-action="exportInvoice">Invoice HTML${entitlements.isPro ? '' : ' 🔒'}</button>
    </div>
  </div>

  <div class="kpi-grid">
    <div class="kpi emerald">
      <div class="kpi-label">Active Time (${escapeHtml(report.range.toUpperCase())})</div>
      <div class="kpi-val">${escapeHtml(formatDuration(report.summary.totalSec))}</div>
      <div class="kpi-sub">${report.summary.activeDayCount} active day(s) · avg ${escapeHtml(formatDuration(report.summary.avgDailySec))}/d</div>
    </div>
    <div class="kpi cyan">
      <div class="kpi-label">Today vs Goal</div>
      <div class="kpi-val">${escapeHtml(formatDuration(report.summary.todaySec))}</div>
      <div class="kpi-sub">${report.summary.todayGoalPct}% of ${Math.round(report.dailyGoalMinutes / 60 * 10) / 10}h daily target</div>
    </div>
    <div class="kpi amber">
      <div class="kpi-label">Billable Revenue</div>
      <div class="kpi-val">${escapeHtml(formatMoney(report.summary.totalBillableAmount, report.defaultCurrency))}</div>
      <div class="kpi-sub">${report.projects.filter((p) => p.hourlyRate > 0).length} priced project(s) · ${report.roundingMinutes || 'exact'}m round</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Deep Focus Ratio</div>
      <div class="kpi-val">${report.summary.deepFocusRatio}%</div>
      <div class="kpi-sub">${report.summary.focusBlocks} block(s) &ge;25m · max ${escapeHtml(formatDuration(report.summary.longestBlockSec))}</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Coding Streak</div>
      <div class="kpi-val">${report.summary.streakDays}d</div>
      <div class="kpi-sub">${report.summary.totalEdits.toLocaleString('en-US')} saves/edits · ${report.summary.entryCount} slices</div>
    </div>
  </div>

  <div class="grid-2">
    <div class="card">
      <div class="card-title">Daily Coding Hours <span class="hint">Idle-clamped · Sleep-safe · Local NDJSON</span></div>
      ${renderDailyBarSvg(report.dailySeries)}
    </div>
    <div class="card">
      <div class="card-title">Languages <span class="hint">Share of tracked period</span></div>
      ${renderLanguageBars(report.languages)}
    </div>
  </div>

  <div class="grid-2">
    <div class="card">
      <div class="card-title">Projects &amp; Freelance Hourly Billing <span class="hint">${entitlements.isPro ? 'Pro Billing Active' : 'Rates preview · Pro unlocks CSV/Invoice export'}</span></div>
      <table>
        <thead>
          <tr>
            <th>Project</th>
            <th class="num">Time</th>
            <th class="num">Share</th>
            <th>Client</th>
            <th class="num">Rate (${escapeHtml(report.defaultCurrency)}/h)</th>
            <th class="num">Billable</th>
            <th class="num">Action</th>
          </tr>
        </thead>
        <tbody>${projectRows}</tbody>
      </table>
    </div>
    <div class="card">
      <div class="card-title">Git Branches <span class="hint">Zero-spawn .git/HEAD detection</span></div>
      <div class="branch-list">${branchPills}</div>
    </div>
  </div>

  <div class="card">
    <div class="card-title">7×24 Productivity Activity Heatmap <span class="hint">Local hour of day vs weekday intensity</span></div>
    ${renderHeatmapSvg(report.heatmap)}
  </div>

  <div class="footer-note">
    <span>ChronoLedger v1.0.0 · Offline ES256 License Verification · Zero Telemetry</span>
    <span>Data stays 100% in local editor storage (sessions-YYYY-MM.jsonl)</span>
  </div>
</div>

<script nonce="${nonce}">
  (function () {
    const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
    function post(msg) {
      if (vscode) vscode.postMessage(msg);
    }
    document.addEventListener('click', function (ev) {
      const btn = ev.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.getAttribute('data-action');
      if (action === 'range') {
        post({ type: 'setRange', range: btn.getAttribute('data-range') });
      } else if (action === 'saveMeta') {
        const project = btn.getAttribute('data-project');
        const tr = btn.closest('tr');
        const clientEl = tr && tr.querySelector('.client-input');
        const rateEl = tr && tr.querySelector('.rate-input');
        post({
          type: 'updateProjectMeta',
          project,
          client: clientEl ? clientEl.value : '',
          hourlyRate: rateEl ? Number(rateEl.value || 0) : 0
        });
      } else {
        post({ type: action });
      }
    });
  })();
</script>
</body>
</html>`;
}

function renderSidebarHtml(report, entitlements, liveState = {}, options = {}) {
  const nonce = options.nonce || generateNonce();
  const csp = `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';`;
  const topProjects = report.projects.slice(0, 4).map((p) => `
    <div class="row">
      <span class="name">${escapeHtml(p.project)}</span>
      <span class="val">${escapeHtml(formatDuration(p.durationSec))}</span>
    </div>
  `).join('') || '<div class="muted">Start coding to track automatically.</div>';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style nonce="${nonce}">
  body { font-family: var(--vscode-font-family, sans-serif); color: var(--vscode-foreground, #e2e8f0); background: transparent; padding: 12px; font-size: 12.5px; }
  .hero { background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.35); border-radius: 10px; padding: 12px; margin-bottom: 12px; }
  .lbl { font-size: 10.5px; text-transform: uppercase; opacity: 0.75; letter-spacing: 0.05em; }
  .big { font-size: 24px; font-weight: 800; color: #34d399; margin-top: 2px; }
  .sub { font-size: 11px; opacity: 0.8; margin-top: 3px; }
  .sec { margin-bottom: 12px; }
  .sec-h { font-size: 11px; font-weight: 700; text-transform: uppercase; opacity: 0.7; margin-bottom: 6px; }
  .row { display: flex; justify-content: space-between; padding: 4px 0; border-bottom: 1px solid rgba(148,163,184,0.12); }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 145px; }
  .val { font-weight: 700; font-variant-numeric: tabular-nums; }
  .muted { opacity: 0.7; font-size: 11.5px; }
  button { width: 100%; margin-bottom: 7px; padding: 7px 10px; border-radius: 6px; border: 1px solid rgba(148,163,184,0.25); background: rgba(15,118,110,0.85); color: #fff; font-weight: 600; cursor: pointer; font-size: 12px; }
  button.sec-btn { background: transparent; color: inherit; }
</style>
</head>
<body>
  <div class="hero">
    <div class="lbl">Today · ${liveState.paused ? 'PAUSED' : '100% LOCAL'}</div>
    <div class="big">${escapeHtml(formatDuration(report.summary.todaySec))}</div>
    <div class="sub">7D: ${escapeHtml(formatDuration(report.summary.totalSec))} · Streak: ${report.summary.streakDays}d</div>
  </div>
  <div class="sec">
    <div class="sec-h">Top Projects (7D)</div>
    ${topProjects}
  </div>
  <button data-action="openDashboard">Open Full Dashboard</button>
  <button class="sec-btn" data-action="copyStandup">Copy Standup Markdown</button>
  <button class="sec-btn" data-action="togglePause">${liveState.paused ? 'Resume Tracking' : 'Pause Tracking'}</button>
  ${entitlements.isPro ? `<div class="muted" style="text-align:center;margin-top:6px;">Pro Active (${escapeHtml(entitlements.licenseId || 'Verified')})</div>` : `<button class="sec-btn" data-action="activatePro">Activate Pro Key ($15)</button>`}
<script nonce="${nonce}">
  (function () {
    const vscode = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;
    document.addEventListener('click', function (ev) {
      const btn = ev.target.closest('[data-action]');
      if (btn && vscode) vscode.postMessage({ type: btn.getAttribute('data-action') });
    });
  })();
</script>
</body>
</html>`;
}

module.exports = {
  generateNonce,
  renderDashboardHtml,
  renderSidebarHtml
};
