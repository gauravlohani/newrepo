import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import {
  ReviewError,
  ErrorCodes,
  withRetry,
  withTimeout,
  isReviewError,
  formatError,
} from '../src/utils/error-handler.js';

import {
  RateLimiter,
  DEFAULT_RATE_LIMITS,
  withRateLimit,
} from '../src/utils/rate-limiter.js';

import {
  buildSdkEnv,
  getFullSdkEnv,
} from '../src/utils/sdk-env.js';

// ─── ReviewError ──────────────────────────────────────────────────────────────

describe('ReviewError', () => {
  it('sets name, message, and code', () => {
    const err = new ReviewError('something broke', ErrorCodes.UNKNOWN_ERROR);
    expect(err.name).toBe('ReviewError');
    expect(err.message).toBe('something broke');
    expect(err.code).toBe('UNKNOWN_ERROR');
  });

  it('is an instance of Error', () => {
    const err = new ReviewError('x', ErrorCodes.MISSING_API_KEY);
    expect(err).toBeInstanceOf(Error);
  });

  it('stores optional metadata', () => {
    const meta = { attempt: 2 };
    const err = new ReviewError('x', ErrorCodes.RETRY_EXHAUSTED, meta);
    expect(err.metadata).toEqual({ attempt: 2 });
  });

  it('has undefined metadata when not provided', () => {
    const err = new ReviewError('x', ErrorCodes.VALIDATION_FAILED);
    expect(err.metadata).toBeUndefined();
  });
});

// ─── isReviewError ────────────────────────────────────────────────────────────

describe('isReviewError', () => {
  it('returns true for a ReviewError', () => {
    expect(isReviewError(new ReviewError('x', ErrorCodes.AGENT_FAILED))).toBe(true);
  });

  it('returns false for a plain Error', () => {
    expect(isReviewError(new Error('plain'))).toBe(false);
  });

  it('returns false for a string', () => {
    expect(isReviewError('oops')).toBe(false);
  });

  it('returns false for null', () => {
    expect(isReviewError(null)).toBe(false);
  });
});

// ─── formatError ─────────────────────────────────────────────────────────────

describe('formatError', () => {
  it('formats a ReviewError as "[CODE] message"', () => {
    const err = new ReviewError('not found', ErrorCodes.PR_NOT_FOUND);
    expect(formatError(err)).toBe('[PR_NOT_FOUND] not found');
  });

  it('formats a plain Error as its message', () => {
    expect(formatError(new Error('plain error'))).toBe('plain error');
  });

  it('formats a string by returning it directly', () => {
    expect(formatError('raw string error')).toBe('raw string error');
  });

  it('formats a number by converting to string', () => {
    expect(formatError(42)).toBe('42');
  });
});

// ─── withRetry ────────────────────────────────────────────────────────────────

describe('withRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns the result immediately when the function succeeds on the first attempt', async () => {
    const fn = vi.fn().mockResolvedValue('ok');
    const result = await withRetry(fn, 3, 0);
    expect(result).toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries on failure and returns result when a later attempt succeeds', async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new Error('fail 1'))
      .mockResolvedValue('success');

    const promise = withRetry(fn, 3, 0);
    await vi.runAllTimersAsync();
    const result = await promise;

    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('throws ReviewError with RETRY_EXHAUSTED after all attempts fail', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('always fails'));

    const promise = withRetry(fn, 3, 0);
    // Attach assertion BEFORE advancing timers to avoid unhandled rejection
    const assertion = expect(promise).rejects.toMatchObject({
      code: ErrorCodes.RETRY_EXHAUSTED,
    });
    await vi.runAllTimersAsync();
    await assertion;

    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('uses maxRetries = 1 to try exactly once', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('fail'));
    const promise = withRetry(fn, 1, 0);
    // Attach assertion BEFORE advancing timers to avoid unhandled rejection
    const assertion = expect(promise).rejects.toBeInstanceOf(ReviewError);
    await vi.runAllTimersAsync();
    await assertion;

    expect(fn).toHaveBeenCalledTimes(1);
  });
});

// ─── withTimeout ─────────────────────────────────────────────────────────────

describe('withTimeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves with the function result when it finishes in time', async () => {
    const fn = () => Promise.resolve('fast');
    await expect(withTimeout(fn, 1000)).resolves.toBe('fast');
  });

  it('rejects with ReviewError AGENT_TIMEOUT when the function is too slow', async () => {
    const fn = () => new Promise<never>(() => {/* never resolves */});
    const promise = withTimeout(fn, 500, 'took too long');
    // Attach assertion BEFORE advancing timers to avoid unhandled rejection
    const assertion = expect(promise).rejects.toMatchObject({
      code: ErrorCodes.AGENT_TIMEOUT,
      message: 'took too long',
    });
    await vi.advanceTimersByTimeAsync(600);
    await assertion;
  });

  it('uses the default error message when none is provided', async () => {
    const fn = () => new Promise<never>(() => {});
    const promise = withTimeout(fn, 100);
    // Attach assertion BEFORE advancing timers to avoid unhandled rejection
    const assertion = expect(promise).rejects.toMatchObject({
      message: 'Operation timed out',
    });
    await vi.advanceTimersByTimeAsync(200);
    await assertion;
  });
});

// ─── RateLimiter ─────────────────────────────────────────────────────────────

