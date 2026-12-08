import { describe, it, expect } from 'vitest';
import { ZodError } from 'zod';
import {
  CodeQualityResultSchema,
  TestCoverageResultSchema,
  RefactoringSuggestionSchema,
  CodeQualityResultJSONSchema,
  TestCoverageResultJSONSchema,
  RefactoringSuggestionJSONSchema,
} from '../src/types/analysis-results.js';
import {
  ReviewReportSchema,
  ReviewReportJSONSchema,
} from '../src/types/report-types.js';

// ─── Shared fixture builders ──────────────────────────────────────────────────

function makeIssue(overrides = {}) {
  return {
    line: 10,
    severity: 'high' as const,
    category: 'security' as const,
    description: 'SQL injection risk',
    suggestion: 'Use parameterized queries',
    ...overrides,
  };
}

function makeCodeQuality(overrides = {}) {
  return {
    file: 'src/api.ts',
    issues: [makeIssue()],
    overallScore: 75,
    summary: 'One high-severity security issue found.',
    ...overrides,
  };
}

function makeUntestedPath(overrides = {}) {
  return {
    type: 'function' as const,
    location: 'validateInput() at line 42',
    priority: 'high' as const,
    reasoning: 'Public API with no test.',
    suggestedTest: 'Call validateInput("") and expect false.',
    ...overrides,
  };
}

function makeTestCoverage(overrides = {}) {
  return {
    file: 'src/api.ts',
    hasTests: true,
    testFiles: ['tests/api.test.ts'],
    untestedPaths: [makeUntestedPath()],
    coverageEstimate: 60,
    summary: 'Some coverage gaps exist.',
    ...overrides,
  };
}

function makeSuggestion(overrides = {}) {
  return {
    type: 'modernize' as const,
    location: 'fetchData() at lines 5-12',
    impact: 'medium' as const,
    description: 'Uses .then() chains instead of async/await.',
    before: 'fetch(url).then(r => r.json())',
    after: 'await (await fetch(url)).json()',
    benefits: 'Flatter, easier-to-read code.',
    ...overrides,
  };
}

function makeRefactoring(overrides = {}) {
  return {
    file: 'src/api.ts',
    suggestions: [makeSuggestion()],
    summary: 'One modernization opportunity found.',
    ...overrides,
  };
}

function makeReviewReport(overrides = {}) {
  return {
    pullRequest: { owner: 'octocat', repo: 'Hello-World', number: 1 },
    fileReviews: [
      {
        file: 'src/api.ts',
        codeQuality: makeCodeQuality(),
        testCoverage: makeTestCoverage(),
        refactorings: makeRefactoring(),
      },
    ],
    summary: {
      totalFiles: 1,
      overallScore: 75,
      criticalIssues: 0,
      highPriorityTests: 1,
      refactoringOpportunities: 1,
    },
    recommendations: [
      {
        priority: 'high' as const,
        category: 'security',
        description: 'Fix SQL injection in src/api.ts.',
        files: ['src/api.ts'],
      },
    ],
    metadata: {
      analyzedAt: '2024-01-01T00:00:00.000Z',
      duration: 5000,
      agentVersions: { 'code-quality-analyzer': '1.0' },
    },
    ...overrides,
  };
}

// ─── CodeQualityResultSchema ──────────────────────────────────────────────────

