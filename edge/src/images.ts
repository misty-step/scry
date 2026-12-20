import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";

// D1 stores the digest, never the large PNG. Neither an HTTP parameter nor a
// snapshot-supplied path can select another library's object.
export function imageKey(owner: string, hash: string) {
  if (!/^[1-9]\d*$/.test(owner) || !/^[0-9a-f]{64}$/.test(hash))
    throw new Error("invalid image reference");
  return `private/${owner}/images/${hash}`;
}
export function digest(data: Uint8Array) {
  return createHash("sha256").update(data).digest("hex");
}
export type ReadImage = (key: string) => Promise<ArrayBuffer | null>;
export async function readImage(read: ReadImage, owner: string, hash: string) {
  const data = await read(imageKey(owner, hash));
  if (!data) throw new Error("missing private image");
  const bytes = Buffer.from(data);
  if (digest(bytes) !== hash)
    throw new Error("private image checksum mismatch");
  return bytes;
}
