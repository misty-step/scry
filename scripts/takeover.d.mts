import type { Taken } from '../src/server/bring/v1/takeover.ts';
/** Fill the new tables of a copy from its old ones. Throws an error with `why` when it finds something it does not understand. */
export function run(file: string, options?: { sql?: string; accept?: string[] }): Promise<Taken>;
/** Every statement that makes the new tables. */
export function tables(): string[];