describe('CodeQualityResultSchema', () => {
  describe('valid data', () => {
    it('parses a complete valid object', () => {
      expect(() => CodeQualityResultSchema.parse(makeCodeQuality())).not.toThrow();
    });

    it('parses with an empty issues array', () => {
      expect(() =>
        CodeQualityResultSchema.parse(makeCodeQuality({ issues: [] }))
      ).not.toThrow();
    });

    it('parses with overallScore of 0 (boundary)', () => {
      expect(() =>
        CodeQualityResultSchema.parse(makeCodeQuality({ overallScore: 0 }))
      ).not.toThrow();
    });

    it('parses with overallScore of 100 (boundary)', () => {
      expect(() =>
        CodeQualityResultSchema.parse(makeCodeQuality({ overallScore: 100 }))
      ).not.toThrow();
    });

    it('accepts all valid severity values', () => {
      const severities = ['critical', 'high', 'medium', 'low', 'info'] as const;
      for (const severity of severities) {
        expect(() =>
          CodeQualityResultSchema.parse(
            makeCodeQuality({ issues: [makeIssue({ severity })] })
          )
        ).not.toThrow();
      }
    });

    it('accepts all valid category values', () => {
      const categories = [
        'security', 'performance', 'maintainability',
        'style', 'bug-risk', 'best-practice',
      ] as const;
      for (const category of categories) {
        expect(() =>
          CodeQualityResultSchema.parse(
            makeCodeQuality({ issues: [makeIssue({ category })] })
          )
        ).not.toThrow();
      }
    });

    it('parses multiple issues correctly', () => {
      const result = CodeQualityResultSchema.parse(
        makeCodeQuality({
          issues: [
            makeIssue({ line: 1, severity: 'critical' }),
            makeIssue({ line: 2, severity: 'info', category: 'style' }),
          ],
        })
      );
      expect(result.issues).toHaveLength(2);
    });
  });

  describe('invalid data', () => {
    it('throws when file is missing', () => {
      const { file: _, ...noFile } = makeCodeQuality();
      expect(() => CodeQualityResultSchema.parse(noFile)).toThrow(ZodError);
    });

    it('throws when overallScore is below 0', () => {
      expect(() =>
        CodeQualityResultSchema.parse(makeCodeQuality({ overallScore: -1 }))
      ).toThrow(ZodError);
    });

    it('throws when overallScore is above 100', () => {
      expect(() =>
        CodeQualityResultSchema.parse(makeCodeQuality({ overallScore: 101 }))
      ).toThrow(ZodError);
    });

    it('throws when severity is an invalid enum value', () => {
      expect(() =>
        CodeQualityResultSchema.parse(
          makeCodeQuality({ issues: [makeIssue({ severity: 'fatal' })] })
        )
      ).toThrow(ZodError);
    });

    it('throws when category is an invalid enum value', () => {
      expect(() =>
        CodeQualityResultSchema.parse(
          makeCodeQuality({ issues: [makeIssue({ category: 'typo' })] })
        )
      ).toThrow(ZodError);
    });

    it('throws when issues is not an array', () => {
      expect(() =>
        CodeQualityResultSchema.parse(makeCodeQuality({ issues: 'none' }))
      ).toThrow(ZodError);
    });

    it('throws when issue line is not a number', () => {
      expect(() =>
        CodeQualityResultSchema.parse(
          makeCodeQuality({ issues: [makeIssue({ line: '10' })] })
        )
      ).toThrow(ZodError);
    });
  });
});

// ─── TestCoverageResultSchema ─────────────────────────────────────────────────

