'use strict';

// ChronoLedger Analytics, Billing Engine & Data Importers
// Pure zero-dependency Node.js module.

const { dateKeyFromMs } = require('./tracker');

const CURRENCY_SYMBOLS = {
  USD: '$',
  CNY: '¥',
  EUR: '€',
  GBP: '£',
  JPY: '¥'
};

const RANGE_DAYS = {
  today: 1,
  '7d': 7,
  '14d': 14,
  '30d': 30,
  '90d': 90,
  '365d': 365,
  all: Infinity
};

function formatDuration(totalSec) {
  const sec = Math.max(0, Math.round(totalSec || 0));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${String(mins).padStart(2, '0')}m`;
  if (mins > 0) return `${mins}m`;
  return `${sec}s`;
}

function formatMoney(amount, currency = 'USD') {
  const sym = CURRENCY_SYMBOLS[currency] || '$';
  const val = Number.isFinite(amount) ? amount : 0;
  if (currency === 'JPY') return `${sym}${Math.round(val).toLocaleString('en-US')}`;
  return `${sym}${val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function applyRoundingHours(totalSec, roundingMinutes = 0) {
  const sec = Math.max(0, Number(totalSec) || 0);
  if (sec === 0) return 0;
  const mins = sec / 60;
  if (roundingMinutes === 15 || roundingMinutes === 30) {
    const roundedMins = Math.ceil(mins / roundingMinutes) * roundingMinutes;
    return roundedMins / 60;
  }
  return sec / 3600;
}

function resolveRangeStartMs(rangeKey, nowMs, maxHistoryDays = Infinity) {
  const reqDays = RANGE_DAYS[rangeKey] !== undefined ? RANGE_DAYS[rangeKey] : 14;
  const effectiveDays = Math.min(reqDays, maxHistoryDays);
  if (!Number.isFinite(effectiveDays)) return 0;
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (effectiveDays - 1));
  return d.getTime();
}

function buildDailyDateAxis(startMs, nowMs, entries) {
  let effectiveStart = startMs;
  if (!effectiveStart || effectiveStart <= 0) {
    if (entries.length > 0) {
      let minTs = nowMs;
      for (const e of entries) {
        const ts = e.startMs || e.endMs || nowMs;
        if (ts < minTs) minTs = ts;
      }
      const d = new Date(minTs);
      d.setHours(0, 0, 0, 0);
      effectiveStart = d.getTime();
    } else {
      const d = new Date(nowMs);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() - 13);
      effectiveStart = d.getTime();
    }
  }
  const end = new Date(nowMs);
  end.setHours(23, 59, 59, 999);
  const days = [];
  const cursor = new Date(effectiveStart);
  cursor.setHours(0, 0, 0, 0);
  let guard = 0;
  while (cursor.getTime() <= end.getTime() && guard < 400) {
    days.push(dateKeyFromMs(cursor.getTime()));
    cursor.setDate(cursor.getDate() + 1);
    guard += 1;
  }
  return days;
}

/**
 * Compute deep focus blocks (contiguous sessions with gap <= 15 min lasting >= 25 min)
 */
function computeFocusMetrics(entries) {
  if (!entries.length) {
    return { focusBlocks: 0, deepFocusSec: 0, deepFocusRatio: 0, longestBlockSec: 0 };
  }
  const sorted = [...entries].sort((a, b) => (a.startMs || 0) - (b.startMs || 0));
  const GAP_TOLERANCE_MS = 15 * 60 * 1000;
  const DEEP_THRESHOLD_SEC = 25 * 60;

  let curStart = sorted[0].startMs || 0;
  let curEnd = sorted[0].endMs || (curStart + sorted[0].durationSec * 1000);
  let curDur = sorted[0].durationSec;
  let totalSec = sorted[0].durationSec;

  let focusBlocks = 0;
  let deepFocusSec = 0;
  let longestBlockSec = 0;

  const finalizeBlock = () => {
    if (curDur > longestBlockSec) longestBlockSec = curDur;
    if (curDur >= DEEP_THRESHOLD_SEC) {
      focusBlocks += 1;
      deepFocusSec += curDur;
    }
  };

  for (let i = 1; i < sorted.length; i += 1) {
    const e = sorted[i];
    const s = e.startMs || 0;
    const en = e.endMs || (s + e.durationSec * 1000);
    totalSec += e.durationSec;

    if (s - curEnd <= GAP_TOLERANCE_MS) {
      curEnd = Math.max(curEnd, en);
      curDur += e.durationSec;
    } else {
      finalizeBlock();
      curStart = s;
      curEnd = en;
      curDur = e.durationSec;
    }
  }
  finalizeBlock();

  return {
    focusBlocks,
    deepFocusSec: Math.round(deepFocusSec),
    deepFocusRatio: totalSec > 0 ? Math.round((deepFocusSec / totalSec) * 100) : 0,
    longestBlockSec: Math.round(longestBlockSec)
  };
}

