import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import {
  SCHEDULE_C_LINES,
  auditReceiptCsv,
  auditReceiptFolder,
  computeDeductibleCents,
  detectFormulaInjection,
  detectUnsafeFilenameIssues,
  formatCents,
  generateStandardizedFilename,
  getDemoReceiptCsv,
  normalizeDateToIso,
  parseAmountToCents,
  resolveScheduleCLine,
} from '../src/audit.mjs';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, '../bin/schedule-c-receipt-check.mjs');

async function runCli(args) {
  try {
    const res = await execFileAsync(process.execPath, [CLI_PATH, ...args]);
    return { code: 0, stdout: res.stdout, stderr: res.stderr };
  } catch (err) {
    return {
      code: typeof err.code === 'number' ? err.code : 2,
      stdout: err.stdout || '',
      stderr: err.stderr || '',
    };
  }
}

function buildMinimalFlatePdf(textLine) {
  const content = `BT /F1 12 Tf 72 720 Td (${textLine.replace(/[()\\]/g, '\\$&')}) Tj ET`;
  const compressed = zlib.deflateSync(Buffer.from(content, 'latin1'));
  const header = Buffer.from(
    `%PDF-1.4\n1 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`,
    'latin1',
  );
  const footer = Buffer.from('\nendstream\nendobj\n%%EOF\n', 'latin1');
  return Buffer.concat([header, compressed, footer]);
}

describe('schedule-c-receipt-check integer-cent math & Schedule C grouping', () => {
  it('parses currency strings into exact integer cents with zero float drift', () => {
    assert.equal(parseAmountToCents('$1,234.56'), 123456);
    assert.equal(parseAmountToCents('19.99'), 1999);
    assert.equal(parseAmountToCents('$0.00'), 0);
    assert.equal(parseAmountToCents('USD 47.25'), 4725);
    assert.equal(parseAmountToCents('1.234,56'), 123456);
    assert.equal(parseAmountToCents("1'234.56"), 123456);
    assert.equal(parseAmountToCents('($27.55)'), -2755);
    assert.equal(parseAmountToCents('42.50-'), -4250);
    assert.equal(parseAmountToCents('1.005'), 101); // half-up integer rounding on 3rd decimal
    assert.equal(parseAmountToCents('1.004'), 100);
    assert.equal(parseAmountToCents(''), null);
    assert.equal(parseAmountToCents('TBD'), null);
    assert.equal(parseAmountToCents('=1+2'), null);
    assert.equal(formatCents(123456), '$1,234.56');
    assert.equal(formatCents(-2755), '-$27.55');
  });

  it('computes IRS Line 24b 50% Meals deduction using exact half-up integer-cent rounding', () => {
    assert.equal(computeDeductibleCents(4725, 50), 2363); // $47.25 * 50% = $23.625 -> $23.63
    assert.equal(computeDeductibleCents(10001, 50), 5001); // $100.01 * 50% = $50.005 -> $50.01
    assert.equal(computeDeductibleCents(1999, 50), 1000); // $19.99 * 50% = $9.995 -> $10.00
    assert.equal(computeDeductibleCents(1, 50), 1); // $0.01 * 50% = $0.005 -> $0.01
    assert.equal(computeDeductibleCents(2000, 50), 1000); // $20.00 * 50% = $10.00
    assert.equal(computeDeductibleCents(24850, 100), 24850);
    assert.equal(computeDeductibleCents(0, 50), 0);
    assert.equal(computeDeductibleCents(null, 50), 0);
  });

  it('maps all 9 IRS Schedule C lines from explicit line codes, categories, and vendor hints', () => {
    assert.equal(SCHEDULE_C_LINES.length, 9);
    assert.equal(resolveScheduleCLine({ line: 'Line 8 Advertising' }).lineMeta.lineCode, 'Line 8');
    assert.equal(resolveScheduleCLine({ line: '15' }).lineMeta.lineCode, 'Line 15');
    assert.equal(resolveScheduleCLine({ category: 'Accounting & CPA' }).lineMeta.lineCode, 'Line 17');
    assert.equal(resolveScheduleCLine({ vendor: 'Staples Business Supplies' }).lineMeta.lineCode, 'Line 18');
    assert.equal(resolveScheduleCLine({ vendor: 'WeWork Coworking' }).lineMeta.lineCode, 'Line 20b');
    assert.equal(resolveScheduleCLine({ vendor: 'Delta Air Lines' }).lineMeta.lineCode, 'Line 24a');
    assert.equal(resolveScheduleCLine({ vendor: 'Osteria Client Dinner' }).lineMeta.lineCode, 'Line 24b');
    assert.equal(resolveScheduleCLine({ vendor: 'Sonic Gigabit Fiber' }).lineMeta.lineCode, 'Line 25');
    assert.equal(resolveScheduleCLine({ vendor: 'Amazon Web Services' }).lineMeta.lineCode, 'Line 27a');
  });

  it('normalizes ISO, US, and named dates while rejecting invalid calendar dates', () => {
    assert.equal(normalizeDateToIso('2026-01-18'), '2026-01-18');
    assert.equal(normalizeDateToIso('01/18/2026'), '2026-01-18');
    assert.equal(normalizeDateToIso('Jan 18, 2026'), '2026-01-18');
    assert.equal(normalizeDateToIso('2026-02-30'), '');
    assert.equal(normalizeDateToIso('not-a-date'), '');
  });
});