describe('TestCoverageResultSchema', () => {
  describe('valid data', () => {
    it('parses a complete valid object', () => {
      expect(() => TestCoverageResultSchema.parse(makeTestCoverage())).not.toThrow();
    });

    it('parses when hasTests is false with empty testFiles', () => {
      expect(() =>
        TestCoverageResultSchema.parse(
          makeTestCoverage({ hasTests: false, testFiles: [], untestedPaths: [] })
        )
      ).not.toThrow();
    });

    it('parses with coverageEstimate of 0 (boundary)', () => {
      expect(() =>
        TestCoverageResultSchema.parse(makeTestCoverage({ coverageEstimate: 0 }))
      ).not.toThrow();
    });

    it('parses with coverageEstimate of 100 (boundary)', () => {
      expect(() =>
        TestCoverageResultSchema.parse(makeTestCoverage({ coverageEstimate: 100 }))
      ).not.toThrow();
    });

    it('accepts all valid untestedPath type values', () => {
      const types = ['function', 'class', 'branch', 'edge-case'] as const;
      for (const type of types) {
        expect(() =>
          TestCoverageResultSchema.parse(
            makeTestCoverage({ untestedPaths: [makeUntestedPath({ type })] })
          )
        ).not.toThrow();
      }
    });

    it('accepts all valid priority values', () => {
      const priorities = ['critical', 'high', 'medium', 'low'] as const;
      for (const priority of priorities) {
        expect(() =>
          TestCoverageResultSchema.parse(
            makeTestCoverage({ untestedPaths: [makeUntestedPath({ priority })] })
          )
        ).not.toThrow();
      }
    });

    it('parses multiple test files', () => {
      const result = TestCoverageResultSchema.parse(
        makeTestCoverage({ testFiles: ['tests/a.test.ts', 'tests/b.test.ts'] })
      );
      expect(result.testFiles).toHaveLength(2);
    });
  });

  describe('invalid data', () => {
    it('throws when file is missing', () => {
      const { file: _, ...noFile } = makeTestCoverage();
      expect(() => TestCoverageResultSchema.parse(noFile)).toThrow(ZodError);
    });

    it('throws when hasTests is not a boolean', () => {
      expect(() =>
        TestCoverageResultSchema.parse(makeTestCoverage({ hasTests: 'yes' }))
      ).toThrow(ZodError);
    });

    it('throws when coverageEstimate is below 0', () => {
      expect(() =>
        TestCoverageResultSchema.parse(makeTestCoverage({ coverageEstimate: -1 }))
      ).toThrow(ZodError);
    });

    it('throws when coverageEstimate is above 100', () => {
      expect(() =>
        TestCoverageResultSchema.parse(makeTestCoverage({ coverageEstimate: 101 }))
      ).toThrow(ZodError);
    });

    it('throws when untestedPath type is invalid', () => {
      expect(() =>
        TestCoverageResultSchema.parse(
          makeTestCoverage({ untestedPaths: [makeUntestedPath({ type: 'method' })] })
        )
      ).toThrow(ZodError);
    });

    it('throws when untestedPath priority is invalid', () => {
      expect(() =>
        TestCoverageResultSchema.parse(
          makeTestCoverage({ untestedPaths: [makeUntestedPath({ priority: 'urgent' })] })
        )
      ).toThrow(ZodError);
    });

    it('throws when testFiles is not an array', () => {
      expect(() =>
        TestCoverageResultSchema.parse(makeTestCoverage({ testFiles: null }))
      ).toThrow(ZodError);
    });
  });
});

// ─── RefactoringSuggestionSchema ──────────────────────────────────────────────

describe('RefactoringSuggestionSchema', () => {
  describe('valid data', () => {
    it('parses a complete valid object', () => {
      expect(() => RefactoringSuggestionSchema.parse(makeRefactoring())).not.toThrow();
    });

    it('parses with an empty suggestions array', () => {
      expect(() =>
        RefactoringSuggestionSchema.parse(makeRefactoring({ suggestions: [] }))
      ).not.toThrow();
    });

    it('accepts all valid suggestion type values', () => {
      const types = [
        'extract-function', 'rename', 'modernize',
        'simplify', 'pattern-improvement',
      ] as const;
      for (const type of types) {
        expect(() =>
          RefactoringSuggestionSchema.parse(
            makeRefactoring({ suggestions: [makeSuggestion({ type })] })
          )
        ).not.toThrow();
      }
    });

    it('accepts all valid impact values', () => {
      const impacts = ['low', 'medium', 'high'] as const;
      for (const impact of impacts) {
        expect(() =>
          RefactoringSuggestionSchema.parse(
            makeRefactoring({ suggestions: [makeSuggestion({ impact })] })
          )
        ).not.toThrow();
      }
    });

    it('parses multiple suggestions', () => {
      const result = RefactoringSuggestionSchema.parse(
        makeRefactoring({
          suggestions: [
            makeSuggestion({ type: 'rename' }),
            makeSuggestion({ type: 'simplify' }),
          ],
        })
      );
      expect(result.suggestions).toHaveLength(2);
    });
  });

  describe('invalid data', () => {
    it('throws when file is missing', () => {
      const { file: _, ...noFile } = makeRefactoring();
      expect(() => RefactoringSuggestionSchema.parse(noFile)).toThrow(ZodError);
    });

    it('throws when suggestion type is invalid', () => {
      expect(() =>
        RefactoringSuggestionSchema.parse(
          makeRefactoring({ suggestions: [makeSuggestion({ type: 'delete' })] })
        )
      ).toThrow(ZodError);
    });

    it('throws when impact is invalid', () => {
      expect(() =>
        RefactoringSuggestionSchema.parse(
          makeRefactoring({ suggestions: [makeSuggestion({ impact: 'critical' })] })
        )
      ).toThrow(ZodError);
    });

    it('throws when before field is missing from a suggestion', () => {
      const { before: _, ...noBeforeField } = makeSuggestion();
      expect(() =>
        RefactoringSuggestionSchema.parse(
          makeRefactoring({ suggestions: [noBeforeField] })
        )
      ).toThrow(ZodError);
    });

    it('throws when suggestions is not an array', () => {
      expect(() =>
        RefactoringSuggestionSchema.parse(makeRefactoring({ suggestions: {} }))
      ).toThrow(ZodError);
    });
  });
});

