export interface LiveSpec { file: string; leaves: number; alone?: boolean }
export interface LiveOutcome { validationError: string | null }
export function runPool<S extends LiveSpec, O extends LiveOutcome>(specs: readonly S[], jobs: number, runOne: (spec: S) => Promise<O>): Promise<{ spec: S; outcome: O }[]>;
export function liveJobs(env: Record<string, string | undefined>): number;
