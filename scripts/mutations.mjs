const S = "shared/scoring.ts", D = "shared/edits.ts";
export const sets = {
  step1: {
    tests: { [S]: "tests/scoring.test.ts", [D]: "tests/edits.test.ts" },
    mutations: [
      [S, "NEUTRAL = 3", "NEUTRAL = 2"],
      [S, "CLOSE_GAP = 0.25", "CLOSE_GAP = 0.3"],
      [S, "FAIL_AT = 2", "FAIL_AT = 1"],
      [S, "low: avg(1)", "low: avg(2)"],
      [S, "if (out) return out;", ""],
      [S, "gap < CLOSE_GAP - EPS", "gap <= CLOSE_GAP + EPS"],
      [S, "|| first.unconfirmed.length > 0", ""],
      [S, "eligible.slice(1).some(", "eligible.slice(1, 2).some("],
      [S, "r.high! >= first.low! - EPS", "r.high! > first.low! + 0.5"],
      [S, "at >= 0 && at <= MAX_WEIGHT", "at > 0 && at < MAX_WEIGHT"],
      [S, "best.score - old.score! <= EPS", "best.score - old.score! < -EPS"],
      [S, "(f.weight * ((get(leader", "(1 * ((get(leader"],
      [D, "Math.round(n)", "Math.floor(n)"],
      [D, 'weightOrigin: "user" })', "})"],
      [D, "Math.max(f.weight, from.weight)", "f.weight"],
      [D, "f.dealbreaker || from.dealbreaker", "f.dealbreaker"],
      [D, "kept[at]!.value === null && moved.value !== null", "moved.value !== null"],
      [D, "scores: d.scores.filter((s) => s.optionId !== e.id) }", "}"],
      [D, "next.evidence = d.scores[at]!.evidence;", ""],
    ],
  },
};
