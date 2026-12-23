/** What went wrong, said to a person, and the number a script gets. */
import type { FaultCode } from '../server/env.ts';

export const EXIT = { fine: 0, broken: 1, usage: 2, signedOut: 3, notFound: 4, refused: 5, plan: 6, unavailable: 7, stopped: 130 } as const;
/** The number for each code a Scry answers with. */
export const EXIT_OF: Record<FaultCode, number> = { bad_input: EXIT.usage, signed_out: EXIT.signedOut, not_found: EXIT.notFound, read_only: EXIT.refused, clash: EXIT.refused, too_much: EXIT.refused, plan: EXIT.plan, slow_down: EXIT.unavailable, model: EXIT.unavailable, busy: EXIT.unavailable };

export class Trouble extends Error {
  readonly exit: number; readonly fix: string; readonly code: string;
  constructor(exit: number, message: string, fix = '', code = '') { super(message); this.exit = exit; this.fix = fix; this.code = code; }
}
