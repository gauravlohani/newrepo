import { query as sdkQuery } from '@anthropic-ai/claude-agent-sdk';
import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { mcpServersConfig } from './config/mcp.config.js';
import { codeQualityAnalyzer, testCoverageAnalyzer, refactoringSuggester } from './agents/index.js';
import { buildOrchestratorPrompt } from './prompts/index.js';
import { ReviewReportSchema } from './types/report-types.js';
import type { ReviewReport } from './types/report-types.js';
import { logger, RateLimiter } from './utils/index.js';
import type { RateLimiterConfig } from './utils/rate-limiter.js';

// ─── Types ───────────────────────────────────────────────────────────────────

// Narrow type for the query function so we can inject a mock in tests without
// needing to intercept the ESM module via vi.mock().
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type QueryFn = (...args: any[]) => AsyncIterable<any>;

/**
 * Orchestrator configuration options
 */
export interface OrchestratorOptions {
  /** Override the model. Defaults to ANTHROPIC_MODEL env var. */
  model?: string;
  /**
   * Maximum turns the orchestrator may take before the SDK stops it.
   * Multi-agent coordination over many files can take many turns:
   *   1 turn  → fetch PR data
   *   N turns → one per parallel Task batch (3 agents × files)
   *   1 turn  → aggregate + produce final JSON
   * 50 is a safe ceiling for PRs up to ~15 files; raise for larger PRs.
   */
  maxTurns?: number;
  /**
   * Optional rate limiter config. A RateLimiter is always created; pass
   * custom values here to override the conservative defaults (50 req/min,
   * 100k tokens/min, 5 concurrent). Set maxConcurrent: 1 during testing
   * to serialize reviews and avoid bursting the API.
   */
  rateLimits?: Partial<RateLimiterConfig>;
  /**
   * Override the SDK query function. Used in tests to inject a mock without
   * needing to intercept the ESM module via vi.mock().
   * Defaults to the real `query` from @anthropic-ai/claude-agent-sdk.
   */
  queryFn?: QueryFn;
}

// ─── JSON Schema conversion ───────────────────────────────────────────────────

// zodToJsonSchema wraps the schema in a root object; $refStrategy: 'root'
// inlines every $ref so the SDK never sees unresolved references.
// The SDK requires a plain object — cast away the extra zod-to-json-schema
// wrapper properties ($schema, etc.) that the SDK would reject.
const { $schema: _$schema, ...ReviewReportJSONSchema } = zodToJsonSchema(
  ReviewReportSchema,
  { $refStrategy: 'root' }
) as Record<string, unknown>;

// ─── Subagent registry ────────────────────────────────────────────────────────

// Keys must match the agent names used in the orchestrator prompt's Task calls.
const subagents: Record<string, AgentDefinition> = {
  'code-quality-analyzer':  codeQualityAnalyzer,
  'test-coverage-analyzer': testCoverageAnalyzer,
  'refactoring-suggester':  refactoringSuggester,
};

// ─── Async generator helper ───────────────────────────────────────────────────

// The SDK's recommended input pattern when using MCP servers is an async
// generator rather than a bare string — it gives the SDK a streaming-compatible
// entry point and an explicit session ID.
async function* buildMessages(prompt: string) {
  yield {
    type:               'user' as const,
    message:            { role: 'user' as const, content: prompt },
    parent_tool_use_id: null,
    session_id:         'code-review-orchestrator',
  };
}

// ─── Orchestrator class ───────────────────────────────────────────────────────

/**
 * Main Code Review Orchestrator.
 * Coordinates three subagents to review every changed file in a GitHub PR
 * and aggregates their findings into a single, structured ReviewReport.
 */
export class CodeReviewOrchestrator {
  private readonly model: string;
  private readonly maxTurns: number;
  private readonly rateLimiter: RateLimiter;
  private readonly queryFn: QueryFn;

  constructor(options: OrchestratorOptions = {}) {
    const resolvedModel = options.model ?? process.env.ANTHROPIC_MODEL;
    if (!resolvedModel) {
      throw new Error(
        'No model configured. Set ANTHROPIC_MODEL in your environment ' +
        'or pass model in OrchestratorOptions.'
      );
    }
    this.model       = resolvedModel;
    this.maxTurns    = options.maxTurns ?? 50;
    this.rateLimiter = new RateLimiter(options.rateLimits ?? {});
    this.queryFn     = options.queryFn ?? sdkQuery;
  }

  /**
   * Review a pull request using parallel subagent analysis.
   *
   * @param owner    - Repository owner (GitHub username or org)
   * @param repo     - Repository name
   * @param prNumber - Pull request number
   * @returns        A fully validated ReviewReport
   */
  async reviewPullRequest(
    owner: string,
    repo: string,
    prNumber: number
  ): Promise<ReviewReport> {
    const startTime = Date.now();

    logger.info('Starting PR review', { owner, repo, prNumber });

    // Acquire a rate-limit slot before launching the SDK call.
    // A PR review is a large, long-running operation — estimate 20k tokens
    // so the limiter accounts for it properly against the token-per-minute cap.
    await this.rateLimiter.acquire(20_000);

    try {
      return await this._runReview(owner, repo, prNumber, startTime);
    } finally {
      this.rateLimiter.release();
    }
  }

