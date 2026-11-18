import { Checkbox } from "@/components/ui/checkbox";
import { FieldGroup } from "@/components/ui/form-field";
import type { LinkedSkill } from "../entry-fields";

/**
 * Which of the candidate's own skills they used in an entry. Drafts may name a skill next to this
 * piece of work only when it is linked here or written in the entry's own text.
 */
export function SkillPicker({
  idPrefix,
  skills,
  selected,
  error,
}: {
  idPrefix: string;
  skills: LinkedSkill[];
  /** Selected skill ids, joined by commas (the form value). */
  selected: string;
  error?: string;
}) {
  const chosen = new Set(selected.split(",").filter(Boolean));
  return (
    <FieldGroup id={`${idPrefix}-skills`} legend="Skills you used (optional)" error={error}>
      {skills.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">
          Add skills further down the page to link them here.
        </p>
      ) : (
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {skills.map((skill) => (
            <Checkbox
              key={skill.id}
              name="skillIds"
              value={skill.id}
              label={skill.name}
              defaultChecked={chosen.has(skill.id)}
            />
          ))}
        </div>
      )}
    </FieldGroup>
  );
}

/** The linked skills in an entry's read view. */
export function LinkedSkills({ skills }: { skills: LinkedSkill[] }) {
  if (skills.length === 0) return null;
  return (
    <p className="text-body-sm wrap-anywhere">
      <span className="font-medium">Skills used: </span>
      {skills.map((skill) => skill.name).join(", ")}
    </p>
  );
}
