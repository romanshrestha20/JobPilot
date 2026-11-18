import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import type { EntryFieldsProps } from "./entry-section";

/**
 * Start and end month. `type="month"` submits `YYYY-MM`; browsers without a month picker show a
 * text box, so the hint gives the format the server accepts.
 */
export function MonthFields({
  idPrefix,
  values,
  errors,
  startRequired,
  endHint,
}: Pick<EntryFieldsProps, "idPrefix" | "values" | "errors"> & {
  startRequired: boolean;
  endHint: string;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FormField
        id={`${idPrefix}-start`}
        label={startRequired ? "Start month" : "Start month (optional)"}
        hint="For example 2024-05."
        error={errors.startMonth}
      >
        {(control) => (
          <Input
            {...control}
            name="startMonth"
            type="month"
            min="1950-01"
            max="2100-12"
            required={startRequired}
            defaultValue={values.startMonth}
          />
        )}
      </FormField>
      <FormField id={`${idPrefix}-end`} label="End month" hint={endHint} error={errors.endMonth}>
        {(control) => (
          <Input
            {...control}
            name="endMonth"
            type="month"
            min="1950-01"
            max="2100-12"
            defaultValue={values.endMonth}
          />
        )}
      </FormField>
    </div>
  );
}
