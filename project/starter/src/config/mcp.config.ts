/**
 * Model Context Protocol (MCP) server configurations
 *
 * Required MCP Servers:
 * 1. GitHub - For PR/repo operations
 * 2. ESLint - For code linting and style analysis
 *
 * Documentation:
 * - MCP Protocol: https://modelcontextprotocol.io
 * - GitHub MCP: https://github.com/github/github-mcp-server
 * - ESLint MCP: https://eslint.org/docs/latest/use/mcp
 */

export const mcpServersConfig = {
  /**
   * GitHub MCP Server
   * Provides tools for GitHub API operations
   *
   * Uses pre-installed binary at /usr/local/bin/mcp-server-github
   * (installed as root to /usr/local/lib/node_modules for all students)
   */
  github: {
    type: 'stdio' as const,
    command: '/usr/local/bin/mcp-server-github',
    args: [],
    env: { GITHUB_PERSONAL_ACCESS_TOKEN: process.env.GITHUB_TOKEN || '' }
  },

  /**
   * ESLint MCP Server
   * Provides tools for linting and code quality analysis
   *
   * Uses pre-installed binary at /usr/local/bin/mcp
   * (installed as root to /usr/local/lib/node_modules for all students)
   */
  eslint: {
    type: 'stdio' as const,
    command: '/usr/local/bin/mcp',
    args: [],
    env: {}
  }
};
