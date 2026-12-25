#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  DEFAULT_DUP_WINDOW_DAYS,
  TOOL_NAME,
  TOOL_VERSION,
  auditReceiptCsv,
  auditReceiptFolder,
  getDemoReceiptCsv,
} from '../src/audit.mjs';

const USE_COLOR = Boolean(process.stdout.isTTY) && !process.env.NO_COLOR;
const C = USE_COLOR
  ? {
      reset: '\x1b[0m',
      bold: '\x1b[1m',
      dim: '\x1b[2m',
      red: '\x1b[31m',
      green: '\x1b[32m',
      yellow: '\x1b[33m',
      cyan: '\x1b[36m',
    }
  : {
      reset: '',
      bold: '',
      dim: '',
      red: '',
      green: '',
      yellow: '',
      cyan: '',
    };

function printHelp() {
  console.log(`
${TOOL_NAME} v${TOOL_VERSION} — Zero-dependency IRS Schedule C receipt & CSV register auditor

Usage:
  ${TOOL_NAME} <receipts.csv | receipts-dir/> [options]
  ${TOOL_NAME} --demo [options]

Options:
  --dup-window-days <N>  Calendar-day window for duplicate vendor+amount checks (default: ${DEFAULT_DUP_WINDOW_DAYS})
  --recursive            Scan subdirectories when auditing a receipt folder
  --rename-map           Print full original -> CPA-safe standardized filename mapping
  --json                 Emit machine-readable JSON audit report
  --fail-on-issues       Exit with code 1 on any issue or warning (default: exit 1 on issues)
  --no-fail-on-issues    Always exit 0 after printing audit report (reporting-only mode)
  --demo                 Run built-in Q1 Schedule C demo with duplicates, $0 row, unsafe filename & CSV injection
  --expect-fail          Invert exit code (0 <-> 1) for CI demo verification
  -h, --help             Show this help text
  -v, --version          Show version

Exit Codes:
  0  CLEAN  — No duplicates, missing/zero amounts, unsafe filenames, or CSV formula injections
  1  ISSUES — One or more audit issues detected
  2  ERROR  — Invalid arguments, unreadable path, or malformed CSV

Want an offline browser workbench to batch-rename receipts, compile a clickable Schedule-C
PDF binder, and export 2-sheet Excel (.xlsx) + SHA-256 Tax Audit Proof?
  ReceiptVault:      https://receiptvault-3io.pages.dev
  ZeroUpload Studio: https://zeroupload-hub.pages.dev
`);
}

