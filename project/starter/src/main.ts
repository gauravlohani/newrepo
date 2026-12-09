import * as dotenv from 'dotenv';
dotenv.config();

import * as fs from 'fs';
import * as path from 'path';
import { CodeReviewOrchestrator } from './orchestrator.js';
import { ReportGenerator } from './utils/index.js';
import { logReviewStart, logReviewComplete, logReviewError } from './utils/logger.js';

// ─── Argument validation ──────────────────────────────────────────────────────

const [owner, repo, prStr] = process.argv.slice(2);

if (!owner || !repo || !prStr) {
  console.error('Usage: npm run dev -- <owner> <repo> <pr-number>');
  console.error('Example: npm run dev -- octocat Hello-World 1');
  process.exit(1);
}

// Reject anything that is not a string of plain digits (no sign, no decimal,
// no trailing non-digit characters such as "12abc" or "2.5").
if (!/^\d+$/.test(prStr)) {
  console.error(`Invalid PR number: "${prStr}". Must be a positive integer.`);
  process.exit(1);
}
const prNumber = Number(prStr);
if (!Number.isSafeInteger(prNumber) || prNumber <= 0) {
  console.error(`Invalid PR number: "${prStr}". Must be a positive integer.`);
  process.exit(1);
}

// ─── Authentication validation ────────────────────────────────────────────────

const hasAnthropicKey = Boolean(process.env.ANTHROPIC_API_KEY);
const hasBedrockKey   = Boolean(
  process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
);

if (hasBedrockKey) {
  if (!process.env.AWS_REGION) {
    console.error('AWS_REGION is required when using AWS Bedrock authentication.');
    process.exit(1);
  }
  console.log('🔐 Using AWS Bedrock authentication');
} else if (hasAnthropicKey) {
  console.log('🔐 Using Anthropic API authentication');
} else {
  console.error('No authentication configured. Provide one of:');
  console.error('  Anthropic API : ANTHROPIC_API_KEY=sk-ant-...');
  console.error('  AWS Bedrock   : AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY + AWS_REGION');
  process.exit(1);
}

// ─── Model validation ─────────────────────────────────────────────────────────

if (!process.env.ANTHROPIC_MODEL) {
  console.error('ANTHROPIC_MODEL is required. Examples:');
  console.error('  Anthropic API : claude-sonnet-4-5-20250929');
  console.error('  AWS Bedrock   : us.anthropic.claude-sonnet-4-5-20250929-v1:0');
  process.exit(1);
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const startTime = Date.now();

  logReviewStart(owner, repo, prNumber);
  console.log(`\n🔍 Reviewing ${owner}/${repo} PR #${prNumber} ...\n`);

  const orchestrator = new CodeReviewOrchestrator();
  const generator    = new ReportGenerator();

  let report;
  try {
    report = await orchestrator.reviewPullRequest(owner, repo, prNumber);
  } catch (error) {
    logReviewError(owner, repo, prNumber, error instanceof Error ? error : new Error(String(error)));
    console.error('\n❌ Review failed:', error instanceof Error ? error.message : error);
    process.exit(1);
  }

  const duration = Date.now() - startTime;
  logReviewComplete(owner, repo, prNumber, report.summary.overallScore, duration);

  // ─── Save reports ───────────────────────────────────────────────────────────

  const reportsDir = path.resolve('reports');
  fs.mkdirSync(reportsDir, { recursive: true });

  const slug     = `${owner}-${repo}-pr${prNumber}`;
  const mdPath   = path.join(reportsDir, `${slug}.md`);
  const htmlPath = path.join(reportsDir, `${slug}.html`);
  const jsonPath = path.join(reportsDir, `${slug}.json`);

  fs.writeFileSync(mdPath,   generator.generateMarkdownReport(report), 'utf8');
  fs.writeFileSync(htmlPath, generator.generateHTMLReport(report),     'utf8');
  fs.writeFileSync(jsonPath, generator.generateJSONReport(report),     'utf8');

  // ─── Summary to stdout ──────────────────────────────────────────────────────

  const { summary } = report;
  console.log('✅ Review complete\n');
  console.log(`   Overall score          : ${summary.overallScore}/100`);
  console.log(`   Files reviewed         : ${summary.totalFiles}`);
  console.log(`   Critical issues        : ${summary.criticalIssues}`);
  console.log(`   High-priority test gaps: ${summary.highPriorityTests}`);
  console.log(`   Refactoring suggestions: ${summary.refactoringOpportunities}`);
  console.log(`   Duration               : ${(duration / 1000).toFixed(1)}s\n`);
  console.log(`   Reports saved to:`);
  console.log(`     ${mdPath}`);
  console.log(`     ${htmlPath}`);
  console.log(`     ${jsonPath}\n`);
}

main();