/**
 * Compute consecutive active coding day streak ending today or yesterday.
 */
function computeStreakDays(allEntries, nowMs) {
  const activeDates = new Set();
  for (const e of allEntries) {
    if (e.durationSec >= 60) {
      activeDates.add(dateKeyFromMs(e.startMs || e.endMs));
    }
  }
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  let streak = 0;
  const todayKey = dateKeyFromMs(d.getTime());
  if (!activeDates.has(todayKey)) {
    d.setDate(d.getDate() - 1);
  }
  while (activeDates.has(dateKeyFromMs(d.getTime())) && streak < 3650) {
    streak += 1;
    d.setDate(d.getDate() - 1);
  }
  return streak;
}

/**
 * Full deterministic aggregation for Dashboard, CSV, Invoice & Standup views.
 */
function aggregateLedger(allEntries, options = {}) {
  const nowMs = Number.isFinite(options.nowMs) ? options.nowMs : Date.now();
  const requestedRange = options.range || '14d';
  const maxHistoryDays = options.maxHistoryDays !== undefined ? options.maxHistoryDays : 14;
  const defaultCurrency = options.defaultCurrency || 'USD';
  const roundingMinutes = Number(options.roundingMinutes || 0);
  const dailyGoalMinutes = Math.max(15, Number(options.dailyGoalMinutes || 240));
  const projectSettings = (options.projectSettings && options.projectSettings.projects) || {};

  const reqDays = RANGE_DAYS[requestedRange] !== undefined ? RANGE_DAYS[requestedRange] : 14;
  const clampedToFree = reqDays > maxHistoryDays;
  const effectiveRange = clampedToFree ? '14d' : requestedRange;
  const rangeStartMs = resolveRangeStartMs(effectiveRange, nowMs, maxHistoryDays);

  const filtered = allEntries.filter((e) => {
    const ts = e.endMs || e.startMs || 0;
    return ts >= rangeStartMs && ts <= nowMs + 86400000;
  });

  const todayKey = dateKeyFromMs(nowMs);
  let totalSec = 0;
  let todaySec = 0;
  let totalEdits = 0;
  let totalLinesDelta = 0;

  const byProject = new Map();
  const byBranch = new Map();
  const byLanguage = new Map();
  const byDay = new Map();
  const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0));

  for (const e of filtered) {
    const sec = Math.max(0, Number(e.durationSec) || 0);
    if (sec <= 0) continue;
    const ts = e.startMs || e.endMs || nowMs;
    const dayKey = dateKeyFromMs(ts);
    const project = e.project || 'Untitled Workspace';
    const branch = e.branch || 'no-git';
    const lang = e.language || 'plaintext';

    totalSec += sec;
    if (dayKey === todayKey) todaySec += sec;
    totalEdits += Number(e.edits || 0);
    totalLinesDelta += Number(e.linesDelta || 0);

    // Project aggregation
    if (!byProject.has(project)) {
      byProject.set(project, {
        project,
        durationSec: 0,
        edits: 0,
        branches: new Set(),
        languages: new Map(),
        days: new Set()
      });
    }
    const pObj = byProject.get(project);
    pObj.durationSec += sec;
    pObj.edits += Number(e.edits || 0);
    pObj.branches.add(branch);
    pObj.days.add(dayKey);
    pObj.languages.set(lang, (pObj.languages.get(lang) || 0) + sec);

    // Project + Branch aggregation
    const pbKey = `${project}::${branch}`;
    if (!byBranch.has(pbKey)) {
      byBranch.set(pbKey, { project, branch, durationSec: 0, edits: 0 });
    }
    const bObj = byBranch.get(pbKey);
    bObj.durationSec += sec;
    bObj.edits += Number(e.edits || 0);

    // Language aggregation
    byLanguage.set(lang, (byLanguage.get(lang) || 0) + sec);

    // Daily aggregation
    if (!byDay.has(dayKey)) {
      byDay.set(dayKey, { date: dayKey, durationSec: 0, byProject: {} });
    }
    const dObj = byDay.get(dayKey);
    dObj.durationSec += sec;
    dObj.byProject[project] = (dObj.byProject[project] || 0) + sec;

    // 7x24 Heatmap (0 = Mon ... 6 = Sun)
    const dt = new Date(ts);
    const dow = (dt.getDay() + 6) % 7;
    const hour = dt.getHours();
    heatmap[dow][hour] += sec;
  }

  // Enrich projects with billing rates & totals
  let totalBillableSec = 0;
  let totalBillableAmount = 0;

  const projects = [...byProject.values()]
    .map((p) => {
      const meta = projectSettings[p.project] || {};
      const hourlyRate = Number(meta.hourlyRate || 0);
      const currency = meta.currency || defaultCurrency;
      const billable = meta.billable !== undefined ? Boolean(meta.billable) : true;
      const client = meta.client || '';
      const billableHours = billable ? applyRoundingHours(p.durationSec, roundingMinutes) : 0;
      const billableAmount = billable ? Math.round(billableHours * hourlyRate * 100) / 100 : 0;

      if (billable) {
        totalBillableSec += p.durationSec;
        if (currency === defaultCurrency || hourlyRate > 0) {
          totalBillableAmount += billableAmount;
        }
      }

      const topLangEntry = [...p.languages.entries()].sort((a, b) => b[1] - a[1])[0];
      return {
        project: p.project,
        durationSec: Math.round(p.durationSec),
        hours: Math.round((p.durationSec / 3600) * 100) / 100,
        billableHours: Math.round(billableHours * 100) / 100,
        edits: p.edits,
        branchCount: p.branches.size,
        activeDays: p.days.size,
        topLanguage: topLangEntry ? topLangEntry[0] : 'plaintext',
        hourlyRate,
        currency,
        billable,
        client,
        billableAmount,
        sharePct: totalSec > 0 ? Math.round((p.durationSec / totalSec) * 1000) / 10 : 0
      };
    })
    .sort((a, b) => b.durationSec - a.durationSec);

  const branches = [...byBranch.values()]
    .map((b) => ({
      ...b,
      durationSec: Math.round(b.durationSec),
      hours: Math.round((b.durationSec / 3600) * 100) / 100
    }))
    .sort((a, b) => b.durationSec - a.durationSec);

  const languages = [...byLanguage.entries()]
    .map(([language, durationSec]) => ({
      language,
      durationSec: Math.round(durationSec),
      hours: Math.round((durationSec / 3600) * 100) / 100,
      sharePct: totalSec > 0 ? Math.round((durationSec / totalSec) * 1000) / 10 : 0
    }))
    .sort((a, b) => b.durationSec - a.durationSec);

  const axis = buildDailyDateAxis(rangeStartMs, nowMs, filtered);
  const dailySeries = axis.map((date) => {
    const found = byDay.get(date);
    return {
      date,
      durationSec: found ? Math.round(found.durationSec) : 0,
      hours: found ? Math.round((found.durationSec / 3600) * 100) / 100 : 0,
      byProject: found ? found.byProject : {}
    };
  });

  const focus = computeFocusMetrics(filtered);
  const streakDays = computeStreakDays(allEntries, nowMs);
  const activeDayCount = dailySeries.filter((d) => d.durationSec > 0).length;
  const avgDailySec = activeDayCount > 0 ? Math.round(totalSec / activeDayCount) : 0;
  const dailyGoalPct = Math.min(100, Math.round((todaySec / (dailyGoalMinutes * 60)) * 100));

  return {
    range: effectiveRange,
    requestedRange,
    clampedToFree,
    generatedAt: new Date(nowMs).toISOString(),
    defaultCurrency,
    roundingMinutes,
    dailyGoalMinutes,
    summary: {
      totalSec: Math.round(totalSec),
      totalHours: Math.round((totalSec / 3600) * 100) / 100,
      todaySec: Math.round(todaySec),
      todayGoalPct: dailyGoalPct,
      avgDailySec,
      activeDayCount,
      streakDays,
      totalEdits,
      totalLinesDelta,
      entryCount: filtered.length,
      totalLedgerCount: allEntries.length,
      totalBillableSec: Math.round(totalBillableSec),
      totalBillableAmount: Math.round(totalBillableAmount * 100) / 100,
      focusBlocks: focus.focusBlocks,
      deepFocusSec: focus.deepFocusSec,
      deepFocusRatio: focus.deepFocusRatio,
      longestBlockSec: focus.longestBlockSec
    },
    projects,
    branches,
    languages,
    dailySeries,
    heatmap
  };
}