function parseNonNegativeInt(raw, flagName) {
  if (raw === undefined || raw === null || !/^\d+$/.test(String(raw).trim())) {
    throw new Error(`${flagName} must be a non-negative integer (e.g. 0, 3, 7)`);
  }
  const value = Number.parseInt(String(raw).trim(), 10);
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${flagName} must be a non-negative integer`);
  }
  return value;
}

function parseArgs(argv) {
  const opts = {
    target: null,
    dupWindowDays: DEFAULT_DUP_WINDOW_DAYS,
    recursive: false,
    renameMap: false,
    json: false,
    failOnIssues: false,
    noFailOnIssues: false,
    demo: false,
    expectFail: false,
    help: false,
    version: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '-v' || arg === '--version') {
      opts.version = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--demo') {
      opts.demo = true;
    } else if (arg === '--recursive' || arg === '-r') {
      opts.recursive = true;
    } else if (arg === '--rename-map') {
      opts.renameMap = true;
    } else if (arg === '--fail-on-issues') {
      opts.failOnIssues = true;
    } else if (arg === '--no-fail-on-issues') {
      opts.noFailOnIssues = true;
    } else if (arg === '--expect-fail') {
      opts.expectFail = true;
    } else if (arg === '--dup-window-days') {
      opts.dupWindowDays = parseNonNegativeInt(argv[++i], '--dup-window-days');
    } else if (arg.startsWith('--dup-window-days=')) {
      opts.dupWindowDays = parseNonNegativeInt(arg.slice('--dup-window-days='.length), '--dup-window-days');
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!opts.target) {
      opts.target = arg;
    } else {
      throw new Error(`Unexpected argument: ${arg}`);
    }
  }

  if (opts.failOnIssues && opts.noFailOnIssues) {
    throw new Error('Cannot combine --fail-on-issues and --no-fail-on-issues');
  }

  return opts;
}

function padRight(str, width) {
  return String(str).padEnd(width, ' ');
}

function padLeft(str, width) {
  return String(str).padStart(width, ' ');
}

function printHumanReport(report, opts) {
  const verdict = report.passed
    ? `${C.green}${C.bold}PASS — SCHEDULE C RECEIPT REGISTER CLEAN (0 ISSUES)${C.reset}`
    : `${C.red}${C.bold}FAIL — ${report.issueCounts.total} AUDIT ISSUE(S) DETECTED${C.reset}`;

  console.log('');
  console.log(`${C.bold}${TOOL_NAME} audit${C.reset}${opts.demo ? ' (built-in Q1 Schedule C demo)' : ''}`);
  console.log(
    `${C.dim}Source: ${report.sourcePath} (${report.sourceType}) | Receipts: ${report.activeReceipts} active` +
      `${report.excludedReceipts > 0 ? `, ${report.excludedReceipts} excluded` : ''} | Dup Window: ${report.dupWindowDays}d${C.reset}`,
  );
  console.log(`${C.dim}SHA-256: ${report.sha256}${C.reset}`);
  console.log(`Verdict: ${verdict}`);
  console.log('');

  console.log(`${C.bold}IRS Schedule C Rollup (Exact Integer-Cent Math):${C.reset}`);
  const header =
    '  ' +
    padRight('Schedule C Line', 30) +
    padLeft('Qty', 5) +
    padLeft('Gross', 13) +
    padLeft('Deductible', 14) +
    padLeft('Disallowed', 13);
  console.log(`${C.dim}${header}${C.reset}`);
  console.log(`${C.dim}  ${'-'.repeat(75)}${C.reset}`);

  for (const line of report.scheduleCRollup) {
    console.log(
      '  ' +
        padRight(line.label, 30) +
        padLeft(line.receiptCount, 5) +
        padLeft(line.grossFormatted, 13) +
        padLeft(line.deductibleFormatted, 14) +
        padLeft(line.nonDeductibleFormatted, 13),
    );
  }
  console.log(`${C.dim}  ${'-'.repeat(75)}${C.reset}`);
  console.log(
    `  ${C.bold}` +
      padRight('TOTAL ACTIVE EXPENSES', 30) +
      padLeft(report.activeReceipts, 5) +
      padLeft(report.summary.grossFormatted, 13) +
      padLeft(report.summary.deductibleFormatted, 14) +
      padLeft(report.summary.nonDeductibleFormatted, 13) +
      `${C.reset}`,
  );
  if (report.summary.mealsGrossCents > 0) {
    console.log(
      `  ${C.dim}Line 24b Meals 50% Half-Up Rule: Gross ${report.summary.mealsGrossFormatted} -> ` +
        `Deductible ${report.summary.mealsDeductibleFormatted} | Disallowed ${report.summary.mealsDisallowedFormatted}${C.reset}`,
    );
  }
  console.log('');

  if (report.issues.length > 0) {
    console.log(`${C.red}${C.bold}Flagged Audit Issues (${report.issues.length}):${C.reset}`);
    for (const issue of report.issues) {
      const lineTag = issue.csvLine ? ` (CSV line ${issue.csvLine})` : '';
      console.log(`  ✗ [${issue.type}]${lineTag} ${issue.message}`);
      if (issue.type === 'unsafe_filename') {
        console.log(`    ${C.dim}CPA-safe rename -> ${issue.standardizedFileName}${C.reset}`);
      } else if (issue.type === 'csv_formula_injection') {
        console.log(`    ${C.dim}Neutralized cell -> ${issue.neutralizedValue}${C.reset}`);
      }
    }
    console.log('');
  }

  if (report.warnings.length > 0) {
    console.log(`${C.yellow}${C.bold}Advisory Warnings (${report.warnings.length}):${C.reset}`);
    for (const warn of report.warnings) {
      console.log(`  ! [${warn.type}] ${warn.message}`);
    }
    console.log('');
  }

  if (opts.renameMap) {
    console.log(`${C.bold}CPA-Safe Standardized Filenames (${report.rows.length}):${C.reset}`);
    for (const row of report.rows) {
      const orig = row.originalFileName || '(no filename)';
      console.log(`  #${String(row.rowNumber).padStart(2, '0')} ${orig}  ->  ${row.standardizedFileName}`);
    }
    console.log('');
  } else {
    const previewCount = Math.min(3, report.rows.length);
    if (previewCount > 0) {
      console.log(`${C.bold}Sample CPA-Safe Standardized Filenames (use --rename-map for all ${report.rows.length}):${C.reset}`);
      for (let i = 0; i < previewCount; i += 1) {
        const row = report.rows[i];
        console.log(`  #${String(row.rowNumber).padStart(2, '0')} ${row.originalFileName || '(none)'}  ->  ${row.standardizedFileName}`);
      }
      console.log('');
    }
  }

  if (!report.passed || opts.demo) {
    console.log(
      `${C.cyan}Tip:${C.reset} Need an offline browser workbench for batch renaming, clickable Schedule-C PDF binders, and 2-sheet Excel (.xlsx) exports? Try ReceiptVault: https://receiptvault-3io.pages.dev`,
    );
    console.log('');
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err.message}`);
    printHelp();
    process.exit(2);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (opts.version) {
    console.log(TOOL_VERSION);
    process.exit(0);
  }

  let report;
  try {
    if (opts.demo) {
      report = auditReceiptCsv(getDemoReceiptCsv(), {
        fileName: 'demo-q1-schedule-c-receipts.csv',
        dupWindowDays: opts.dupWindowDays,
      });
    } else {
      if (!opts.target) {
        console.error('Error: Provide a CSV file path, a receipt folder path, or run with --demo');
        printHelp();
        process.exit(2);
      }

      const resolved = path.resolve(opts.target);
      let stat;
      try {
        stat = await fs.stat(resolved);
      } catch (err) {
        console.error(`Error accessing "${opts.target}": ${err.message}`);
        process.exit(2);
      }

      if (stat.isDirectory()) {
        report = await auditReceiptFolder(resolved, {
          dupWindowDays: opts.dupWindowDays,
          recursive: opts.recursive,
        });
      } else {
        const csvText = await fs.readFile(resolved, 'utf8');
        report = auditReceiptCsv(csvText, {
          fileName: resolved,
          dupWindowDays: opts.dupWindowDays,
        });
      }
    }
  } catch (err) {
    console.error(`Audit error: ${err.message}`);
    process.exit(2);
  }

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printHumanReport(report, opts);
  }

  const hasFailure =
    !report.passed || (opts.failOnIssues && report.warningCount > 0);

  let exitCode = opts.noFailOnIssues ? 0 : hasFailure ? 1 : 0;
  if (opts.expectFail) {
    exitCode = exitCode === 0 ? 1 : 0;
  }
  process.exit(exitCode);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(2);
});
