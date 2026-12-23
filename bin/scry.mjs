#!/usr/bin/env node
// The `scry` command. Node runs src/cli as it is written; what it has read once it keeps, so the next start takes a few hundredths of a second.
import { enableCompileCache } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';

enableCompileCache(join(process.env.XDG_CACHE_HOME || join(homedir(), '.cache'), 'scry', 'code'));
const { main } = await import('../src/cli/main.ts');
process.exitCode = await main(process.argv.slice(2));
