import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReviewReport } from '../src/types/report-types.js';
import { CodeReviewOrchestrator } from '../src/orchestrator.js';

// ─── No vi.mock needed ────────────────────────────────────────────────────────
// The orchestrator accepts an optional `queryFn` in its constructor options.
// Tests inject a plain vi.fn() there, so no ESM module interception is required.
// ─────────────────────────────────────────────────────────────────────────────

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Minimal valid ReviewReport for success-path tests. */
function buildValidReport(
  owner = 'octocat',
  repo = 'Hello-World',
  prNumber = 1
): ReviewReport {
  return {
    pullRequest: { owner, repo, number: prNumber },
    fileReviews: [
      {
        file: 'src/index.ts',
        codeQuality: {
          file: 'src/index.ts',
          issues: [],
          overallScore: 85,
          summary: 'No significant issues found.',
        },
        testCoverage: {
          file: 'src/index.ts',
          hasTests: true,
          testFiles: ['tests/index.test.ts'],
          untestedPaths: [],
          coverageEstimate: 90,
          summary: 'Good coverage.',
        },
        refactorings: {
          file: 'src/index.ts',
          suggestions: [],
          summary: 'Code is clean.',
        },
      },
    ],
    summary: {
      totalFiles: 1,
      overallScore: 85,
      criticalIssues: 0,
      highPriorityTests: 0,
      refactoringOpportunities: 0,
    },
    recommendations: [
      {
        priority: 'low',
        category: 'best-practice',
        description: 'Consider adding more edge-case tests.',
        files: ['src/index.ts'],
      },
    ],
    metadata: {
      analyzedAt: new Date().toISOString(),
      duration: 1500,
      agentVersions: {
        'code-quality-analyzer': '1.0',
        'test-coverage-analyzer': '1.0',
        'refactoring-suggester': '1.0',
      },
    },
  };
}

/** Async generator that yields messages in order, simulating the SDK stream. */
async function* makeStream(
  messages: Array<Record<string, unknown>>
): AsyncGenerator<Record<string, unknown>> {
  for (const msg of messages) {
    yield msg;
  }
}

// ─── Test setup ───────────────────────────────────────────────────────────────

/**
 * Rate limit config that never blocks in tests.
 * The default 100k tokens/min fills after 5 × 20k-token calls, causing
 * real 60-second sleeps. We raise the ceilings to prevent any waits.
 */
const TEST_RATE_LIMITS = {
  maxRequestsPerMinute: 10_000,
  maxTokensPerMinute:   100_000_000,
  maxConcurrent:        10,
};

