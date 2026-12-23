export function bundleServer(stdin?: { contents: string; resolveDir: string; loader: 'ts' }): Promise<string>;
/** The server as it goes to Cloudflare: small, with its source map in a file beside it. */
export function bundleRelease(): Promise<string>;
export function watchServer(changed: (code: string) => void): Promise<{ dispose(): Promise<void> }>;
