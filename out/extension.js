'use strict';

// ChronoLedger VS Code / Open VSX Extension Entrypoint
// Zero dependencies, zero background daemon, zero network calls.

const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');
const vscode = require('vscode');

const { LocalLedgerStore, SessionTracker } = require('./tracker');
const {
  aggregateLedger,
  formatDuration,
  parseJsonTimeExport,
  estimateSessionsFromGitCommits,
  generateDemoDataset
} = require('./analytics');
const {
  buildTimesheetCsv,
  buildClientInvoiceHtml,
  buildMarkdownStandup
} = require('./exporter');
const { verifyLicenseKey, getFeatureEntitlements } = require('./pro-license');
const { renderDashboardHtml, renderSidebarHtml } = require('./webview');

const LICENSE_STORAGE_KEY = 'chronoledger.proLicenseKey';

let activeTracker = null;
let statusTimer = null;

function getConfig() {
  const cfg = vscode.workspace.getConfiguration('chronoledger');
  return {
    idleTimeoutMinutes: cfg.get('idleTimeoutMinutes', 5),
    dailyGoalMinutes: cfg.get('dailyGoalMinutes', 240),
    defaultCurrency: cfg.get('defaultCurrency', 'USD'),
    roundingMinutes: cfg.get('roundingMinutes', 0),
    showStatusBar: cfg.get('showStatusBar', true),
    anonymizeFilePaths: cfg.get('anonymizeFilePaths', false)
  };
}

function resolveEditorContext(document) {
  if (!document || document.uri.scheme === 'output' || document.uri.scheme === 'vscode') {
    return null;
  }
  const folder = vscode.workspace.getWorkspaceFolder(document.uri);
  const workspaceRoot = folder ? folder.uri.fsPath : null;
  const project = folder
    ? folder.name
    : (document.fileName ? path.basename(path.dirname(document.fileName)) : 'Scratchpad');
  const relFile = workspaceRoot && document.fileName
    ? path.relative(workspaceRoot, document.fileName)
    : path.basename(document.fileName || 'untitled');
  return {
    workspaceRoot,
    project,
    file: relFile,
    language: document.languageId || 'plaintext'
  };
}

