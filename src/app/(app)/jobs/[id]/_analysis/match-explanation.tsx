import Link from "next/link";
import { linkClass } from "@/components/ui/link";
import {
  ESTIMATE_NOTE,
  type MatchExplanation,
  type MatchSuggestions,
} from "@/features/job-matching";

/**
 * "Why this result": sentences written by code from the `match-v1` breakdown. Plain text only;
 * nothing here is model output, and no number appears that the breakdown does not contain.
 */
export function ExplanationSection({ explanation }: { explanation: MatchExplanation }) {
  if (explanation.sentences.length === 0) return null;
  return (
    <section aria-labelledby="match-why-heading" className="flex min-w-0 flex-col gap-2">
      <h3 id="match-why-heading" className="text-h3">
        Why this result
      </h3>
      <ul className="flex list-disc flex-col gap-1 pl-5 text-body">
        {explanation.sentences.map((sentence) => (
          <li key={sentence.text} className="wrap-anywhere">
            {sentence.text}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Shown when the analysis is out of date: the suggestions are of the same older analysis. */
export const STALE_SUGGESTIONS_NOTE =
  "Out of date: these suggestions and estimates use the analysis shown here, made from the older description.";

/**
 * "What could raise it": the missing and undescribed skills, each worded conditionally, with the
 * estimated score from re-running the scorer on a copied profile. Nothing is changed for the
 * user; the only action is a link to their own profile.
 */
export function SuggestionsSection({
  suggestions,
  stale,
}: {
  suggestions: MatchSuggestions;
  stale: boolean;
}) {
  // An empty profile is already handled by the "Add skills to your profile" prompt.
  if (suggestions.items.length === 0) return null;
  const anyEstimate = suggestions.items.some((item) => item.estimate !== null);

  return (
    <section aria-labelledby="match-suggestions-heading" className="flex min-w-0 flex-col gap-2">
      <h3 id="match-suggestions-heading" className="text-h3">
        What could raise this match
      </h3>
      {stale ? <p className="text-body-sm">{STALE_SUGGESTIONS_NOTE}</p> : null}
      <p className="text-body-sm text-muted-foreground">
        Only add what is true for you: your profile is what your CV and letter drafts are written
        from.
      </p>
      <ol className="flex flex-col gap-3">
        {suggestions.items.map((item) => (
          <li
            key={`${item.list}:${item.key}`}
            className="flex min-w-0 flex-col gap-1 rounded-md border border-border px-4 py-3"
          >
            <p className="text-body wrap-anywhere">{item.text}</p>
            <p className="text-body-sm text-muted-foreground wrap-anywhere">
              {item.list === "required" ? "Required" : "Preferred"} by the job: “{item.quote}”
            </p>
            {item.estimate ? (
              <p className="text-body-sm">
                Estimated score if applied: {item.estimate.estimated} (now {item.estimate.current})
              </p>
            ) : null}
          </li>
        ))}
      </ol>
      {suggestions.hiddenCount > 0 ? (
        <p className="text-body-sm text-muted-foreground">
          And {suggestions.hiddenCount} more in the skill lists below.
        </p>
      ) : null}
      {anyEstimate ? <p className="text-body-sm text-muted-foreground">{ESTIMATE_NOTE}</p> : null}
      <p>
        <Link href="/profile" className={linkClass}>
          Update your profile
        </Link>
      </p>
    </section>
  );
}