/**
 * Parse a standard coding time-tracker JSON data export into ChronoLedger entries.
 * Supports:
 *  1) Daily summary export format `{ days: [ { date, projects: [{ name, grand_total, branches, languages }] } ] }`
 *  2) Flat heartbeats export `[ { time, project, language, entity, branch } ]` or `{ data: [...] }`
 */
function parseJsonTimeExport(rawJson) {
  const data = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  const imported = [];

  if (data && Array.isArray(data.days)) {
    for (const day of data.days) {
      const dateStr = day.date || (day.range && day.range.date);
      if (!dateStr) continue;
      const baseMs = Date.parse(`${dateStr}T09:00:00Z`);
      if (Number.isNaN(baseMs)) continue;

      if (Array.isArray(day.projects) && day.projects.length > 0) {
        let cursorMs = baseMs;
        for (const proj of day.projects) {
          const name = proj.name || 'Imported Project';
          const sec = Number(
            (proj.grand_total && proj.grand_total.total_seconds) ||
            proj.total_seconds ||
            0
          );
          if (sec <= 0) continue;
          const topLang = (Array.isArray(proj.languages) && proj.languages[0] && proj.languages[0].name)
            ? String(proj.languages[0].name).toLowerCase()
            : 'plaintext';
          const topBranch = (Array.isArray(proj.branches) && proj.branches[0] && proj.branches[0].name)
            ? String(proj.branches[0].name)
            : 'main';
          imported.push({
            startMs: cursorMs,
            endMs: cursorMs + Math.round(sec * 1000),
            durationSec: Math.round(sec * 10) / 10,
            project: name,
            branch: topBranch,
            language: topLang,
            file: 'imported-json-day',
            edits: 0,
            linesDelta: 0,
            source: 'json-import'
          });
          cursorMs += Math.round(sec * 1000);
        }
      } else if (day.grand_total && day.grand_total.total_seconds > 0) {
        const sec = Number(day.grand_total.total_seconds);
        imported.push({
          startMs: baseMs,
          endMs: baseMs + Math.round(sec * 1000),
          durationSec: Math.round(sec * 10) / 10,
          project: 'Imported Workspace',
          branch: 'main',
          language: 'plaintext',
          file: 'imported-json-day',
          edits: 0,
          linesDelta: 0,
          source: 'json-import'
        });
      }
    }
    return imported;
  }

  const beats = Array.isArray(data) ? data : (data && Array.isArray(data.data) ? data.data : []);
  if (beats.length > 0) {
    const sorted = beats
      .filter((b) => b && Number.isFinite(Number(b.time)))
      .sort((a, b) => Number(a.time) - Number(b.time));
    for (let i = 0; i < sorted.length; i += 1) {
      const cur = sorted[i];
      const next = sorted[i + 1];
      const curMs = Math.round(Number(cur.time) * 1000);
      let durSec = 60;
      if (next) {
        const gapSec = Number(next.time) - Number(cur.time);
        if (gapSec > 0 && gapSec <= 900) {
          durSec = Math.min(gapSec, 120);
        }
      }
      imported.push({
        startMs: curMs,
        endMs: curMs + Math.round(durSec * 1000),
        durationSec: Math.round(durSec * 10) / 10,
        project: cur.project || 'Imported Project',
        branch: cur.branch || 'main',
        language: String(cur.language || 'plaintext').toLowerCase(),
        file: cur.entity || 'imported-heartbeat',
        edits: cur.is_write ? 1 : 0,
        linesDelta: 0,
        source: 'json-import'
      });
    }
  }
  return imported;
}

