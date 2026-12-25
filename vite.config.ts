import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));
export default defineConfig(({ command }) => ({
  root: at('src/web'), base: './', publicDir: 'public',
  // The server says where the app is mounted. While developing it is always at the top.
  plugins: [react(), { name: 'woff2 only', enforce: 'pre', transform: (code, id) => (/katex.*\.css$/.test(id) ? code.replace(/,\s*url\([^)]*\.(?:woff|ttf)\)\s*format\(["'][^"']+["']\)/g, '') : null) }, { name: 'mount', transformIndexHtml: (html, ctx) => {
    const out = command === 'serve' ? html.replace('<head>', '<head><base href="/">') : html;
    const face = ctx.bundle && Object.keys(ctx.bundle).find((k) => /^assets\/redaction-latin-400-normal-.*\.woff2$/.test(k));
    return face && ctx.filename.endsWith('index.html') ? out.replace('</head>', `  <link rel="preload" href="./${face}" as="font" type="font/woff2" crossorigin />\n  </head>`) : out;
  } }],
  resolve: { alias: { '@shared': at('src/shared') } },
  css: { modules: { localsConvention: 'camelCaseOnly' } },
  build: { outDir: process.env.SCRY_DIST ? `${process.env.SCRY_DIST}/web` : at('dist/web'), emptyOutDir: true, target: 'es2023', assetsInlineLimit: 0, chunkSizeWarningLimit: 700,
    // The app, and the public home page, which shares none of its weight.
    rollupOptions: { input: [at('src/web/index.html'), at('src/web/home.html')] } },
}));