function activate(context) {
  const storageDir = context.globalStorageUri && context.globalStorageUri.fsPath
    ? context.globalStorageUri.fsPath
    : path.join(context.extensionPath, '.local-ledger');

  const store = new LocalLedgerStore(storageDir);
  const cfg = getConfig();
  const tracker = new SessionTracker(store, cfg);
  tracker.hydrateTodaySeconds();
  activeTracker = tracker;

  let currentRange = '14d';
  let demoMode = false;
  let dashboardPanel = null;
  let sidebarView = null;

  function getLicenseEntitlements() {
    const savedKey = context.globalState.get(LICENSE_STORAGE_KEY, '');
    const check = savedKey ? verifyLicenseKey(savedKey) : { valid: false };
    return getFeatureEntitlements(check);
  }

  function getActiveData() {
    if (demoMode) {
      return generateDemoDataset(Date.now());
    }
    return {
      entries: store.readAllEntries(0),
      projectSettings: store.readProjectSettings()
    };
  }

  function buildReport(rangeOverride) {
    const liveCfg = getConfig();
    const entitlements = getLicenseEntitlements();
    const { entries, projectSettings } = getActiveData();
    return {
      entitlements,
      projectSettings,
      entries,
      report: aggregateLedger(entries, {
        range: rangeOverride || currentRange,
        maxHistoryDays: entitlements.maxHistoryDays,
        defaultCurrency: liveCfg.defaultCurrency,
        roundingMinutes: liveCfg.roundingMinutes,
        dailyGoalMinutes: liveCfg.dailyGoalMinutes,
        projectSettings
      })
    };
  }

  const statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  statusBarItem.command = 'chronoledger.openDashboard';
  context.subscriptions.push(statusBarItem);

  function updateStatusBar() {
    const liveCfg = getConfig();
    if (!liveCfg.showStatusBar) {
      statusBarItem.hide();
      return;
    }
    const snap = tracker.getLiveSnapshot();
    const timeStr = formatDuration(snap.todayTotalSec);
    if (snap.paused) {
      statusBarItem.text = `$(debug-pause) ${timeStr} (Paused)`;
      statusBarItem.tooltip = 'ChronoLedger is paused. Click to open local dashboard.';
    } else {
      const branchTag = snap.activeBranch && snap.activeBranch !== 'no-git' ? ` · ${snap.activeBranch}` : '';
      statusBarItem.text = `$(clock) ${timeStr}${branchTag}`;
      statusBarItem.tooltip = 'ChronoLedger — 100% Local Time Tracker. Click to open dashboard.';
    }
    statusBarItem.show();
  }

  function refreshViews() {
    updateStatusBar();
    const snap = tracker.getLiveSnapshot();
    if (dashboardPanel) {
      const { report, entitlements } = buildReport(currentRange);
      dashboardPanel.webview.html = renderDashboardHtml(report, entitlements, snap, { isDemo: demoMode });
    }
    if (sidebarView) {
      const { report, entitlements } = buildReport('7d');
      sidebarView.webview.html = renderSidebarHtml(report, entitlements, snap);
    }
  }

  async function promptProActivation() {
    const input = await vscode.window.showInputBox({
      title: 'ChronoLedger Pro — Offline ES256 License Activation',
      prompt: 'Paste your CLPRO-... lifetime key (verified 100% offline, zero internet required)',
      placeHolder: 'CLPRO-<payload>.<signature>',
      ignoreFocusOut: true
    });
    if (!input) return;
    const result = verifyLicenseKey(input);
    if (!result.valid) {
      vscode.window.showErrorMessage(`ChronoLedger Pro key invalid: ${result.reason}`);
      return;
    }
    await context.globalState.update(LICENSE_STORAGE_KEY, input.trim());
    vscode.window.showInformationMessage(
      `ChronoLedger Pro (${result.tier.toUpperCase()}, ${result.seats} seat${result.seats > 1 ? 's' : ''}) unlocked offline!`
    );
    refreshViews();
  }

  async function handleExportCsv() {
    const { report, entitlements, entries } = buildReport(currentRange);
    if (!entitlements.canExportCsv) {
      const pick = await vscode.window.showInformationMessage(
        'Client Timesheet CSV Export is a ChronoLedger Pro lifetime feature ($15 one-time, verified offline).',
        'Activate Pro Key'
      );
      if (pick === 'Activate Pro Key') await promptProActivation();
      return;
    }
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`chronoledger-timesheet-${report.range}.csv`),
      filters: { 'CSV Timesheet': ['csv'] }
    });
    if (!uri) return;
    const csv = buildTimesheetCsv(report, entries);
    fs.writeFileSync(uri.fsPath, csv, 'utf8');
    vscode.window.showInformationMessage(`Exported local CSV timesheet -> ${path.basename(uri.fsPath)}`);
  }

  async function handleExportInvoice() {
    const { report, entitlements, projectSettings } = buildReport(currentRange);
    if (!entitlements.canExportInvoice) {
      const pick = await vscode.window.showInformationMessage(
        'Print-Ready Client Invoice HTML Export is a ChronoLedger Pro lifetime feature ($15 one-time, verified offline).',
        'Activate Pro Key'
      );
      if (pick === 'Activate Pro Key') await promptProActivation();
      return;
    }
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`chronoledger-invoice-${report.generatedAt.slice(0, 10)}.html`),
      filters: { 'HTML Invoice Report': ['html'] }
    });
    if (!uri) return;
    const html = buildClientInvoiceHtml(report, projectSettings.invoiceProfile);
    fs.writeFileSync(uri.fsPath, html, 'utf8');
    vscode.window.showInformationMessage(`Exported print-ready HTML invoice -> ${path.basename(uri.fsPath)}`);
  }

  async function handleCopyStandup() {
    const { report } = buildReport(currentRange);
    const md = buildMarkdownStandup(report);
    await vscode.env.clipboard.writeText(md);
    vscode.window.showInformationMessage('ChronoLedger Markdown standup summary copied to clipboard.');
  }

  async function handleImportJsonExport() {
    const picked = await vscode.window.showOpenDialog({
      canSelectMany: false,
      filters: { 'Time-Tracker JSON Export': ['json'] },
      openLabel: 'Import JSON Export Locally'
    });
    if (!picked || !picked[0]) return;
    try {
      const raw = fs.readFileSync(picked[0].fsPath, 'utf8');
      const imported = parseJsonTimeExport(raw);
      if (imported.length === 0) {
        vscode.window.showWarningMessage('No importable days or heartbeats found in selected JSON file.');
        return;
      }
      const saved = store.appendEntries(imported);
      demoMode = false;
      tracker.hydrateTodaySeconds();
      refreshViews();
      vscode.window.showInformationMessage(`Imported ${saved} local time entries from JSON export.`);
    } catch (err) {
      vscode.window.showErrorMessage(`JSON time export import failed: ${err.message}`);
    }
  }

  async function handleEstimateGit() {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders || folders.length === 0) {
      vscode.window.showWarningMessage('Open a Git workspace folder first to estimate sessions from commit history.');
      return;
    }
    const root = folders[0].uri.fsPath;
    const projectName = folders[0].name;
    try {
      const out = cp.execFileSync('git', ['log', '-n', '200', '--format=%at'], {
        cwd: root,
        encoding: 'utf8',
        timeout: 5000
      });
      const stamps = out.split(/\r?\n/).map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
      const branch = tracker.getCachedBranch(root);
      const sessions = estimateSessionsFromGitCommits(stamps, projectName, branch);
      if (sessions.length === 0) {
        vscode.window.showWarningMessage('No Git commits found in this workspace.');
        return;
      }
      const count = store.appendEntries(sessions);
      demoMode = false;
      tracker.hydrateTodaySeconds();
      refreshViews();
      vscode.window.showInformationMessage(`Added ${count} estimated coding sessions from ${stamps.length} local Git commits.`);
    } catch (err) {
      vscode.window.showErrorMessage(`Git log estimate unavailable: ${err.message}`);
    }
  }

  async function handleExportBackup() {
    const uri = await vscode.window.showSaveDialog({
      defaultUri: vscode.Uri.file(`chronoledger-backup-${new Date().toISOString().slice(0, 10)}.json`),
      filters: { 'ChronoLedger Backup JSON': ['json'] }
    });
    if (!uri) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 1,
      settings: store.readProjectSettings(),
      entries: store.readAllEntries(0)
    };
    fs.writeFileSync(uri.fsPath, JSON.stringify(payload, null, 2), 'utf8');
    vscode.window.showInformationMessage(`Backed up ${payload.entries.length} entries -> ${path.basename(uri.fsPath)}`);
  }

  async function handleWebviewMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'openDashboard':
        await openDashboard();
        break;
      case 'setRange': {
        const entitlements = getLicenseEntitlements();
        if (['30d', '90d', 'all'].includes(msg.range) && !entitlements.isPro) {
          await promptProActivation();
          return;
        }
        currentRange = msg.range || '14d';
        refreshViews();
        break;
      }
      case 'togglePause':
        tracker.setPaused(!tracker.paused);
        refreshViews();
        break;
      case 'toggleDemo':
        demoMode = !demoMode;
        refreshViews();
        break;
      case 'updateProjectMeta':
        if (msg.project) {
          store.updateProjectMeta(msg.project, {
            client: msg.client,
            hourlyRate: msg.hourlyRate
          });
          refreshViews();
        }
        break;
      case 'exportCsv':
        await handleExportCsv();
        break;
      case 'exportInvoice':
        await handleExportInvoice();
        break;
      case 'copyStandup':
        await handleCopyStandup();
        break;
      case 'importJsonExport':
        await handleImportJsonExport();
        break;
      case 'estimateGit':
        await handleEstimateGit();
        break;
      case 'activatePro':
        await promptProActivation();
        break;
      default:
        break;
    }
  }

  async function openDashboard() {
    tracker.flush();
    if (dashboardPanel) {
      dashboardPanel.reveal(vscode.ViewColumn.One);
      refreshViews();
      return;
    }
    dashboardPanel = vscode.window.createWebviewPanel(
      'chronoledger.dashboard',
      'ChronoLedger — Local Time & Billing',
      vscode.ViewColumn.One,
      { enableScripts: true, retainContextWhenHidden: true }
    );
    dashboardPanel.onDidDispose(() => {
      dashboardPanel = null;
    }, null, context.subscriptions);
    dashboardPanel.webview.onDidReceiveMessage(handleWebviewMessage, null, context.subscriptions);
    refreshViews();
  }

  // Register Sidebar WebviewViewProvider
  const sidebarProvider = {
    resolveWebviewView(webviewView) {
      sidebarView = webviewView;
      webviewView.webview.options = { enableScripts: true };
      webviewView.webview.onDidReceiveMessage(handleWebviewMessage, null, context.subscriptions);
      webviewView.onDidDispose(() => {
        sidebarView = null;
      });
      refreshViews();
    }
  };
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('chronoledger.sidebarView', sidebarProvider)
  );

  // Register Commands
  context.subscriptions.push(
    vscode.commands.registerCommand('chronoledger.openDashboard', openDashboard),
    vscode.commands.registerCommand('chronoledger.togglePause', () => {
      tracker.setPaused(!tracker.paused);
      refreshViews();
      vscode.window.showInformationMessage(`ChronoLedger tracking ${tracker.paused ? 'paused' : 'resumed'}.`);
    }),
    vscode.commands.registerCommand('chronoledger.copyStandup', handleCopyStandup),
    vscode.commands.registerCommand('chronoledger.exportCsv', handleExportCsv),
    vscode.commands.registerCommand('chronoledger.exportInvoice', handleExportInvoice),
    vscode.commands.registerCommand('chronoledger.importJsonExport', handleImportJsonExport),
    vscode.commands.registerCommand('chronoledger.estimateFromGit', handleEstimateGit),
    vscode.commands.registerCommand('chronoledger.exportBackup', handleExportBackup),
    vscode.commands.registerCommand('chronoledger.activatePro', promptProActivation),
    vscode.commands.registerCommand('chronoledger.clearLicense', async () => {
      await context.globalState.update(LICENSE_STORAGE_KEY, '');
      refreshViews();
      vscode.window.showInformationMessage('ChronoLedger Pro license removed. Running on Free local tier.');
    })
  );

  // Activity listeners (strictly in-process, zero background daemon)
  const onActivity = (document, isWrite = false, linesDelta = 0) => {
    const ctx = resolveEditorContext(document);
    if (!ctx) return;
    tracker.recordHeartbeat({ ...ctx, isWrite, linesDelta });
    updateStatusBar();
  };

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((ev) => {
      const linesDelta = (ev.contentChanges || []).reduce((acc, c) => acc + (c.text ? c.text.split('\n').length : 0), 0);
      onActivity(ev.document, true, linesDelta);
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => onActivity(doc, true, 0)),
    vscode.window.onDidChangeActiveTextEditor((ed) => {
      if (ed && ed.document) onActivity(ed.document, false, 0);
    }),
    vscode.window.onDidChangeTextEditorSelection((ev) => {
      if (ev.textEditor && ev.textEditor.document) onActivity(ev.textEditor.document, false, 0);
    }),
    vscode.workspace.onDidChangeConfiguration((ev) => {
      if (ev.affectsConfiguration('chronoledger')) {
        tracker.configure(getConfig());
        refreshViews();
      }
    })
  );

  // Periodic gentle status-bar refresh while IDE is open
  statusTimer = setInterval(() => {
    updateStatusBar();
  }, 30000);
  if (typeof statusTimer.unref === 'function') statusTimer.unref();

  updateStatusBar();

  return {
    tracker,
    store,
    openDashboard,
    refreshViews,
    buildReport
  };
}

function deactivate() {
  if (statusTimer) {
    clearInterval(statusTimer);
    statusTimer = null;
  }
  if (activeTracker) {
    activeTracker.flush();
    activeTracker = null;
  }
}

module.exports = {
  activate,
  deactivate
};
