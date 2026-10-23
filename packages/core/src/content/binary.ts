// Files kept as bytes, not text: the design's snapshots and design files. A change carries them as base64.

import { createHash } from "node:crypto";

export const isBinaryPath = (path: string): boolean => /\.(png|jpe?g|webp|gif|pdf|pen)$/i.test(path);

/** The hash of a file's bytes, as a sign-off records a text's. */
export const bytesHash = (bytes: Uint8Array): string => "sha256:" + createHash("sha256").update(bytes).digest("hex");