/**
 * Estimate coding sessions from git commit unix timestamps (seconds).
 * Standard clustering heuristic: commits <= 45 min apart belong to one session;
 * each session includes a 25 min pre-commit lead-in.
 */
function estimateSessionsFromGitCommits(commitTimestampsSec, projectName, branchName = 'main') {
  const sorted = [...(commitTimestampsSec || [])]
    .map((t) => Number(t))
    .filter((t) => Number.isFinite(t) && t > 0)
    .sort((a, b) => a - b);

  if (sorted.length === 0) return [];
  const MAX_GAP_SEC = 45 * 60;
  const LEAD_IN_SEC = 25 * 60;
  const sessions = [];

  let clusterStart = sorted[0];
  let clusterEnd = sorted[0];
  let commitCount = 1;

  const pushCluster = () => {
    const durSec = Math.max(LEAD_IN_SEC, (clusterEnd - clusterStart) + LEAD_IN_SEC);
    const startMs = (clusterStart - LEAD_IN_SEC) * 1000;
    sessions.push({
      startMs,
      endMs: startMs + durSec * 1000,
      durationSec: durSec,
      project: projectName || 'Git Repository',
      branch: branchName || 'main',
      language: 'git-estimate',
      file: `${commitCount} commits`,
      edits: commitCount,
      linesDelta: 0,
      source: 'git-estimate'
    });
  };

  for (let i = 1; i < sorted.length; i += 1) {
    if (sorted[i] - clusterEnd <= MAX_GAP_SEC) {
      clusterEnd = sorted[i];
      commitCount += 1;
    } else {
      pushCluster();
      clusterStart = sorted[i];
      clusterEnd = sorted[i];
      commitCount = 1;
    }
  }
  pushCluster();
  return sessions;
}

