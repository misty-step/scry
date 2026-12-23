import type { Hono } from 'hono';
import type { App } from '../app.ts';
import * as connect from './connect/oauth.ts';
import { llms, openapi, skillFile } from './describe.ts';
import { mcp } from './mcp.ts';

/** Scry for programs: MCP, the way to connect to it, and the pages they read first. */
export function routes(app: Hono<App>) {
  app.all('/mcp', mcp);
  connect.routes(app);
  app.get('/skill.md', skillFile);
  app.get('/openapi.json', openapi);
  for (const path of ['/llms.txt', '/agents.md']) app.get(path, llms);
}
