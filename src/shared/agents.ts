import pkg from '../../package.json' with { type: 'json' };

/** The page, CLI, health check, MCP and OpenAPI all announce the package version. */
export const VERSION = pkg.version;
