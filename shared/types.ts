export type Origin = "ai" | "user";
export type ScoreValue = 1 | 2 | 3 | 4 | 5;

/** One way an option could turn out. */
export interface Outcome {
  id: string;
  name: string;
  /** Percent, 0 to 100. null means nobody has said. */
  chance: number | null;
  /** Only the scores that differ from the option's shared ones, by factor. null means unknown. */
  scores: Record<string, ScoreValue | null>;
  origin: Origin;
  evidence: number[];
}

export interface Option {
  id: string;
  name: string;
  /** Earlier names, so a second AI run recognises renamed or merged items. */
  aliases: string[];
  origin: Origin;
  /** Sentence numbers in the rant that support this item. */
  evidence: number[];
  /** Two or more ways it could turn out. An empty list means you said it can only go one way. */
  outcomes?: Outcome[];
}

export interface Factor {
  id: string;
  name: string;
  aliases: string[];
  /** Whole number, 0 to 10. */
  weight: number;
  weightOrigin: Origin;
  reason: string;
  /** What the AI noted while judging the weight, in its own words. */
  notes?: string;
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
  /** What the AI noted while judging this, in its own words. */
  notes?: string;
  /** The AI gave a score but no sentence to back it up, so it was left unknown. */
  unbacked?: true;
}

export interface Decision {
  id: string;
  title: string;
  /** Missing on older decisions, where nobody knows; their title is kept. */
  titleOrigin?: Origin;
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
  /** Pairs of factors you said are different things, by id, so you aren’t asked again. */
  apart?: [string, string][];
}
