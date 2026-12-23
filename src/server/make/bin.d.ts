/** The build carries these files as bytes. */
declare module '*.bin' { const bytes: Uint8Array<ArrayBuffer>; export default bytes; }
