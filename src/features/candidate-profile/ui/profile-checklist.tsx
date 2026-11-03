import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { linkClass } from "@/components/ui/link";
import type { ProfileCompleteness } from "../completeness";

const SECTION_LABELS = {
  about: "About you",
  experience: "Experience",
  projects: "Projects",
  skills: "Skills",
} as const;

/**
 * What the profile still lacks, with a link to the section that adds it. A checklist, not a
 * score: it is computed on read, never stored, and feeds nothing else.
 */
export function ProfileChecklist({ completeness }: { completeness: ProfileCompleteness }) {
  const { items, done, total } = completeness;
  return (
    <Card role="region" aria-labelledby="profile-checklist-heading">
      <CardHeader>
        <CardTitle id="profile-checklist-heading">Profile checklist</CardTitle>
        <CardDescription>
          {done === total
            ? `All ${total} done. Keep your entries up to date as you gain experience.`
            : `${done} of ${total} done. Every section is optional; a fuller profile gives better matches and drafts.`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="flex flex-col gap-2" aria-label="Checklist items">
          {items.map((item) => (
            <li key={item.key} className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge tone={item.done ? "success" : "neutral"}>{item.done ? "Done" : "To do"}</Badge>
              <span className="text-body-sm">{item.label}</span>
              {!item.done && (
                <a href={`#${item.section}`} className={`text-body-sm ${linkClass}`}>
                  Go to {SECTION_LABELS[item.section]}
                </a>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
