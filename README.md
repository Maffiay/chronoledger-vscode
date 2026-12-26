# ChronoLedger — 100% Local Coding Time & Billable Timesheet Tracker

**Track coding hours by project, Git branch, and language — 100% offline on your machine. No account login, no cloud servers, no persistent background daemon, no $14/month subscription.**

Works seamlessly in **VS Code, Cursor, Windsurf, Antigravity, VSCodium, and Kiro**. Install directly via `.vsix` from [GitHub Releases v1.0.0](https://github.com/Maffiay/chronoledger-vscode/releases/tag/v1.0.0) (VS Code Marketplace & Open VSX listing pending).

---

## Why Developers Switch to ChronoLedger

- **100% Local & NDA-Safe**: Every heartbeat is appended to a human-readable local NDJSON ledger (`sessions-YYYY-MM.jsonl`) inside your editor's local storage folder. Zero outbound network calls, zero telemetry, optional file-path anonymization.
- **Zero Background Daemon**: Runs strictly inside the editor extension host while your IDE is open — exits cleanly when you close the editor, never draining battery in the background.
- **Accurate Idle & Sleep Clamping**: Automatically pauses after configurable inactivity (`default: 5 min`) and clamps laptop sleep / lid-close jumps so you never see phantom 16-hour days.
- **Zero-Spawn Git Branch Detection**: Reads `.git/HEAD` (including Git worktrees) directly from disk with zero child-process lag.
- **Instant History Migration**: Already have an exported coding time-tracker JSON dump (standard `days` summary or flat heartbeat arrays)? Import it locally in 1 click, or run the optional Git commit session estimator on any repository.

---

## Screenshots

### Local Coding Time, Git Branch & Freelance Billing Dashboard
![ChronoLedger Local Coding Time & Billing Dashboard](./screenshots/chronoledger_dashboard_hero.png)

### Print-Ready Client Timesheet & Invoice Export (Pro)
![ChronoLedger Print-Ready Client Timesheet & Invoice Export](./screenshots/chronoledger_invoice_export.png)

---

## Free vs. Pro (One-Time Lifetime Key — No Subscriptions)

| Capability | Free (Forever, No Login) | Pro Offline Lifetime (`¥108` / ~$15 Single · `¥198` / ~$27 All-5 Suite) |
|---|---|---|
| Automatic Project, File, Language & Git Branch Tracking | Included | Included |
| Live Status Bar Timer & Idle / Sleep Clamping | Included | Included |
| Interactive Local Dashboard (`Today`, `7 Days`, `14 Days`) | Included | Included |
| 7×24 Productivity Heatmap, Streak & Deep Focus Blocks | Included | Included |
| 1-Click Markdown Standup Copy & JSON Data Backup | Included | Included |
| Standard JSON Time-Export Importer & Local Git Estimator | Included | Included |
| **Unlimited Historical Ranges (`30 Days`, `90 Days`, `1 Year`, `All Time`)** | 14-day window | **Unlimited** |
| **Per-Project Hourly Rates (`USD / CNY / EUR / GBP / JPY`) & Rounding** | Preview | **Full Billing Engine** |
| **Client-Ready CSV Timesheet Export (Formula-Safe RFC-4180)** | — | **Included** |
| **Print-Ready Standalone HTML Client Invoice & Timesheet Report** | — | **Included** |
| **Offline Cryptographic Verification (ES256 P-256)** | — | **100% Offline, Never Phones Home** |

### Get Your Offline ES256 Pro License (One-Time, Zero Subscriptions)

- **[Single Tool Lifetime Pro License (`¥108` / ~$15 USD one-time — WeChat Pay / Alipay via mbd.pub)](https://mbd.pub/o/bread/YZaZmZ1ubQ==)** — enter your team name & email in the pre-checkout form to receive your signed offline `ES256` key for ChronoLedger (zero subscriptions, zero telemetry).
- **[All-5 Full-Stack DevOps Pro Suite (`¥198` / ~$27 USD one-time — Save 63%)](https://mbd.pub/o/bread/YZaZmZ1vZA==)** — unlocks **BackupGrid + MetricGuard v1.1 + PayPageGuard + RunnerBillGuard + ChronoLedger** with lifetime offline ES256 keys.
- **Global USD / PayPal / Invoice Buyers**: Prefer USD PayPal or a direct invoice? Email [`yao542223031@gmail.com`](mailto:yao542223031@gmail.com) with your name/team and selected license for direct offline `ES256` key fulfillment.
- *(Optional Companion)*: Pair with the **[3-in-1 Engineering Audit AI Skills Pack (`¥79`)](https://mbd.pub/o/bread/YZaZmZ1rZw==)** (API Sunset Auditor + PR Security Gate + Unit-Test Scaffolder).

---

## Quick Start

1. Install **ChronoLedger** directly via the `.vsix` package from [GitHub Releases v1.0.0](https://github.com/Maffiay/chronoledger-vscode/releases/tag/v1.0.0) (`Extensions → ⋯ → Install from VSIX...`) and keep coding — your live session timer appears in the status bar immediately.
2. Click the **ChronoLedger** icon in the Activity Bar or run `ChronoLedger: Open Local Time & Billing Dashboard` (`Ctrl+Shift+P` / `Cmd+Shift+P`).
3. Click **Import JSON Export** or **Estimate from Git Log** to populate historical insight immediately, or click **Demo Preview** to explore every chart before your first full day.
4. Freelancing for clients? Set your hourly rate per project and export a clean **CSV Timesheet** or **Print-Ready HTML Invoice** in one click.

---

## Privacy Architecture

- **Network calls made by ChronoLedger**: `0`
- **External binaries or daemons spawned**: `0`
- **Account or cloud sign-in required**: `Never`
- **License verification**: Pure Node.js `crypto.verify('sha256', ...)` using an embedded ECDSA P-256 (`ES256`) public key — works completely air-gapped.
