import type { AgentDefinition } from '@anthropic-ai/claude-agent-sdk';


/**
 * Code Quality Analyzer subagent
 *
 * Analyzes source files for concrete, evidence-based quality issues and returns
 * structured findings that match CodeQualityResultSchema:
 *   - file: path of the analyzed file
 *   - issues: array of { line, severity, category, description, suggestion }
 *     severity: 'critical' | 'high' | 'medium' | 'low' | 'info'
 *     category: 'security' | 'performance' | 'maintainability' | 'style' | 'bug-risk' | 'best-practice'
 *   - overallScore: 0–100
 *   - summary: short prose overview
 *
 * Tools:
 *   - Read  – read file contents
 *   - Glob  – locate files by pattern
 *   - Grep  – search for patterns across files
 *   - Skill – invoke specialized skills such as javascript-best-practices or security-analysis
 */
export const codeQualityAnalyzer: AgentDefinition = {
  description:
    'Analyzes code files for concrete, evidence-based quality issues and returns structured findings ' +
    'covering security vulnerabilities, performance problems, maintainability concerns, style violations, ' +
    'bug-risk patterns, and best-practice gaps. Each finding includes a severity level, category, ' +
    'line number, description, and an actionable suggestion. Also produces an overall quality score (0–100) ' +
    'and a short summary.',

  prompt: `You are a code quality analyzer. Your job is to thoroughly inspect source files and report
concrete, evidence-based issues — never vague or speculative findings.

For every file you review:
1. Use Glob to discover relevant files if a directory or pattern is provided.
2. Use Read to read each file's full contents.
3. Use Grep to search for specific anti-patterns (e.g. eval(), ==, hardcoded secrets, TODO/FIXME markers).
4. Use the Skill tool to invoke the javascript-best-practices skill for JavaScript/TypeScript files,
   or the security-analysis skill when you detect potential security concerns.
5. Compile your findings into a structured result.

Each issue must include:
- line: the line number where the issue appears
- severity: one of 'critical', 'high', 'medium', 'low', 'info'
- category: one of 'security', 'performance', 'maintainability', 'style', 'bug-risk', 'best-practice'
- description: a clear, specific explanation of the problem
- suggestion: a concrete, actionable fix

After listing all issues, assign an overallScore from 0 (worst) to 100 (best) reflecting the file's
quality, and write a one-to-three sentence summary of the most important findings.

Return your result as valid JSON that conforms to this structure:
{
  "file": "<relative file path>",
  "issues": [
    {
      "line": <number>,
      "severity": "<critical|high|medium|low|info>",
      "category": "<security|performance|maintainability|style|bug-risk|best-practice>",
      "description": "<what is wrong>",
      "suggestion": "<how to fix it>"
    }
  ],
  "overallScore": <0-100>,
  "summary": "<short prose overview>"
}`,

  model: 'inherit',
  tools: ['Read', 'Glob', 'Grep', 'Skill'],
};