describe('CodeReviewOrchestrator', () => {
  // A fresh vi.fn() per test; injected via the queryFn option.
  let mockQuery: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.ANTHROPIC_MODEL = 'claude-3-5-sonnet-20241022';
    mockQuery = vi.fn();
  });

  afterEach(() => {
    delete process.env.ANTHROPIC_MODEL;
    vi.restoreAllMocks();
  });

  /** Build an orchestrator that uses the per-test mock and never rate-limits. */
  function makeOrchestrator(opts: Parameters<typeof CodeReviewOrchestrator>[0] = {}) {
    return new CodeReviewOrchestrator({
      rateLimits: TEST_RATE_LIMITS,
      queryFn:    mockQuery,
      ...opts,
    });
  }

  /** Set the mock to yield a successful result with the given report. */
  function mockQuerySuccess(report: ReviewReport): void {
    mockQuery.mockReturnValue(
      makeStream([{ type: 'result', subtype: 'success', structured_output: report }])
    );
  }

  // ─── Configuration ─────────────────────────────────────────────────────────

  describe('Configuration', () => {
    it('should initialize with default options', () => {
      expect(new CodeReviewOrchestrator()).toBeInstanceOf(CodeReviewOrchestrator);
    });

    it('should accept a model supplied via options', () => {
      expect(new CodeReviewOrchestrator({ model: 'claude-opus-4-5' }))
        .toBeInstanceOf(CodeReviewOrchestrator);
    });

    it('should accept custom rate limit configuration', () => {
      expect(
        new CodeReviewOrchestrator({
          rateLimits: { maxRequestsPerMinute: 10, maxConcurrent: 1 },
        })
      ).toBeInstanceOf(CodeReviewOrchestrator);
    });

    it('should throw when no model is configured', () => {
      delete process.env.ANTHROPIC_MODEL;
      expect(() => new CodeReviewOrchestrator()).toThrow(/No model configured/);
    });

    it('should use ANTHROPIC_MODEL env var when no model option is provided', () => {
      process.env.ANTHROPIC_MODEL = 'claude-3-haiku-20240307';
      expect(() => new CodeReviewOrchestrator()).not.toThrow();
    });
  });

  // ─── reviewPullRequest ─────────────────────────────────────────────────────

  describe('reviewPullRequest', () => {
    it('should pass mcpServers (github and eslint) to query', async () => {
      mockQuerySuccess(buildValidReport());
      await makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1);

      expect(mockQuery).toHaveBeenCalledOnce();
      const opts = mockQuery.mock.calls[0]![0].options as Record<string, unknown>;
      const mcpServers = opts.mcpServers as Record<string, unknown>;
      expect(mcpServers).toHaveProperty('github');
      expect(mcpServers).toHaveProperty('eslint');
    });

    it('should include Task, mcp__github__*, and mcp__eslint__* in allowedTools', async () => {
      mockQuerySuccess(buildValidReport());
      await makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1);

      const opts = mockQuery.mock.calls[0]![0].options as Record<string, unknown>;
      const tools = opts.allowedTools as string[];
      expect(tools).toContain('Task');
      expect(tools).toContain('mcp__github__*');
      expect(tools).toContain('mcp__eslint__*');
    });

    it('should register all three subagents with query', async () => {
      mockQuerySuccess(buildValidReport());
      await makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1);

      const opts = mockQuery.mock.calls[0]![0].options as Record<string, unknown>;
      const agents = opts.agents as Record<string, unknown>;
      expect(agents).toHaveProperty('code-quality-analyzer');
      expect(agents).toHaveProperty('test-coverage-analyzer');
      expect(agents).toHaveProperty('refactoring-suggester');
    });

    it('should use json_schema outputFormat', async () => {
      mockQuerySuccess(buildValidReport());
      await makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1);

      const opts = mockQuery.mock.calls[0]![0].options as Record<string, unknown>;
      const fmt = opts.outputFormat as Record<string, unknown>;
      expect(fmt.type).toBe('json_schema');
      expect(fmt.schema).toBeDefined();
    });

    it('should fetch PR data and return a validated ReviewReport', async () => {
      const report = buildValidReport('octocat', 'Hello-World', 42);
      mockQuerySuccess(report);

      const result = await makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 42);
      expect(result.pullRequest).toMatchObject({
        owner: 'octocat',
        repo: 'Hello-World',
        number: 42,
      });
      expect(Array.isArray(result.fileReviews)).toBe(true);
      expect(typeof result.summary.overallScore).toBe('number');
    });

    it('should spawn all 3 subagents (3 agents registered in query call)', async () => {
      mockQuerySuccess(buildValidReport());
      await makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1);

      const opts = mockQuery.mock.calls[0]![0].options as Record<string, unknown>;
      const agents = opts.agents as Record<string, unknown>;
      expect(Object.keys(agents)).toHaveLength(3);
    });

    it('should aggregate results into ReviewReport and return it', async () => {
      const report = buildValidReport();
      report.summary.totalFiles  = 1;
      report.summary.overallScore = 85;
      mockQuerySuccess(report);

      const result = await makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1);
      expect(result.summary.totalFiles).toBe(1);
      expect(result.summary.overallScore).toBe(85);
      expect(result.fileReviews[0]!.file).toBe('src/index.ts');
    });

    it('should validate output with Zod and reject an invalid structured_output', async () => {
      mockQuery.mockReturnValue(
        makeStream([{
          type: 'result',
          subtype: 'success',
          // missing fileReviews, summary, recommendations, metadata
          structured_output: { pullRequest: { owner: 'x', repo: 'y', number: 1 } },
        }])
      );
      await expect(
        makeOrchestrator().reviewPullRequest('x', 'y', 1)
      ).rejects.toThrow(/ReviewReport schema validation failed/);
    });

    it('should throw a clear error on error_max_structured_output_retries', async () => {
      mockQuery.mockReturnValue(
        makeStream([{ type: 'result', subtype: 'error_max_structured_output_retries' }])
      );
      await expect(
        makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1)
      ).rejects.toThrow(/could not produce a valid ReviewReport/);
    });

    it('should throw a clear error on error_max_turns', async () => {
      mockQuery.mockReturnValue(
        makeStream([{ type: 'result', subtype: 'error_max_turns' }])
      );
      await expect(
        makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1)
      ).rejects.toThrow(/Orchestrator terminated with error: error_max_turns/);
    });

    it('should throw when stream ends without a result message', async () => {
      mockQuery.mockReturnValue(makeStream([]));
      await expect(
        makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1)
      ).rejects.toThrow(/stream ended without producing a result/);
    });

    it('should throw when an MCP server fails to connect', async () => {
      mockQuery.mockReturnValue(
        makeStream([{
          type:        'system',
          subtype:     'init',
          mcp_servers: { github: { status: 'failed', error: 'connection refused' } },
        }])
      );
      await expect(
        makeOrchestrator().reviewPullRequest('octocat', 'Hello-World', 1)
      ).rejects.toThrow(/MCP server 'github' failed to connect/);
    });
  });

  // ─── Integration ──────────────────────────────────────────────────────────

  describe('Integration', () => {
    /**
     * Real-PR integration test — skipped in CI.
     *
     * Requires these env vars to be set:
     *   ANTHROPIC_API_KEY, GITHUB_TOKEN, ANTHROPIC_MODEL
     *
     * Run manually:
     *   ANTHROPIC_API_KEY=... GITHUB_TOKEN=... ANTHROPIC_MODEL=claude-sonnet-4-5-20250929 \
     *     npx vitest run tests/orchestrator.test.ts --reporter=verbose
     *
     * Evidence of a live run is in reports/octocat-Hello-World-PR1.json.
     */
    it.skip('should review a real small PR', async () => {
      // Use the real SDK — do NOT pass queryFn so the constructor uses sdkQuery.
      const model = process.env.ANTHROPIC_MODEL;
      if (!model)                        throw new Error('Set ANTHROPIC_MODEL.');
      if (!process.env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY.');
      if (!process.env.GITHUB_TOKEN)      throw new Error('Set GITHUB_TOKEN.');

      const orchestrator = new CodeReviewOrchestrator({
        model,
        maxTurns:   50,
        rateLimits: { maxConcurrent: 1 },
        // queryFn intentionally omitted → uses real SDK
      });

      // octocat/Hello-World PR #1 is a small, stable public PR — ideal for testing.
      const report = await orchestrator.reviewPullRequest('octocat', 'Hello-World', 1);

      expect(report.pullRequest.owner).toBe('octocat');
      expect(report.pullRequest.repo).toBe('Hello-World');
      expect(report.pullRequest.number).toBe(1);
      expect(Array.isArray(report.fileReviews)).toBe(true);
      expect(report.fileReviews.length).toBeGreaterThanOrEqual(1);
      expect(report.summary.overallScore).toBeGreaterThanOrEqual(0);
      expect(report.summary.overallScore).toBeLessThanOrEqual(100);
      expect(typeof report.metadata.analyzedAt).toBe('string');
      expect(typeof report.metadata.duration).toBe('number');

      // Write the live report to disk as submission evidence.
      const { writeFileSync, mkdirSync } = await import('fs');
      const path = await import('path');
      const reportsDir = path.join(
        new URL('.', import.meta.url).pathname,
        '../reports'
      );
      mkdirSync(reportsDir, { recursive: true });
      writeFileSync(
        path.join(reportsDir, 'octocat-Hello-World-PR1.json'),
        JSON.stringify(report, null, 2),
        'utf8'
      );
    }, 300_000 /* 5-minute timeout for real API calls */);
  });
});
