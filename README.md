# schedule-c-receipt-check

**Zero-dependency offline CLI to audit freelance and sole-proprietor IRS Schedule C receipt registers (CSV) or receipt folders with exact integer-cent math, 50% Meals half-up rounding, duplicate detection, CPA-safe filename generation, and CSV formula-injection checks.**

[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
[![Zero Dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](./package.json)
[![Node >=20](https://img.shields.io/badge/node-%3E%3D20-brightgreen.svg)](https://nodejs.org/)

---

## Why audit Schedule C receipts before tax filing?

Every tax season, freelancers, independent consultants, and sole proprietors hand their CPA a spreadsheet or folder of PDFs/scans containing duplicate invoice downloads, `$0.00` thermal receipts missing totals, floating-point rounding drift on the **50% IRS Line 24b Meals** deduction, cross-platform broken filenames (`../aws:invoice?.pdf`), or unescaped spreadsheet formula payloads (`=HYPERLINK(...)`) from vendor portals.

`schedule-c-receipt-check` runs **100% locally with zero runtime dependencies** (Node.js 20+ built-ins only) and checks both **CSV expense registers** and **folders of PDF/PNG/JPEG receipts**:

1. **Exact integer-cent IRS Schedule C grouping (zero floats)** — groups expenses across the 9 core sole-proprietor lines (`Line 8 Advertising`, `Line 15 Insurance`, `Line 17 Legal & Professional`, `Line 18 Office`, `Line 20b Rent`, `Line 24a Travel`, `Line 24b Meals`, `Line 25 Utilities`, `Line 27a Software/Cloud`) using `BigInt` integer-cent math. Enforces exact **50% half-up integer-cent rounding** for Line 24b Meals (`$47.25` → `$23.63` deductible / `$23.62` disallowed).
2. **Configurable duplicate & missing-amount detection** — catches duplicate receipts sharing the same normalized vendor (stripping `Inc`, `LLC`, `LLP`, etc.) and exact cent amount within `--dup-window-days` (default `3` days), byte-identical SHA-256 receipt duplicates in folder mode, plus missing, zero, or negative dollar amounts.
3. **Deterministic CPA-safe standardized filenames + unsafe character audit** — generates portable, collision-free filenames (`YYYY-MM-DD_vendor-slug_123-45.pdf`) and flags path traversal (`..`), forbidden Windows/cross-platform characters (`< > : " | ? *`), reserved device names (`CON`, `NUL`, `PRN`), and **OWASP CSV formula-injection** payloads (`=`, `+`, `-`, `@`, `\t`, `\r`) with neutralized outputs.
4. **CI-ready `--json`, `--fail-on-issues`, and clean exit codes** — integrates cleanly into tax-prep scripts, Git pre-commit checks, or bookkeeping ETL pipelines.

---

## Quickstart

Requires **Node.js 20+** (no `npm install` needed — zero dependencies).

```bash
git clone https://github.com/CHInatsuShita/schedule-c-receipt-check.git
cd schedule-c-receipt-check
```

### 1. Run the built-in Q1 Schedule C audit demo

```bash
node bin/schedule-c-receipt-check.mjs --demo
```

Sample output:

```text
schedule-c-receipt-check audit (built-in Q1 Schedule C demo)
Source: demo-q1-schedule-c-receipts.csv (csv) | Receipts: 11 active | Dup Window: 3d
SHA-256: 51322631ed754ef9e7e398a3a16150efec4a0a3a0f94638fe78a6b1a80bb4a57
Verdict: FAIL — 4 AUDIT ISSUE(S) DETECTED

IRS Schedule C Rollup (Exact Integer-Cent Math):
  Schedule C Line                 Qty        Gross    Deductible   Disallowed
  ---------------------------------------------------------------------------
  Line 8 Advertising                1      $150.00       $150.00        $0.00
  Line 15 Insurance                 1       $94.00        $94.00        $0.00
  Line 17 Legal & Professional      1      $425.00       $425.00        $0.00
  Line 18 Office                    1       $68.40        $68.40        $0.00
  Line 20b Rent                     1      $450.00       $450.00        $0.00
  Line 24a Travel                   1      $389.20       $389.20        $0.00
  Line 24b Meals                    2       $47.25        $23.63       $23.62
  Line 25 Utilities                 1       $89.99        $89.99        $0.00
  Line 27a Software/Cloud           2      $497.00       $497.00        $0.00
  ---------------------------------------------------------------------------
  TOTAL ACTIVE EXPENSES            11    $2,210.84     $2,187.22       $23.62
  Line 24b Meals 50% Half-Up Rule: Gross $47.25 -> Deductible $23.63 | Disallowed $23.62

Flagged Audit Issues (4):
  ✗ [unsafe_filename] (CSV line 11) Row #10: unsafe filename "../aws:invoice?.pdf" (Contains path traversal sequence (".."); Contains directory path separator ("/" or "\"); Contains cross-platform forbidden character(s) (< > : " | ? *))
    CPA-safe rename -> 2026-01-29_amazon-web-services-llc_248-50.pdf
  ✗ [duplicate_receipt] (CSV line 11) Row #10 potentially duplicates Row #9 (same vendor & $248.50, 2d apart <= 3d window)
  ✗ [csv_formula_injection] (CSV line 12) Row #11 (Vendor): potential CSV formula injection starting with "="
    Neutralized cell -> '=HYPERLINK("http://evil.example","Blue Bottle Coffee")
  ✗ [zero_or_negative_amount] (CSV line 12) Row #11: zero or non-positive dollar amount ($0.00)

Sample CPA-Safe Standardized Filenames (use --rename-map for all 11):
  #01 linkedin_ads_jan.pdf  ->  2026-01-05_linkedin-ads_150-00.pdf
  #02 hiscox_eo_jan.pdf  ->  2026-01-08_hiscox-business-insurance_94-00.pdf
  #03 harbor_cpa_q1.pdf  ->  2026-01-12_harbor-cpa-advisors-llp_425-00.pdf
```

### 2. Audit your own expense CSV or receipt folder

```bash
# Audit a Schedule C CSV register with a 5-day duplicate window + full rename map
node bin/schedule-c-receipt-check.mjs ./receipts-2026.csv --dup-window-days 5 --rename-map

# Audit a folder of PDF/PNG/JPEG receipts recursively and emit JSON for CI
node bin/schedule-c-receipt-check.mjs ./tax-receipts-2026/ --recursive --json --fail-on-issues
```

### CLI Options

| Flag | Description |
| :--- | :--- |
| `--dup-window-days <N>` | Calendar-day window for duplicate vendor + exact-amount detection (default: `3`) |
| `--recursive`, `-r` | Recursively scan subdirectories when auditing a receipt folder |
| `--rename-map` | Print the complete original → CPA-safe standardized filename mapping |
| `--json` | Emit machine-readable JSON audit report (includes SHA-256 fingerprint & rollup) |
| `--fail-on-issues` | Strict CI exit `1` on any audit issue or advisory warning (e.g., Meals > 50%) |
| `--no-fail-on-issues` | Print the audit report and always exit `0` |
| `--demo` | Run the built-in 11-receipt Q1 Schedule C demo |
| `--expect-fail` | Invert exit code (`0` ↔ `1`) for CI verification |

### Exit Codes

| Code | Meaning |
| :--- | :--- |
| `0` | **CLEAN** — Zero duplicates, missing/zero amounts, unsafe filenames, or CSV formula injections |
| `1` | **ISSUES** — Duplicates, missing/zero fields, unsafe filenames, or CSV formula injections found |
| `2` | **ERROR** — Invalid CLI flags, unreadable file/directory, or malformed CSV |

---

## Programmatic API

```js
import fs from 'node:fs/promises';
import { auditReceiptCsv, auditReceiptFolder } from './src/audit.mjs';

const csv = await fs.readFile('./receipts-2026.csv', 'utf8');
const report = auditReceiptCsv(csv, { dupWindowDays: 3 });

console.log(report.passed, report.summary.deductibleFormatted, report.scheduleCRollup);

// Or audit a local folder of PDF/PNG/JPEG receipts directly:
const folderReport = await auditReceiptFolder('./tax-receipts-2026', { recursive: true });
console.log(folderReport.duplicates, folderReport.rows.map((r) => r.standardizedFileName));
```

---

## Want an offline browser workbench + clickable Schedule-C PDF Binder?

`schedule-c-receipt-check` is built for terminals, bookkeeping scripts, and CI pipelines.

If you want a **100% offline visual tax-receipt workbench in your browser** (zero cloud uploads — unplug Wi-Fi after loading the page to verify) without paying `$240–$360/yr` to upload financial receipts to cloud expense apps, check out **[ReceiptVault](https://receiptvault-3io.pages.dev)** — part of **[ZeroUpload Studio](https://zeroupload-hub.pages.dev)**:

- **Interactive IRS Schedule C Ledger** with instant 50% Meal deduction math, 1-click duplicate exclusion, inline amount review, and PDF Info/XMP metadata stripping.
- **Smart Batch File Renamer** generating CPA-safe filenames and downloading a clean **Renamed Receipts `.zip`** archive with a formula-safe `INDEX.csv`.
- **Clickable Schedule-C PDF Binder** with cover rollup, `/Link` Table of Contents, PDF bookmarks, and sequential `RCPT-001` page stamps for mixed PDF, PNG, and JPEG receipts.
- **2-Sheet Excel (`.xlsx`) Expense Ledger** + **Dual SHA-256 Tax Audit Proof Certificate**.
- Free for up to 5 receipts (no signup, no watermark); optional one-time Pro unlock or All-Access Suite Pass via **[ZeroUpload Studio](https://zeroupload-hub.pages.dev)**.

---

## Running Tests

```bash
npm test
```

## License

MIT © 2026 CHInatsuShita