// ─── ReviewReportSchema ───────────────────────────────────────────────────────

describe('ReviewReportSchema', () => {
  describe('valid data', () => {
    it('parses a complete valid report', () => {
      expect(() => ReviewReportSchema.parse(makeReviewReport())).not.toThrow();
    });

    it('parses with empty fileReviews array', () => {
      expect(() =>
        ReviewReportSchema.parse(
          makeReviewReport({
            fileReviews: [],
            summary: {
              totalFiles: 0,
              overallScore: 0,
              criticalIssues: 0,
              highPriorityTests: 0,
              refactoringOpportunities: 0,
            },
          })
        )
      ).not.toThrow();
    });

    it('parses with empty recommendations array', () => {
      expect(() =>
        ReviewReportSchema.parse(makeReviewReport({ recommendations: [] }))
      ).not.toThrow();
    });

    it('parses with multiple file reviews', () => {
      const fileReview = {
        file: 'src/other.ts',
        codeQuality: makeCodeQuality({ file: 'src/other.ts' }),
        testCoverage: makeTestCoverage({ file: 'src/other.ts' }),
        refactorings: makeRefactoring({ file: 'src/other.ts' }),
      };
      const result = ReviewReportSchema.parse(
        makeReviewReport({
          fileReviews: [
            makeReviewReport().fileReviews[0],
            fileReview,
          ],
          summary: {
            totalFiles: 2,
            overallScore: 75,
            criticalIssues: 0,
            highPriorityTests: 2,
            refactoringOpportunities: 2,
          },
        })
      );
      expect(result.fileReviews).toHaveLength(2);
    });

    it('accepts all valid recommendation priority values', () => {
      const priorities = ['critical', 'high', 'medium', 'low'] as const;
      for (const priority of priorities) {
        expect(() =>
          ReviewReportSchema.parse(
            makeReviewReport({
              recommendations: [
                { priority, category: 'security', description: 'Fix it.', files: [] },
              ],
            })
          )
        ).not.toThrow();
      }
    });

    it('parses overallScore of 0 (boundary)', () => {
      expect(() =>
        ReviewReportSchema.parse(
          makeReviewReport({
            summary: {
              totalFiles: 1,
              overallScore: 0,
              criticalIssues: 5,
              highPriorityTests: 0,
              refactoringOpportunities: 0,
            },
          })
        )
      ).not.toThrow();
    });

    it('records correct metadata fields', () => {
      const result = ReviewReportSchema.parse(makeReviewReport());
      expect(result.metadata.analyzedAt).toBe('2024-01-01T00:00:00.000Z');
      expect(result.metadata.duration).toBe(5000);
      expect(result.metadata.agentVersions).toEqual({ 'code-quality-analyzer': '1.0' });
    });
  });

  describe('invalid data', () => {
    it('throws when pullRequest owner is missing', () => {
      expect(() =>
        ReviewReportSchema.parse(
          makeReviewReport({ pullRequest: { repo: 'Hello-World', number: 1 } })
        )
      ).toThrow(ZodError);
    });

    it('throws when pullRequest number is not a number', () => {
      expect(() =>
        ReviewReportSchema.parse(
          makeReviewReport({ pullRequest: { owner: 'octocat', repo: 'Hello-World', number: '1' } })
        )
      ).toThrow(ZodError);
    });

    it('throws when summary is missing required fields', () => {
      expect(() =>
        ReviewReportSchema.parse(makeReviewReport({ summary: { totalFiles: 1 } }))
      ).toThrow(ZodError);
    });

    it('throws when recommendation priority is an invalid enum value', () => {
      expect(() =>
        ReviewReportSchema.parse(
          makeReviewReport({
            recommendations: [
              { priority: 'urgent', category: 'security', description: 'Fix it.', files: [] },
            ],
          })
        )
      ).toThrow(ZodError);
    });

    it('throws when metadata duration is not a number', () => {
      expect(() =>
        ReviewReportSchema.parse(
          makeReviewReport({
            metadata: {
              analyzedAt: '2024-01-01T00:00:00.000Z',
              duration: '5000',
              agentVersions: {},
            },
          })
        )
      ).toThrow(ZodError);
    });

    it('throws when fileReviews is not an array', () => {
      expect(() =>
        ReviewReportSchema.parse(makeReviewReport({ fileReviews: null }))
      ).toThrow(ZodError);
    });
  });
});