describe('duplicate detection, missing amounts, standardized filenames & CSV formula safety', () => {
  it('audits the built-in demo CSV catching all 9 lines, 50% meal rounding, duplicate, $0 row, unsafe filename, and formula injection', () => {
    const report = auditReceiptCsv(getDemoReceiptCsv(), { fileName: 'demo.csv', dupWindowDays: 3 });

    assert.equal(report.passed, false);
    assert.equal(report.totalReceipts, 11);
    assert.equal(report.activeReceipts, 11);
    assert.equal(report.scheduleCRollup.length, 9);

    // Line 24b Meals: $47.25 + $0.00 -> deductible $23.63, disallowed $23.62
    const mealsLine = report.scheduleCRollup.find((l) => l.lineCode === 'Line 24b');
    assert.ok(mealsLine);
    assert.equal(mealsLine.grossCents, 4725);
    assert.equal(mealsLine.deductibleCents, 2363);
    assert.equal(mealsLine.nonDeductibleCents, 2362);

    // Duplicate detection (Row #10 Amazon Web Services LLC vs Row #9 Amazon Web Services, 2 days apart)
    assert.equal(report.duplicates.length, 1);
    assert.equal(report.duplicates[0].rowNumber, 10);
    assert.equal(report.duplicates[0].duplicateOfRow, 9);
    assert.equal(report.duplicates[0].dayDelta, 2);

    // Zero dollar amount (Row #11)
    assert.equal(report.missingAmounts.length, 1);
    assert.equal(report.missingAmounts[0].rowNumber, 11);
    assert.equal(report.missingAmounts[0].type, 'zero_or_negative_amount');

    // Unsafe filename (Row #10 ../aws:invoice?.pdf)
    assert.equal(report.unsafeFilenames.length, 1);
    assert.equal(report.unsafeFilenames[0].rowNumber, 10);
    assert.equal(report.unsafeFilenames[0].standardizedFileName, '2026-01-29_amazon-web-services-llc_248-50.pdf');

    // CSV formula injection (Row #11 =HYPERLINK(...))
    assert.equal(report.formulaInjections.length, 1);
    assert.equal(report.formulaInjections[0].rowNumber, 11);
    assert.equal(report.formulaInjections[0].trigger, '=');
    assert.ok(report.formulaInjections[0].neutralizedValue.startsWith("'=HYPERLINK"));
  });

  it('respects configurable --dup-window-days for exact vs near duplicates', () => {
    const csv = [
      'Date,Vendor,Amount,Category',
      '2026-03-01,GitHub Inc.,$19.00,Software',
      '2026-03-04,GitHub,$19.00,Software',
      '2026-03-09,GitHub LLC,$19.00,Software',
    ].join('\n');

    const w0 = auditReceiptCsv(csv, { dupWindowDays: 0 });
    assert.equal(w0.duplicates.length, 0);
    assert.equal(w0.passed, true);

    const w3 = auditReceiptCsv(csv, { dupWindowDays: 3 });
    assert.equal(w3.duplicates.length, 1);
    assert.equal(w3.duplicates[0].rowNumber, 2);
    assert.equal(w3.duplicates[0].dayDelta, 3);

    const w7 = auditReceiptCsv(csv, { dupWindowDays: 7 });
    assert.equal(w7.duplicates.length, 2);
    assert.equal(w7.duplicates[1].rowNumber, 3);
    assert.equal(w7.duplicates[1].dayDelta, 5);
  });

  it('generates deterministic CPA-safe standardized filenames with collision suffixes and flags unsafe filenames', () => {
    assert.equal(
      generateStandardizedFilename({
        date: '2026-01-18',
        vendor: 'Café & Bistro "L\'Étoile" LLC',
        amountCents: 12345,
        originalFileName: 'receipt.pdf',
      }),
      '2026-01-18_cafe-bistro-l-etoile-llc_123-45.pdf',
    );

    assert.equal(
      generateStandardizedFilename({
        date: '2026-01-18',
        vendor: 'CON',
        amountCents: 500,
        originalFileName: 'photo.jpeg',
      }),
      '2026-01-18_con-vendor_5-00.jpg',
    );

    assert.ok(detectUnsafeFilenameIssues('../escape.pdf').length > 0);
    assert.ok(detectUnsafeFilenameIssues('bad:name?.pdf').length > 0);
    assert.ok(detectUnsafeFilenameIssues('CON.pdf').length > 0);
    assert.ok(detectUnsafeFilenameIssues('=cmd|calc.pdf').length > 0);
    assert.equal(detectUnsafeFilenameIssues('2026-01-18_aws_248-50.pdf').length, 0);

    // Deterministic collision suffixing
    const csv = [
      'Date,Vendor,Amount,Category,FileName',
      '2026-01-10,Vercel,$20.00,Line 27a,vercel_a.pdf',
      '2026-01-10,Vercel,$20.00,Line 27a,vercel_b.pdf',
    ].join('\n');
    const report = auditReceiptCsv(csv, { dupWindowDays: 0 });
    assert.equal(report.rows[0].standardizedFileName, '2026-01-10_vercel_20-00.pdf');
    assert.equal(report.rows[1].standardizedFileName, '2026-01-10_vercel_20-00_2.pdf');
  });

  it('detects OWASP CSV formula injection payloads while allowing benign negative numbers in amount columns', () => {
    assert.equal(detectFormulaInjection('=SUM(A1:A5)').isFormula, true);
    assert.equal(detectFormulaInjection('+1+1').isFormula, true);
    assert.equal(detectFormulaInjection('@SUM(1,2)').isFormula, true);
    assert.equal(detectFormulaInjection('\t=cmd|calc').isFormula, true);
    assert.equal(detectFormulaInjection('\r=HYPERLINK("x")').isFormula, true);
    assert.equal(detectFormulaInjection('-2+3', { allowNegativeNumber: true }).isFormula, true);
    assert.equal(detectFormulaInjection('-42.50', { allowNegativeNumber: true }).isFormula, false);
    assert.equal(detectFormulaInjection('-Acme Vendor', { allowNegativeNumber: false }).isFormula, true);
    assert.equal(detectFormulaInjection('Acme Corp').isFormula, false);
  });

  it('passes cleanly on a valid Schedule C CSV and honors excluded rows', () => {
    const cleanCsv = [
      'Date,Vendor,Amount,ScheduleCLine,FileName,Excluded',
      '2026-01-10,LinkedIn Ads,$100.00,Line 8 Advertising,linkedin_jan.pdf,false',
      '2026-01-12,Bistro Client Lunch,$47.25,Line 24b Meals,bistro_lunch.jpg,false',
      '2026-01-13,Bistro Client Lunch,$47.25,Line 24b Meals,bistro_lunch_dup.jpg,true',
    ].join('\n');

    const report = auditReceiptCsv(cleanCsv);
    assert.equal(report.passed, true);
    assert.equal(report.activeReceipts, 2);
    assert.equal(report.excludedReceipts, 1);
    assert.equal(report.summary.grossCents, 14725);
    assert.equal(report.summary.deductibleCents, 12363);
    assert.equal(report.summary.nonDeductibleCents, 2362);
  });
});

