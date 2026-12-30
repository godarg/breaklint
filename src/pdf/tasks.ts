/** Which module does which task. Loaded only in the child. */

import type { PdfTaskName } from "./bounded-task.ts";
import type { PdfTaskModule } from "./task-protocol.ts";

export const PDF_TASKS: Readonly<Record<PdfTaskName, () => Promise<PdfTaskModule>>> = {
  "count-pages": () => import("./count-pages.ts"),
};
