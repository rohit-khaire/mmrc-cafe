/** Reads the caterer's code from a scanned link. Only the code is used, so a foreign link can't take anyone elsewhere. */
export function readPayToken(text: string): string | null {
  try {
    return /^\/pay\/([\w-]{8,64})$/.exec(new URL(text).pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}
