/**
 * What laid a document out, read from any readable report or snapshot. The only place that knows the
 * field older artefacts carry instead: `pagedjsVersion`, up to Report 6 and Snapshot 8.
 */

import { IS } from "./enums.ts";
import type { LayoutEngine } from "./enums.ts";
import type { LayoutSource } from "./types.ts";

/** A blank version names none, as an empty one does. */
const isVersion = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/** Whether a value names an engine this build knows and a version. */
export function isLayoutSource(value: unknown): value is LayoutSource {
  if (value === null || typeof value !== "object") return false;
  const { engine, version } = value as Record<string, unknown>;
  return typeof engine === "string" && IS.layoutEngine.has(engine) && isVersion(version);
}

/**
 * The layout source of a report's `environment` or a snapshot's `meta`; null when it names none. A
 * new field that is present and unusable is null too: the old field beside it must not vouch for it.
 */
export function layoutSourceOf(holder: { layoutSource?: unknown; pagedjsVersion?: unknown }): LayoutSource | null {
  if (holder.layoutSource !== undefined) return isLayoutSource(holder.layoutSource) ? holder.layoutSource : null;
  const version = holder.pagedjsVersion;
  return isVersion(version) ? { engine: "pagedjs", version } : null;
}

/** The same for a report of a known schema: since Report 7 only the new field names a layout source. */
export function reportLayoutSource(report: { schemaVersion: number; environment: { layoutSource?: unknown; pagedjsVersion?: unknown } }): LayoutSource | null {
  return report.schemaVersion >= 7 && report.environment.layoutSource === undefined ? null : layoutSourceOf(report.environment);
}

const ENGINE_NAMES: Readonly<Record<LayoutEngine, string>> = { pagedjs: "Paged.js" };

/** `Paged.js 0.4.3`. */
export function layoutSourceLabel(source: LayoutSource): string {
  return `${ENGINE_NAMES[source.engine]} ${source.version}`;
}
