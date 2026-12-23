export type Origin = "ai" | "user";
export type ScoreValue = 1 | 2 | 3 | 4 | 5;

export interface Option {
  id: string;
  name: string;
  /** Earlier names, so a second AI run recognises renamed or merged items. */
  aliases: string[];
  origin: Origin;
  /** Sentence numbers in the rant that support this item. */
  evidence: number[];
}

export interface Factor {
  id: string;
  name: string;
  aliases: string[];
  /** Whole number, 0 to 10. */
  weight: number;
  weightOrigin: Origin;
  reason: string;
  /** A must-have: an option scoring 1 or 2 here is ruled out. */
  dealbreaker: boolean;
  dealbreakerOrigin: Origin;
  origin: Origin;
  evidence: number[];
}

export interface Score {
  optionId: string;
  factorId: string;
  /** 5 always means "better for you". null means unknown. */
  value: ScoreValue | null;
  origin: Origin;
  evidence: number[];
}

export interface Decision {
  id: string;
  title: string;
  /** The rant split into sentences; evidence numbers are indexes into this. */
  sentences: string[];
  options: Option[];
  factors: Factor[];
  scores: Score[];
  /** Names you removed, so a second AI run doesn't bring them back. */
  removed: string[];
  warnings: string[];
  /** Whether you've confirmed what the AI heard. */
  reviewed: boolean;
  /** The option you hoped for before seeing the result; null if you didn't know. Missing if you weren't asked. */
  gut?: string | null;
}
