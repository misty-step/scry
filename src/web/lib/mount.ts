/** Where the app is mounted, with both slashes: "/" or "/scry/". The page says so in its <base>. */
export const mount = new URL(document.querySelector('base')?.getAttribute('href') ?? '/', location.origin).pathname;
/** An address inside the app or its server. */
export const at = (path: string) => mount + path.replace(/^\//, '');