describe('RateLimiter', () => {
  describe('construction', () => {
    it('uses DEFAULT_RATE_LIMITS when no config is provided', () => {
      const limiter = new RateLimiter();
      const status = limiter.getStatus();
      expect(status.availableRequests).toBe(DEFAULT_RATE_LIMITS.maxRequestsPerMinute);
    });

    it('applies partial config overrides', () => {
      const limiter = new RateLimiter({ maxRequestsPerMinute: 10 });
      const status = limiter.getStatus();
      expect(status.availableRequests).toBe(10);
    });
  });

  describe('canProceed', () => {
    it('returns true when no requests have been made', () => {
      const limiter = new RateLimiter();
      expect(limiter.canProceed(100)).toBe(true);
    });

    it('returns false when activeRequests equals maxConcurrent', async () => {
      const limiter = new RateLimiter({ maxConcurrent: 1, maxRequestsPerMinute: 50 });
      // await acquire so activeRequests is incremented before checking canProceed
      await limiter.acquire(100);
      expect(limiter.canProceed(100)).toBe(false);
      limiter.release();
    });
  });

  describe('acquire and release', () => {
    it('increments and decrements activeRequests correctly', async () => {
      const limiter = new RateLimiter({ maxConcurrent: 5 });
      await limiter.acquire(100);
      expect(limiter.getStatus().activeRequests).toBe(1);
      limiter.release();
      expect(limiter.getStatus().activeRequests).toBe(0);
    });

    it('records the request in the sliding window', async () => {
      const limiter = new RateLimiter();
      await limiter.acquire(500);
      const status = limiter.getStatus();
      expect(status.requestsInWindow).toBe(1);
      expect(status.tokensInWindow).toBe(500);
      limiter.release();
    });

    it('release does not go below 0 for activeRequests', () => {
      const limiter = new RateLimiter();
      limiter.release();
      expect(limiter.getStatus().activeRequests).toBe(0);
    });

    it('updates token count when release is called with actualTokens', async () => {
      const limiter = new RateLimiter();
      await limiter.acquire(1000);
      limiter.release(200);
      const status = limiter.getStatus();
      expect(status.tokensInWindow).toBe(200);
    });
  });

  describe('getStatus', () => {
    it('reports zero active requests on a fresh limiter', () => {
      const limiter = new RateLimiter();
      expect(limiter.getStatus().activeRequests).toBe(0);
    });

    it('reports availableTokens as maxTokensPerMinute minus tokensInWindow', async () => {
      const limiter = new RateLimiter({ maxTokensPerMinute: 1000 });
      await limiter.acquire(300);
      const status = limiter.getStatus();
      expect(status.availableTokens).toBe(700);
      limiter.release();
    });
  });
});

// ─── withRateLimit ────────────────────────────────────────────────────────────

describe('withRateLimit', () => {
  it('returns the function result', async () => {
    const limiter = new RateLimiter();
    const result = await withRateLimit(limiter, () => Promise.resolve('value'), 100);
    expect(result).toBe('value');
  });

  it('releases the slot even when the function throws', async () => {
    const limiter = new RateLimiter();
    await expect(
      withRateLimit(limiter, () => Promise.reject(new Error('boom')), 100)
    ).rejects.toThrow('boom');
    expect(limiter.getStatus().activeRequests).toBe(0);
  });
});

// ─── buildSdkEnv ─────────────────────────────────────────────────────────────

describe('buildSdkEnv', () => {
  it('returns an object', () => {
    const env = buildSdkEnv();
    expect(typeof env).toBe('object');
    expect(env).not.toBeNull();
  });

  it('only includes keys whose process.env value is defined', () => {
    const env = buildSdkEnv();
    for (const value of Object.values(env)) {
      expect(typeof value).toBe('string');
      expect(value.length).toBeGreaterThan(0);
    }
  });

  it('includes ANTHROPIC_API_KEY when set in process.env', () => {
    const original = process.env.ANTHROPIC_API_KEY;
    process.env.ANTHROPIC_API_KEY = 'test-key';
    const env = buildSdkEnv();
    expect(env.ANTHROPIC_API_KEY).toBe('test-key');
    if (original === undefined) delete process.env.ANTHROPIC_API_KEY;
    else process.env.ANTHROPIC_API_KEY = original;
  });

  it('does not include keys absent from process.env', () => {
    const original = process.env.AWS_SESSION_TOKEN;
    delete process.env.AWS_SESSION_TOKEN;
    const env = buildSdkEnv();
    expect(env.AWS_SESSION_TOKEN).toBeUndefined();
    if (original !== undefined) process.env.AWS_SESSION_TOKEN = original;
  });
});

// ─── getFullSdkEnv ───────────────────────────────────────────────────────────

describe('getFullSdkEnv', () => {
  it('returns an object with string values', () => {
    const env = getFullSdkEnv();
    expect(typeof env).toBe('object');
    for (const value of Object.values(env)) {
      expect(typeof value).toBe('string');
    }
  });

  it('excludes DEBUG from the returned environment', () => {
    const original = process.env.DEBUG;
    process.env.DEBUG = 'some-debug-value';
    const env = getFullSdkEnv();
    expect(env.DEBUG).toBeUndefined();
    if (original === undefined) delete process.env.DEBUG;
    else process.env.DEBUG = original;
  });

  it('excludes NODE_OPTIONS from the returned environment', () => {
    const original = process.env.NODE_OPTIONS;
    process.env.NODE_OPTIONS = '--max-old-space-size=512';
    const env = getFullSdkEnv();
    expect(env.NODE_OPTIONS).toBeUndefined();
    if (original === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = original;
  });

  it('does not mutate process.env', () => {
    process.env.DEBUG = 'keep-this';
    getFullSdkEnv();
    expect(process.env.DEBUG).toBe('keep-this');
    delete process.env.DEBUG;
  });
});