  private async _runReview(
    owner: string,
    repo: string,
    prNumber: number,
    startTime: number
  ): Promise<ReviewReport> {
    const prompt = buildOrchestratorPrompt(owner, repo, prNumber);

    for await (const message of this.queryFn({
      prompt: buildMessages(prompt),
      options: {
        // ── Model ─────────────────────────────────────────────────────────
        // Use the full model ID string (e.g. "claude-sonnet-4-5-20250929").
        // The orchestrator handles complex multi-step coordination, so use
        // whatever model the operator configured — never hard-code a name.
        model: this.model,

        // ── Tools ─────────────────────────────────────────────────────────
        // Task           → spawn subagents (required for multi-agent orchestration)
        // mcp__github__* → all GitHub MCP tools (PR data, file lists)
        // mcp__eslint__* → all ESLint MCP tools (linting and code quality)
        allowedTools: ['Task', 'mcp__github__*', 'mcp__eslint__*'],

        // ── Subagents ─────────────────────────────────────────────────────
        // Registered under the names the prompt uses in its Task calls.
        agents: subagents,

        // ── MCP servers ───────────────────────────────────────────────────
        // GitHub MCP server for pull_request_read tool.
        // ESLint MCP server for linting and code quality tools.
        // Config comes from src/config/mcp.config.ts so credentials are
        // never hard-coded here.
        mcpServers: mcpServersConfig,

        // ── Turn budget ───────────────────────────────────────────────────
        // Each parallel Task batch counts as one turn for the orchestrator.
        // 50 turns covers: 1 (fetch) + up to 15 file batches + 1 (aggregate).
        maxTurns: this.maxTurns,

        // ── Permission mode ───────────────────────────────────────────────
        // "auto-edit" lets the agent run without interactive prompts, which
        // is required for unattended CI/CD execution. The agent only reads
        // files via MCP / subagent tools — it never writes to the filesystem.
        //permissionMode: 'auto-edit' as const,

        // ── Structured output ─────────────────────────────────────────────
        // The SDK will retry until the model produces JSON that matches this
        // schema. We pass the pre-computed JSON Schema (not the Zod object)
        // because the SDK's outputFormat option expects a plain JSON Schema.
        outputFormat: {
          type: 'json_schema' as const,
          schema: ReviewReportJSONSchema,
        },
      },
    })) {
      // ── Log tool calls for observability ────────────────────────────────
      if (message.type === 'assistant') {
        const content = message.message?.content;
        if (Array.isArray(content)) {
          for (const block of content) {
            if (block.type === 'tool_use') {
              if (block.name === 'Task') {
                const input = block.input as { description?: string };
                logger.debug('Spawning subagent', { description: input.description });
              } else {
                logger.debug('Tool call', { tool: block.name });
              }
            }
          }
        }
      }

      // ── MCP server connection check ──────────────────────────────────────
      if (message.type === 'system' && (message as { subtype?: string }).subtype === 'init') {
        const init = message as { mcp_servers?: Record<string, { status: string; error?: string }> };
        if (init.mcp_servers) {
          for (const [name, server] of Object.entries(init.mcp_servers)) {
            if (server.status === 'failed') {
              // A failed GitHub MCP server means we cannot fetch PR data at all.
              throw new Error(
                `MCP server '${name}' failed to connect: ${server.error ?? 'unknown error'}`
              );
            }
            logger.info(`MCP server '${name}' connected`, { status: server.status });
          }
        }
      }

      // ── Success: validate and return ────────────────────────────────────
      if (
        message.type === 'result' &&
        message.subtype === 'success' &&
        message.structured_output
      ) {
        const duration = Date.now() - startTime;

        // safeParse rather than parse: gives us a readable error message
        // that names which field failed rather than throwing a raw ZodError.
        const parsed = ReviewReportSchema.safeParse(message.structured_output);
        if (!parsed.success) {
          const issues = parsed.error.errors
            .map(e => `${e.path.join('.')}: ${e.message}`)
            .join('; ');
          throw new Error(`ReviewReport schema validation failed — ${issues}`);
        }

        logger.info('PR review complete', {
          owner,
          repo,
          prNumber,
          duration,
          overallScore: parsed.data.summary.overallScore,
          filesReviewed: parsed.data.summary.totalFiles,
        });

        return parsed.data;
      }

      // ── Structured output retry exhausted ───────────────────────────────
      if (
        message.type === 'result' &&
        message.subtype === 'error_max_structured_output_retries'
      ) {
        throw new Error(
          'The orchestrator could not produce a valid ReviewReport JSON after ' +
          'the maximum number of structured-output retries.'
        );
      }

      // ── Any other terminal failure ───────────────────────────────────────
      if (message.type === 'result' && message.subtype !== 'success') {
        throw new Error(`Orchestrator terminated with error: ${message.subtype}`);
      }
    }

    // The async iterable ended without a result message — should not happen
    // with a correctly configured SDK, but guard anyway.
    throw new Error('Orchestrator stream ended without producing a result.');
  }
}