/**
 * Generate a realistic 21-day demo dataset for previewing all charts & billing features.
 */
function generateDemoDataset(nowMs = Date.now()) {
  const entries = [];
  const projects = [
    { project: 'acme-payments-api', branch: 'feat/stripe-webhooks', language: 'typescript', file: 'src/webhooks/stripe.ts', rate: 110, client: 'Acme FinTech Inc.' },
    { project: 'acme-payments-api', branch: 'fix/idempotency-lock', language: 'typescript', file: 'src/ledger/lock.ts', rate: 110, client: 'Acme FinTech Inc.' },
    { project: 'nova-analytics-ui', branch: 'main', language: 'tsx', file: 'components/MetricsGrid.tsx', rate: 95, client: 'Nova SaaS Studio' },
    { project: 'nova-analytics-ui', branch: 'feat/csv-export', language: 'css', file: 'styles/dashboard.css', rate: 95, client: 'Nova SaaS Studio' },
    { project: 'rust-etl-worker', branch: 'perf/zero-copy', language: 'rust', file: 'src/stream_parser.rs', rate: 125, client: 'Helios Data Labs' },
    { project: 'infra-terraform', branch: 'chore/vpc-peering', language: 'hcl', file: 'modules/network/main.tf', rate: 125, client: 'Helios Data Labs' }
  ];

  // Deterministic pseudo-random helper so previews and tests are reproducible
  let seed = 20261226;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const baseDay = new Date(nowMs);
  baseDay.setHours(0, 0, 0, 0);

  for (let dayOffset = 20; dayOffset >= 0; dayOffset -= 1) {
    const dayDate = new Date(baseDay.getTime() - dayOffset * 86400000);
    const dow = dayDate.getDay();
    // Lighter coding on Sundays
    const sessionBlocks = dow === 0 ? 1 : (dow === 6 ? 2 : 3 + Math.floor(rand() * 2));
    let hourCursor = 9 + Math.floor(rand() * 2);

    for (let b = 0; b < sessionBlocks; b += 1) {
      const tpl = projects[Math.floor(rand() * projects.length)];
      const mins = 35 + Math.floor(rand() * 55);
      const startMs = new Date(dayDate.getFullYear(), dayDate.getMonth(), dayDate.getDate(), hourCursor, Math.floor(rand() * 20), 0).getTime();
      const clampedStart = Math.min(startMs, nowMs - 120000);
      const durSec = mins * 60;
      entries.push({
        startMs: clampedStart,
        endMs: clampedStart + durSec * 1000,
        durationSec: durSec,
        project: tpl.project,
        branch: tpl.branch,
        language: tpl.language,
        file: tpl.file,
        edits: 12 + Math.floor(rand() * 35),
        linesDelta: 40 + Math.floor(rand() * 140),
        source: 'demo'
      });
      hourCursor = Math.min(21, hourCursor + 2 + Math.floor(rand() * 2));
    }
  }

  const demoProjectSettings = {
    projects: {
      'acme-payments-api': { hourlyRate: 110, currency: 'USD', billable: true, client: 'Acme FinTech Inc.' },
      'nova-analytics-ui': { hourlyRate: 95, currency: 'USD', billable: true, client: 'Nova SaaS Studio' },
      'rust-etl-worker': { hourlyRate: 125, currency: 'USD', billable: true, client: 'Helios Data Labs' },
      'infra-terraform': { hourlyRate: 125, currency: 'USD', billable: true, client: 'Helios Data Labs' }
    },
    invoiceProfile: {
      providerName: 'Alex Chen · Independent Systems Engineer',
      providerEmail: 'billing@chronoledger-demo.local',
      taxRatePct: 0,
      paymentTerms: 'Net 15',
      notes: 'Verified local IDE session ledger exported offline via ChronoLedger.'
    }
  };

  return { entries, projectSettings: demoProjectSettings };
}

module.exports = {
  CURRENCY_SYMBOLS,
  RANGE_DAYS,
  formatDuration,
  formatMoney,
  applyRoundingHours,
  resolveRangeStartMs,
  computeFocusMetrics,
  computeStreakDays,
  aggregateLedger,
  parseJsonTimeExport,
  estimateSessionsFromGitCommits,
  generateDemoDataset
};