// ─── JSON Schema exports ──────────────────────────────────────────────────────

describe('JSON Schema exports', () => {
  it('CodeQualityResultJSONSchema is a valid JSON schema object', () => {
    expect(CodeQualityResultJSONSchema).toBeDefined();
    expect(typeof CodeQualityResultJSONSchema).toBe('object');
  });

  it('CodeQualityResultJSONSchema has type "object"', () => {
    expect((CodeQualityResultJSONSchema as Record<string, unknown>).type).toBe('object');
  });

  it('CodeQualityResultJSONSchema marks required properties', () => {
    const required = (CodeQualityResultJSONSchema as Record<string, unknown>).required;
    expect(Array.isArray(required)).toBe(true);
    expect(required).toContain('file');
    expect(required).toContain('issues');
    expect(required).toContain('overallScore');
    expect(required).toContain('summary');
  });

  it('TestCoverageResultJSONSchema is a valid JSON schema object', () => {
    expect(TestCoverageResultJSONSchema).toBeDefined();
    expect(typeof TestCoverageResultJSONSchema).toBe('object');
    expect((TestCoverageResultJSONSchema as Record<string, unknown>).type).toBe('object');
  });

  it('TestCoverageResultJSONSchema marks required properties', () => {
    const required = (TestCoverageResultJSONSchema as Record<string, unknown>).required;
    expect(Array.isArray(required)).toBe(true);
    expect(required).toContain('file');
    expect(required).toContain('hasTests');
    expect(required).toContain('testFiles');
    expect(required).toContain('coverageEstimate');
  });

  it('RefactoringSuggestionJSONSchema is a valid JSON schema object', () => {
    expect(RefactoringSuggestionJSONSchema).toBeDefined();
    expect(typeof RefactoringSuggestionJSONSchema).toBe('object');
    expect((RefactoringSuggestionJSONSchema as Record<string, unknown>).type).toBe('object');
  });

  it('RefactoringSuggestionJSONSchema marks required properties', () => {
    const required = (RefactoringSuggestionJSONSchema as Record<string, unknown>).required;
    expect(Array.isArray(required)).toBe(true);
    expect(required).toContain('file');
    expect(required).toContain('suggestions');
    expect(required).toContain('summary');
  });

  it('ReviewReportJSONSchema is a valid JSON schema object', () => {
    expect(ReviewReportJSONSchema).toBeDefined();
    expect(typeof ReviewReportJSONSchema).toBe('object');
    expect((ReviewReportJSONSchema as Record<string, unknown>).type).toBe('object');
  });

  it('ReviewReportJSONSchema marks required top-level properties', () => {
    const required = (ReviewReportJSONSchema as Record<string, unknown>).required;
    expect(Array.isArray(required)).toBe(true);
    expect(required).toContain('pullRequest');
    expect(required).toContain('fileReviews');
    expect(required).toContain('summary');
    expect(required).toContain('recommendations');
    expect(required).toContain('metadata');
  });
});
