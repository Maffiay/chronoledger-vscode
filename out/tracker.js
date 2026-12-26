'use strict';

// ChronoLedger Core Heartbeat & Local NDJSON Ledger Engine
// Zero dependencies, zero background daemon, zero network calls.
// Features:
//  - Smart idle auto-pause & laptop sleep / lid-close clock-jump clamping
//  - Zero-spawn .git/HEAD branch detection (supports normal repos & git worktrees)
//  - Atomic monthly NDJSON append storage (sessions-YYYY-MM.jsonl) + metadata JSON

const fs = require('node:fs');
const path = require('node:path');

const MAX_HEARTBEAT_SLICE_SEC = 120; // Cap single interval to prevent sleep/suspend phantom spikes
const FLUSH_INTERVAL_SEC = 30;       // Persist active slice every 30s of accumulated work

/**
 * Safely resolve current Git branch without spawning child processes.
 * Supports standard `.git/HEAD` directories and Git worktree `.git` pointer files.
 */
function detectGitBranch(workspaceRoot) {
  if (!workspaceRoot || typeof workspaceRoot !== 'string') return 'no-git';
  try {
    let dir = path.resolve(workspaceRoot);
    for (let depth = 0; depth < 6; depth += 1) {
      const dotGit = path.join(dir, '.git');
      if (fs.existsSync(dotGit)) {
        const stat = fs.statSync(dotGit);
        let gitDir = dotGit;
        if (stat.isFile()) {
          // Worktree or submodule: `.git` contains `gitdir: <path>`
          const ptr = fs.readFileSync(dotGit, 'utf8').trim();
          const m = /^gitdir:\s*(.+)$/i.exec(ptr);
          if (m && m[1]) {
            gitDir = path.isAbsolute(m[1].trim())
              ? m[1].trim()
              : path.resolve(dir, m[1].trim());
          }
        }
        const headPath = path.join(gitDir, 'HEAD');
        if (fs.existsSync(headPath)) {
          const head = fs.readFileSync(headPath, 'utf8').trim();
          if (head.startsWith('ref:')) {
            const ref = head.slice(4).trim();
            return ref.replace(/^refs\/heads\//, '') || 'HEAD';
          }
          return head.slice(0, 8) || 'detached';
        }
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    // Ignore permission or transient filesystem errors
  }
  return 'no-git';
}

function monthKeyFromMs(tsMs) {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function dateKeyFromMs(tsMs) {
  const d = new Date(tsMs);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

class LocalLedgerStore {
  constructor(storageDir) {
    this.storageDir = storageDir;
    this.ledgerDir = path.join(storageDir, 'ledger');
    this.metaPath = path.join(storageDir, 'project-settings.json');
    fs.mkdirSync(this.ledgerDir, { recursive: true });
  }

  getMonthFile(monthKey) {
    const safe = String(monthKey).replace(/[^0-9-]/g, '');
    return path.join(this.ledgerDir, `sessions-${safe}.jsonl`);
  }

  appendEntry(entry) {
    if (!entry || !Number.isFinite(entry.durationSec) || entry.durationSec <= 0) return;
    const monthKey = monthKeyFromMs(entry.endMs || entry.startMs || Date.now());
    const filePath = this.getMonthFile(monthKey);
    const line = `${JSON.stringify(entry)}\n`;
    fs.appendFileSync(filePath, line, 'utf8');
  }

  appendEntries(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return 0;
    const byMonth = new Map();
    let count = 0;
    for (const entry of entries) {
      if (!entry || !Number.isFinite(entry.durationSec) || entry.durationSec <= 0) continue;
      const mk = monthKeyFromMs(entry.endMs || entry.startMs || Date.now());
      if (!byMonth.has(mk)) byMonth.set(mk, []);
      byMonth.get(mk).push(JSON.stringify(entry));
      count += 1;
    }
    for (const [mk, lines] of byMonth.entries()) {
      fs.appendFileSync(this.getMonthFile(mk), `${lines.join('\n')}\n`, 'utf8');
    }
    return count;
  }

  readAllEntries(sinceMs = 0) {
    if (!fs.existsSync(this.ledgerDir)) return [];
    const files = fs.readdirSync(this.ledgerDir)
      .filter((f) => /^sessions-\d{4}-\d{2}\.jsonl$/.test(f))
      .sort();

    const minMonth = sinceMs > 0 ? monthKeyFromMs(sinceMs) : null;
    const entries = [];

    for (const file of files) {
      if (minMonth) {
        const fileMonth = file.slice('sessions-'.length, 'sessions-'.length + 7);
        if (fileMonth < minMonth) continue;
      }
      const fullPath = path.join(this.ledgerDir, file);
      let raw;
      try {
        raw = fs.readFileSync(fullPath, 'utf8');
      } catch {
        continue;
      }
      const lines = raw.split(/\r?\n/);
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const obj = JSON.parse(line);
          if (!obj || typeof obj !== 'object') continue;
          if (!Number.isFinite(obj.durationSec) || obj.durationSec <= 0) continue;
          if (sinceMs > 0 && (obj.endMs || obj.startMs || 0) < sinceMs) continue;
          entries.push(obj);
        } catch {
          // Skip malformed/partial line gracefully
        }
      }
    }
    return entries;
  }

  readProjectSettings() {
    try {
      if (!fs.existsSync(this.metaPath)) {
        return { projects: {}, invoiceProfile: defaultInvoiceProfile() };
      }
      const parsed = JSON.parse(fs.readFileSync(this.metaPath, 'utf8'));
      return {
        projects: (parsed && typeof parsed.projects === 'object' && parsed.projects) || {},
        invoiceProfile: {
          ...defaultInvoiceProfile(),
          ...((parsed && parsed.invoiceProfile) || {})
        }
      };
    } catch {
      return { projects: {}, invoiceProfile: defaultInvoiceProfile() };
    }
  }

  saveProjectSettings(settings) {
    const clean = {
      projects: (settings && settings.projects) || {},
      invoiceProfile: {
        ...defaultInvoiceProfile(),
        ...((settings && settings.invoiceProfile) || {})
      }
    };
    const tmpPath = `${this.metaPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(clean, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.metaPath);
    return clean;
  }

  updateProjectMeta(projectName, patch) {
    const settings = this.readProjectSettings();
    const prev = settings.projects[projectName] || {
      hourlyRate: 0,
      currency: 'USD',
      billable: true,
      client: ''
    };
    const rate = patch.hourlyRate !== undefined ? Math.max(0, Number(patch.hourlyRate) || 0) : prev.hourlyRate;
    settings.projects[projectName] = {
      hourlyRate: rate,
      currency: patch.currency || prev.currency || 'USD',
      billable: patch.billable !== undefined ? Boolean(patch.billable) : prev.billable,
      client: patch.client !== undefined ? String(patch.client).slice(0, 80) : (prev.client || '')
    };
    return this.saveProjectSettings(settings);
  }
}

function defaultInvoiceProfile() {
  return {
    providerName: 'Independent Software Engineer',
    providerEmail: '',
    taxRatePct: 0,
    paymentTerms: 'Net 15',
    notes: 'Generated locally by ChronoLedger — verified editor session log.'
  };
}

class SessionTracker {
  constructor(store, options = {}) {
    this.store = store;
    this.idleTimeoutMs = Math.max(60000, (options.idleTimeoutMinutes || 5) * 60 * 1000);
    this.anonymizePaths = Boolean(options.anonymizeFilePaths);
    this.paused = false;

    this.lastActivityMs = null;
    this.activeSegment = null;
    this.todayCacheDate = dateKeyFromMs(Date.now());
    this.todayAccumulatedSec = 0;
    this._branchCache = new Map();
  }

  configure(options = {}) {
    if (options.idleTimeoutMinutes !== undefined) {
      this.idleTimeoutMs = Math.max(60000, Number(options.idleTimeoutMinutes) * 60 * 1000);
    }
    if (options.anonymizeFilePaths !== undefined) {
      this.anonymizePaths = Boolean(options.anonymizeFilePaths);
    }
  }

  hydrateTodaySeconds(nowMs = Date.now()) {
    const todayStr = dateKeyFromMs(nowMs);
    this.todayCacheDate = todayStr;
    const startOfDay = new Date(nowMs);
    startOfDay.setHours(0, 0, 0, 0);
    const entries = this.store.readAllEntries(startOfDay.getTime());
    let total = 0;
    for (const e of entries) {
      if (dateKeyFromMs(e.startMs || e.endMs) === todayStr) {
        total += e.durationSec;
      }
    }
    this.todayAccumulatedSec = total;
    return total;
  }

  setPaused(flag, nowMs = Date.now()) {
    const next = Boolean(flag);
    if (next && !this.paused) {
      this.flush(nowMs);
    }
    this.paused = next;
    if (!next) {
      this.lastActivityMs = nowMs;
    }
    return this.paused;
  }

  getCachedBranch(workspaceRoot, nowMs = Date.now()) {
    if (!workspaceRoot) return 'no-git';
    const cached = this._branchCache.get(workspaceRoot);
    if (cached && nowMs - cached.checkedAt < 15000) {
      return cached.branch;
    }
    const branch = detectGitBranch(workspaceRoot);
    this._branchCache.set(workspaceRoot, { branch, checkedAt: nowMs });
    return branch;
  }

  /**
   * Record a user coding activity heartbeat (edit, save, cursor move, tab switch).
   */
  recordHeartbeat(ctx = {}) {
    const nowMs = Number.isFinite(ctx.nowMs) ? ctx.nowMs : Date.now();
    if (this.paused) return { trackedSec: 0, paused: true };

    const todayStr = dateKeyFromMs(nowMs);
    if (todayStr !== this.todayCacheDate) {
      this.todayCacheDate = todayStr;
      this.todayAccumulatedSec = 0;
    }

    const project = String(ctx.project || 'Untitled Workspace').trim() || 'Untitled Workspace';
    const language = String(ctx.language || 'plaintext').toLowerCase();
    const rawFile = String(ctx.file || 'untitled');
    const file = this.anonymizePaths ? `*${path.extname(rawFile) || '.txt'}` : rawFile;
    const branch = ctx.branch || this.getCachedBranch(ctx.workspaceRoot, nowMs);
    const linesDelta = Math.max(0, Number(ctx.linesDelta) || 0);
    const isWrite = Boolean(ctx.isWrite);

    let deltaSec = 0;
    if (this.lastActivityMs !== null) {
      const gapMs = nowMs - this.lastActivityMs;
      if (gapMs > 0 && gapMs <= this.idleTimeoutMs) {
        // Clamp any single slice to MAX_HEARTBEAT_SLICE_SEC to protect against sleep jumps
        deltaSec = Math.min(gapMs / 1000, MAX_HEARTBEAT_SLICE_SEC);
      } else if (gapMs > this.idleTimeoutMs) {
        // User returned after being idle — flush previous segment and start fresh
        this.flush(this.lastActivityMs);
        deltaSec = 0;
      }
    }
    this.lastActivityMs = nowMs;

    const contextChanged = this.activeSegment && (
      this.activeSegment.project !== project ||
      this.activeSegment.branch !== branch ||
      this.activeSegment.language !== language ||
      this.activeSegment.file !== file
    );

    if (contextChanged) {
      // Attribute elapsed time up to context switch to the outgoing active segment
      if (deltaSec > 0) {
        this.activeSegment.durationSec += deltaSec;
        this.activeSegment.endMs = nowMs;
        this.todayAccumulatedSec += deltaSec;
        deltaSec = 0;
      }
      this.flush(nowMs);
    }

    if (!this.activeSegment) {
      const segStart = deltaSec > 0 ? Math.round(nowMs - deltaSec * 1000) : nowMs;
      if (deltaSec > 0) {
        this.todayAccumulatedSec += deltaSec;
      }
      this.activeSegment = {
        startMs: segStart,
        endMs: nowMs,
        durationSec: deltaSec,
        project,
        branch,
        language,
        file,
        edits: isWrite ? 1 : 0,
        linesDelta,
        source: 'live'
      };
    } else {
      if (deltaSec > 0) {
        this.activeSegment.durationSec += deltaSec;
        this.todayAccumulatedSec += deltaSec;
      }
      this.activeSegment.endMs = nowMs;
      if (isWrite) this.activeSegment.edits += 1;
      this.activeSegment.linesDelta += linesDelta;
    }

    if (this.activeSegment.durationSec >= FLUSH_INTERVAL_SEC) {
      this.flush(nowMs);
    }

    return {
      trackedSec: deltaSec,
      todayTotalSec: this.todayAccumulatedSec,
      project,
      branch,
      language,
      paused: false
    };
  }

  flush(nowMs = Date.now()) {
    if (!this.activeSegment) return null;
    const seg = this.activeSegment;
    this.activeSegment = null;
    if (seg.durationSec < 1) return null;

    const persisted = {
      ...seg,
      endMs: Math.max(seg.startMs, seg.endMs || nowMs),
      durationSec: Math.round(seg.durationSec * 10) / 10
    };
    this.store.appendEntry(persisted);
    return persisted;
  }

  getLiveSnapshot() {
    return {
      paused: this.paused,
      todayTotalSec: Math.round(this.todayAccumulatedSec),
      activeProject: this.activeSegment ? this.activeSegment.project : null,
      activeBranch: this.activeSegment ? this.activeSegment.branch : null,
      activeLanguage: this.activeSegment ? this.activeSegment.language : null
    };
  }
}

module.exports = {
  MAX_HEARTBEAT_SLICE_SEC,
  FLUSH_INTERVAL_SEC,
  detectGitBranch,
  monthKeyFromMs,
  dateKeyFromMs,
  LocalLedgerStore,
  SessionTracker
};