describe('offline receipt folder auditing & CLI exit codes', () => {
  it('audits a folder of PDF/PNG receipts offline, inflating FlateDecode PDF streams and catching byte-identical duplicates', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sched-c-receipts-'));
    try {
      const pdfAws = buildMinimalFlatePdf('Amazon Web Services Invoice Date: 2026-01-18 Total Paid: $248.50');
      const pdfMeal = buildMinimalFlatePdf('Osteria Bella Dinner Date: 2026-01-20 Grand Total: $47.25');

      await fs.writeFile(path.join(tmpDir, '2026-01-18_aws_invoice.pdf'), pdfAws);
      await fs.writeFile(path.join(tmpDir, '2026-01-19_aws_copy.pdf'), pdfAws); // byte-identical duplicate
      await fs.writeFile(path.join(tmpDir, '2026-01-20_osteria_dinner.pdf'), pdfMeal);

      const report = await auditReceiptFolder(tmpDir);
      assert.equal(report.sourceType, 'folder');
      assert.equal(report.totalReceipts, 3);
      assert.equal(report.duplicates.length, 1);
      assert.equal(report.duplicates[0].matchType, 'exact_file_hash');
      assert.equal(report.passed, false);

      const mealRow = report.rows.find((r) => r.originalFileName.includes('osteria'));
      assert.ok(mealRow);
      assert.equal(mealRow.scheduleCLine, 'Line 24b');
      assert.equal(mealRow.grossCents, 4725);
      assert.equal(mealRow.deductibleCents, 2363);
      assert.equal(mealRow.standardizedFileName, '2026-01-20_osteria-dinner_47-25.pdf');
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces clean CLI exit codes: 0 clean, 1 issues found, 2 usage/parse error', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'sched-c-cli-'));
    try {
      const cleanPath = path.join(tmpDir, 'clean.csv');
      await fs.writeFile(
        cleanPath,
        [
          'Date,Vendor,Amount,ScheduleCLine,FileName',
          '2026-01-15,Cloudflare Pro,$25.00,Line 27a Software/Cloud,cloudflare_jan.pdf',
          '2026-01-18,Client Coffee Bistro,$19.99,Line 24b Meals,bistro_coffee.png',
        ].join('\n'),
        'utf8',
      );

      // 0: clean file with --json and --fail-on-issues
      const cleanRes = await runCli([cleanPath, '--json', '--fail-on-issues']);
      assert.equal(cleanRes.code, 0);
      const cleanJson = JSON.parse(cleanRes.stdout);
      assert.equal(cleanJson.passed, true);
      assert.equal(cleanJson.summary.deductibleCents, 3500); // $25.00 + $10.00 ($19.99 * 50% half-up)

      // 1: --demo with --json and --fail-on-issues
      const demoRes = await runCli(['--demo', '--json', '--fail-on-issues']);
      assert.equal(demoRes.code, 1);
      const demoJson = JSON.parse(demoRes.stdout);
      assert.equal(demoJson.passed, false);
      assert.equal(demoJson.issueCounts.duplicates, 1);
      assert.equal(demoJson.issueCounts.missingOrZeroAmounts, 1);
      assert.equal(demoJson.issueCounts.unsafeFilenames, 1);
      assert.equal(demoJson.issueCounts.csvFormulaInjections, 1);

      // 0: --demo --expect-fail (for CI demo check)
      const expectFailRes = await runCli(['--demo', '--fail-on-issues', '--expect-fail']);
      assert.equal(expectFailRes.code, 0);

      // 2: invalid flag
      const badFlag = await runCli(['--unknown-flag']);
      assert.equal(badFlag.code, 2);

      // 2: invalid --dup-window-days
      const badWindow = await runCli(['--demo', '--dup-window-days', '-2']);
      assert.equal(badWindow.code, 2);

      // 2: missing input file
      const missingFile = await runCli([path.join(tmpDir, 'does-not-exist.csv')]);
      assert.equal(missingFile.code, 2);

      // 2: malformed CSV (unclosed quote)
      const badCsvPath = path.join(tmpDir, 'broken.csv');
      await fs.writeFile(badCsvPath, 'Date,Vendor,Amount\n2026-01-01,"Unclosed Quote,$10.00', 'utf8');
      const badCsvRes = await runCli([badCsvPath]);
      assert.equal(badCsvRes.code, 2);

      // 0: --help and --version
      const helpRes = await runCli(['--help']);
      assert.equal(helpRes.code, 0);
      assert.match(helpRes.stdout, /schedule-c-receipt-check/);
      const verRes = await runCli(['--version']);
      assert.equal(verRes.code, 0);
      assert.equal(verRes.stdout.trim(), '1.0.0');

      // --no-fail-on-issues returns 0 even when issues exist
      const reportOnly = await runCli(['--demo', '--no-fail-on-issues', '--rename-map']);
      assert.equal(reportOnly.code, 0);
      assert.match(reportOnly.stdout, /CPA-Safe Standardized Filenames \(11\)/);

      // Meals >50% advisory warning fails under --fail-on-issues
      const warnPath = path.join(tmpDir, 'warn.csv');
      await fs.writeFile(
        warnPath,
        '\uFEFFDate,Vendor,GrossCents,ScheduleCLine,DeductiblePct,FileName\n' +
          '2026-01-19,"Osteria, LLC",4725,Line 24b,100,osteria_jan.pdf\n',
        'utf8',
      );
      const warnDefault = await runCli([warnPath, '--json']);
      assert.equal(warnDefault.code, 0);
      const warnJson = JSON.parse(warnDefault.stdout);
      assert.equal(warnJson.warningCount, 1);
      assert.equal(warnJson.summary.deductibleCents, 4725);
      const warnStrict = await runCli([warnPath, '--fail-on-issues']);
      assert.equal(warnStrict.code, 1);

      // CLI folder mode with --recursive and corrupt file detection
      const folderRoot = path.join(tmpDir, 'receipts');
      const subDir = path.join(folderRoot, 'q1');
      await fs.mkdir(subDir, { recursive: true });
      await fs.writeFile(
        path.join(subDir, '2026-02-10_github_19-00.pdf'),
        buildMinimalFlatePdf('GitHub Inc Date: 2026-02-10 Total Paid: $19.00'),
      );
      const cleanFolderCli = await runCli([folderRoot, '--recursive', '--json']);
      assert.equal(cleanFolderCli.code, 0);
      const folderJson = JSON.parse(cleanFolderCli.stdout);
      assert.equal(folderJson.sourceType, 'folder');
      assert.equal(folderJson.passed, true);
      assert.equal(folderJson.summary.deductibleCents, 1900);

      // Corrupt 0-byte PDF triggers exit 1
      await fs.writeFile(path.join(subDir, '2026-02-12_corrupt_10-00.pdf'), Buffer.alloc(0));
      const corruptFolderCli = await runCli([folderRoot, '--recursive', '--json']);
      assert.equal(corruptFolderCli.code, 1);
      const corruptJson = JSON.parse(corruptFolderCli.stdout);
      assert.equal(corruptJson.passed, false);
      assert.ok(corruptJson.issues.some((iss) => iss.type === 'invalid_receipt_file'));
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
