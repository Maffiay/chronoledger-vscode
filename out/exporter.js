'use strict';

// ChronoLedger Offline Exporters:
//  1) Formula-safe RFC-4180 CSV Timesheet (CWE-1236 hardened)
//  2) Print-Ready Standalone HTML Client Invoice & Timesheet Report (XSS hardened, 0 CDN)
//  3) Markdown Standup / Client Progress Summary

const { formatDuration, formatMoney } = require('./analytics');

function escapeHtml(val) {
  return String(val === undefined || val === null ? '' : val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * RFC-4180 CSV cell escaping + CWE-1236 Excel/Sheets formula injection neutralization.
 */
function csvCell(val) {
  let str = String(val === undefined || val === null ? '' : val);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function buildTimesheetCsv(report, entries = []) {
  const header = [
    'Project',
    'Client',
    'Top Language',
    'Branches',
    'Active Days',
    'Tracked Hours',
    'Billable Hours',
    'Billable',
    'Hourly Rate',
    'Currency',
    'Billable Amount'
  ];

  const rows = [header.map(csvCell).join(',')];
  for (const p of report.projects) {
    rows.push([
      p.project,
      p.client || '',
      p.topLanguage,
      p.branchCount,
      p.activeDays,
      p.hours.toFixed(2),
      p.billableHours.toFixed(2),
      p.billable ? 'Yes' : 'No',
      p.hourlyRate.toFixed(2),
      p.currency,
      p.billableAmount.toFixed(2)
    ].map(csvCell).join(','));
  }

  // Append branch detail section
  rows.push('');
  rows.push(['Branch Breakdown', 'Project', 'Git Branch', 'Tracked Hours', 'Duration', 'Edits'].map(csvCell).join(','));
  for (const b of report.branches) {
    rows.push([
      'BRANCH',
      b.project,
      b.branch,
      b.hours.toFixed(2),
      formatDuration(b.durationSec),
      b.edits
    ].map(csvCell).join(','));
  }

  if (entries.length > 0) {
    rows.push('');
    rows.push(['Daily Totals', 'Date', 'Tracked Hours', 'Duration'].map(csvCell).join(','));
    for (const d of report.dailySeries) {
      if (d.durationSec <= 0) continue;
      rows.push(['DAY', d.date, d.hours.toFixed(2), formatDuration(d.durationSec)].map(csvCell).join(','));
    }
  }

  return `${rows.join('\r\n')}\r\n`;
}

function buildDailySvgChart(dailySeries) {
  const visible = dailySeries.slice(-14);
  const width = 680;
  const height = 140;
  const padL = 36;
  const padB = 24;
  const padT = 12;
  const chartW = width - padL - 12;
  const chartH = height - padB - padT;
  const maxHrs = Math.max(1, ...visible.map((d) => d.hours));
  const barSlot = chartW / Math.max(1, visible.length);
  const barW = Math.max(12, Math.min(34, barSlot - 8));

  const bars = visible.map((d, i) => {
    const h = Math.round((d.hours / maxHrs) * chartH);
    const x = Math.round(padL + i * barSlot + (barSlot - barW) / 2);
    const y = padT + (chartH - h);
    const label = d.date.slice(5);
    return `
      <rect x="${x}" y="${y}" width="${barW}" height="${Math.max(2, h)}" rx="4" fill="#0f766e" />
      <text x="${x + barW / 2}" y="${height - 7}" text-anchor="middle" font-size="9" fill="#475569">${escapeHtml(label)}</text>
      ${d.hours > 0 ? `<text x="${x + barW / 2}" y="${Math.max(10, y - 4)}" text-anchor="middle" font-size="9" fill="#0f172a" font-weight="600">${d.hours.toFixed(1)}h</text>` : ''}
    `;
  }).join('');

  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Daily Tracked Hours">
    <line x1="${padL}" y1="${padT + chartH}" x2="${width - 12}" y2="${padT + chartH}" stroke="#cbd5e1" stroke-width="1" />
    <text x="${padL - 6}" y="${padT + 8}" text-anchor="end" font-size="9" fill="#64748b">${maxHrs.toFixed(1)}h</text>
    <text x="${padL - 6}" y="${padT + chartH}" text-anchor="end" font-size="9" fill="#64748b">0h</text>
    ${bars}
  </svg>`;
}

function buildClientInvoiceHtml(report, invoiceProfile = {}, options = {}) {
  const nowDate = options.invoiceDate || report.generatedAt.slice(0, 10);
  const invoiceNumber = options.invoiceNumber || `CL-${nowDate.replace(/-/g, '')}-01`;
  const clientFilter = options.clientFilter || '';
  const providerName = invoiceProfile.providerName || 'Independent Software Engineer';
  const providerEmail = invoiceProfile.providerEmail || '';
  const taxRatePct = Math.max(0, Number(invoiceProfile.taxRatePct || 0));
  const paymentTerms = invoiceProfile.paymentTerms || 'Net 15';
  const notes = invoiceProfile.notes || 'Verified local IDE session ledger exported offline via ChronoLedger.';
  const currency = report.defaultCurrency || 'USD';

  const billableProjects = report.projects.filter((p) => {
    if (!p.billable) return false;
    if (clientFilter && p.client !== clientFilter) return false;
    return true;
  });

  const subtotal = billableProjects.reduce((acc, p) => acc + p.billableAmount, 0);
  const taxAmount = Math.round(subtotal * (taxRatePct / 100) * 100) / 100;
  const grandTotal = Math.round((subtotal + taxAmount) * 100) / 100;
  const totalBillableHours = billableProjects.reduce((acc, p) => acc + p.billableHours, 0);

  const clientTitle = clientFilter || (billableProjects.length === 1 && billableProjects[0].client) || 'Client Engineering Services';
  const periodStart = report.dailySeries.length ? report.dailySeries[0].date : nowDate;
  const periodEnd = report.dailySeries.length ? report.dailySeries[report.dailySeries.length - 1].date : nowDate;

  const projectRows = billableProjects.map((p) => `
    <tr>
      <td>
        <div class="proj-name">${escapeHtml(p.project)}</div>
        <div class="proj-sub">${escapeHtml(p.client || 'Direct')} · ${escapeHtml(p.topLanguage)} · ${p.branchCount} branch(es) · ${p.activeDays} active day(s)</div>
      </td>
      <td class="num">${p.hours.toFixed(2)}h</td>
      <td class="num">${p.billableHours.toFixed(2)}h</td>
      <td class="num">${escapeHtml(formatMoney(p.hourlyRate, p.currency))}/hr</td>
      <td class="num strong">${escapeHtml(formatMoney(p.billableAmount, p.currency))}</td>
    </tr>
  `).join('') || `<tr><td colspan="5" style="text-align:center;color:#64748b;padding:24px;">No billable projects recorded in this range.</td></tr>`;

  const branchRows = report.branches.slice(0, 12).map((b) => `
    <tr>
      <td>${escapeHtml(b.project)}</td>
      <td><code>${escapeHtml(b.branch)}</code></td>
      <td class="num">${b.hours.toFixed(2)}h</td>
      <td class="num">${escapeHtml(formatDuration(b.durationSec))}</td>
    </tr>
  `).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>Timesheet &amp; Invoice ${escapeHtml(invoiceNumber)} — ChronoLedger</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #f1f5f9; color: #0f172a; padding: 28px; line-height: 1.5; }
  .sheet { max-width: 820px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 36px 40px; box-shadow: 0 12px 32px rgba(15, 23, 42, 0.08); }
  .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 20px; margin-bottom: 24px; }
  .brand { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; color: #0f172a; }
  .brand span { color: #0f766e; }
  .meta { text-align: right; font-size: 13px; color: #475569; }
  .meta .inv-no { font-size: 16px; font-weight: 700; color: #0f172a; }
  .parties { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 16px; margin-bottom: 24px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 14px 16px; font-size: 13px; }
  .parties h4 { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #64748b; margin-bottom: 4px; }
  .kpi-row { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
  .kpi { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px 14px; }
  .kpi .k-lbl { font-size: 11px; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
  .kpi .k-val { font-size: 20px; font-weight: 800; color: #0f172a; margin-top: 2px; }
  .kpi.accent { background: #f0fdfa; border-color: #99f6e4; }
  .kpi.accent .k-val { color: #0f766e; }
  h3 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.06em; color: #334155; margin: 22px 0 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: #64748b; border-bottom: 1px solid #cbd5e1; padding: 8px 10px; }
  td { border-bottom: 1px solid #e2e8f0; padding: 10px; vertical-align: top; }
  .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .strong { font-weight: 700; color: #0f172a; }
  .proj-name { font-weight: 700; color: #0f172a; }
  .proj-sub { font-size: 11px; color: #64748b; margin-top: 2px; }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12px; background: #f1f5f9; padding: 2px 6px; border-radius: 4px; color: #0f766e; }
  .totals { margin-top: 18px; margin-left: auto; width: 290px; font-size: 13px; }
  .totals .row { display: flex; justify-content: space-between; padding: 6px 0; border-bottom: 1px solid #e2e8f0; }
  .totals .row.grand { font-size: 16px; font-weight: 800; color: #0f766e; border-top: 2px solid #0f172a; border-bottom: none; padding-top: 10px; }
  .chart-box { border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; background: #ffffff; }
  .footer { margin-top: 26px; padding-top: 14px; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b; display: flex; justify-content: space-between; }
  @media print {
    body { background: #ffffff; padding: 0; }
    .sheet { box-shadow: none; border: none; padding: 18px 24px; max-width: 100%; }
  }
</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div>
        <div class="brand">Chrono<span>Ledger</span> · Timesheet &amp; Invoice</div>
        <div style="font-size:12px;color:#64748b;margin-top:4px;">100% Local Verified Engineering Worklog</div>
      </div>
      <div class="meta">
        <div class="inv-no">${escapeHtml(invoiceNumber)}</div>
        <div>Issued: ${escapeHtml(nowDate)}</div>
        <div>Terms: ${escapeHtml(paymentTerms)}</div>
      </div>
    </div>

    <div class="parties">
      <div>
        <h4>Prepared By</h4>
        <div class="strong">${escapeHtml(providerName)}</div>
        ${providerEmail ? `<div>${escapeHtml(providerEmail)}</div>` : ''}
      </div>
      <div>
        <h4>Bill To</h4>
        <div class="strong">${escapeHtml(clientTitle)}</div>
        <div>Rounding: ${report.roundingMinutes > 0 ? `${report.roundingMinutes}m increments` : 'Exact minutes'}</div>
      </div>
      <div>
        <h4>Billing Period</h4>
        <div class="strong">${escapeHtml(periodStart)} → ${escapeHtml(periodEnd)}</div>
        <div>Range: ${escapeHtml(report.range.toUpperCase())}</div>
      </div>
    </div>

    <div class="kpi-row">
      <div class="kpi">
        <div class="k-lbl">Tracked Time</div>
        <div class="k-val">${escapeHtml(formatDuration(report.summary.totalSec))}</div>
      </div>
      <div class="kpi">
        <div class="k-lbl">Billable Hours</div>
        <div class="k-val">${totalBillableHours.toFixed(2)}h</div>
      </div>
      <div class="kpi">
        <div class="k-lbl">Deep Focus Ratio</div>
        <div class="k-val">${report.summary.deepFocusRatio}%</div>
      </div>
      <div class="kpi accent">
        <div class="k-lbl">Amount Due</div>
        <div class="k-val">${escapeHtml(formatMoney(grandTotal, currency))}</div>
      </div>
    </div>

    <h3>Itemized Project Ledger</h3>
    <table>
      <thead>
        <tr>
          <th>Project &amp; Scope</th>
          <th class="num">Tracked</th>
          <th class="num">Billable</th>
          <th class="num">Rate</th>
          <th class="num">Subtotal</th>
        </tr>
      </thead>
      <tbody>${projectRows}</tbody>
    </table>

    <div class="totals">
      <div class="row"><span>Subtotal</span><span>${escapeHtml(formatMoney(subtotal, currency))}</span></div>
      <div class="row"><span>Tax (${taxRatePct.toFixed(1)}%)</span><span>${escapeHtml(formatMoney(taxAmount, currency))}</span></div>
      <div class="row grand"><span>Total Due (${escapeHtml(currency)})</span><span>${escapeHtml(formatMoney(grandTotal, currency))}</span></div>
    </div>

    <h3>Daily Tracked Activity</h3>
    <div class="chart-box">
      ${buildDailySvgChart(report.dailySeries)}
    </div>

    <h3>Git Branch Verification Appendix</h3>
    <table>
      <thead>
        <tr><th>Project</th><th>Git Branch</th><th class="num">Hours</th><th class="num">Duration</th></tr>
      </thead>
      <tbody>${branchRows}</tbody>
    </table>

    <div class="footer">
      <span>${escapeHtml(notes)}</span>
      <span>Offline Export · Zero Cloud Storage</span>
    </div>
  </div>
</body>
</html>`;
}

function buildMarkdownStandup(report) {
  const topProjects = report.projects.slice(0, 5);
  const topBranches = report.branches.slice(0, 5);
  const lines = [
    `### Engineering Worklog (${report.range.toUpperCase()} · Generated ${report.generatedAt.slice(0, 10)})`,
    `- **Total Active Time**: ${formatDuration(report.summary.totalSec)} (${report.summary.totalHours.toFixed(2)}h) across ${report.summary.activeDayCount} active day(s)`,
    `- **Today**: ${formatDuration(report.summary.todaySec)} | **Streak**: ${report.summary.streakDays}d | **Deep Focus**: ${report.summary.deepFocusRatio}% (${report.summary.focusBlocks} blocks >= 25m)`,
    '',
    '**By Project:**'
  ];
  for (const p of topProjects) {
    const rateNote = p.hourlyRate > 0 ? ` — ${formatMoney(p.billableAmount, p.currency)}` : '';
    lines.push(`- \`${p.project}\`: **${formatDuration(p.durationSec)}** (${p.sharePct}%, ${p.topLanguage}${rateNote})`);
  }
  if (topBranches.length > 0) {
    lines.push('', '**Active Git Branches:**');
    for (const b of topBranches) {
      lines.push(`- \`${b.project}\` / \`${b.branch}\`: ${formatDuration(b.durationSec)}`);
    }
  }
  return `${lines.join('\n')}\n`;
}

module.exports = {
  escapeHtml,
  csvCell,
  buildTimesheetCsv,
  buildClientInvoiceHtml,
  buildMarkdownStandup
};
