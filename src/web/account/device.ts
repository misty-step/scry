/** What this device is and can do. A phone cannot be asked how its own browser puts an app on the Home Screen, so here, and only here, its name is read. */
const { userAgent } = navigator;
/** iPads say they are Macs, but no Mac has a touch screen. */
export const isApple = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && navigator.maxTouchPoints > 1);
export const isPad = isApple && !/iPhone|iPod/.test(userAgent);
/** The version of Safari, which is the version of iOS. Other browsers on an iPhone do not say. */
export const safari = isApple ? Number(/Version\/(\d+(?:\.\d+)?)/.exec(userAgent)?.[1] ?? 0) : 0;
export const isAndroid = /Android/.test(userAgent);
/** Opened from the Home Screen or the dock, in a window of its own. */
export const installed = () => matchMedia('(display-mode: standalone), (display-mode: minimal-ui), (display-mode: fullscreen)').matches || (navigator as { standalone?: boolean }).standalone === true;
/** What someone would call this device. */
export const deviceName = () => /iPhone/.test(userAgent) ? 'iPhone' : isPad ? 'iPad' : isAndroid ? 'Android' : /Macintosh/.test(userAgent) ? 'Mac' : /Windows/.test(userAgent) ? 'Windows' : /CrOS/.test(userAgent) ? 'Chromebook' : /Linux/.test(userAgent) ? 'Linux' : 'This device';
