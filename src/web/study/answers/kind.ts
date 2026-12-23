import type { RefObject } from 'react';
import type { Body, Question, QuestionKind } from '../../../shared/types';
import type { Sitting, Told, View } from '../sitting';

/** What every way of answering is given. Before an answer it is something to answer with; afterwards it shows how that went, in the same place. */
export interface Kind<K extends QuestionKind> {
  q: Question; body: Extract<Body, { kind: K }>; it: Sitting; v: View; told: Told | null;
  /** How loud their voice is. The dust moves with it. */ level: RefObject<number>;
  /** Names likely to come up, for a transcript. Never the answer. */ about: string;
  /** Where the picture is. What needs more room than words is put there instead. */ slot: RefObject<HTMLElement | null>;
  /** The end of the quiet row, for tools that belong to this kind. */ aside: HTMLElement | null;
}
