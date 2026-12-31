/** Task `count-pages`: how many pages each PDF has, in the caller's order. */

import type { PdfTaskContext } from "./task-protocol.ts";

export type CountPagesResult = { name: string; pages: number }[];

export async function run(context: PdfTaskContext): Promise<{ value: CountPagesResult }> {
  const value: CountPagesResult = [];
  for (const name of context.files) value.push({ name, pages: (await context.openPdf(name)).numPages });
  return { value };
}
