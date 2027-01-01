/** Whitespace, soft hyphens and Paged.js's split hyphen (U+2011) never decide whether text printed. */
export function printedKey(value: string): string {
  return value.replace(/[\s\u00ad\u2011]+/gu, "");
}
