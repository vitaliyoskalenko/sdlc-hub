// Which of the spec's answered questions an open item of a team's design is about, so Settle… offers only that answer.
// A team's design often repeats a spec question as its own open item ("Spec §8: threshold per product or per variant");
// the two then share several words that carry meaning. One or two shared words are chance.

const STOP = new Set(
  "about after also been before default does each every from have into just more must only over such than that their them then there these they this those under until what when where which while will with without would your design decision feature override spec item".split(" "),
);

/** The words of a text that carry meaning, plural and possessive endings dropped. */
function words(text: string): Set<string> {
  return new Set(
    (text.toLowerCase().match(/[a-z]{4,}/g) ?? [])
      .map((w) => w.replace(/'s$/, "").replace(/(?<=[a-z]{3})s$/, ""))
      .filter((w) => w.length >= 4 && !STOP.has(w)),
  );
}

/** At least this many shared words make an item and a question one subject. */
const SHARED = 4;

export function answersFor<Q extends { text: string; answer?: string }>(item: string, answered: Q[]): Q[] {
  const mine = words(item);
  return answered.filter((q) => !!q.answer && [...words(q.text)].filter((w) => mine.has(w)).length >= SHARED);
}
