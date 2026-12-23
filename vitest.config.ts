import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/** The optimiser's compiled part, the way the server gets it: as a module that is ready to be started. */
const compiled = { name: 'compiled', enforce: 'pre' as const, load: (id: string) => (id.endsWith('.wasm') ? `import { readFileSync } from 'node:fs'; export default new WebAssembly.Module(readFileSync(${JSON.stringify(id)}));` : undefined) };

/** The outlines of the world, the way the server gets them: as bytes. */
const bytes = { name: 'bytes', enforce: 'pre' as const, load: (id: string) => (id.endsWith('.bin') ? `import { readFileSync } from 'node:fs'; export default new Uint8Array(readFileSync(${JSON.stringify(id)}));` : undefined) };

export default defineConfig({ plugins: [compiled, bytes], resolve: { alias: { '@shared': fileURLToPath(new URL('src/shared', import.meta.url)) } }, test: { include: ['test/**/*.test.ts', 'src/**/*.test.ts'], environment: 'node', testTimeout: 20_000, hookTimeout: 60_000, server: { deps: { inline: [/binding-wasm32-wasip1/] } } } });
