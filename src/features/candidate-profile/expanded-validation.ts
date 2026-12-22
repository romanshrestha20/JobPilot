import { z } from "zod";

const text = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => text(max).nullable().optional();
const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .nullable()
  .optional();

export const contactInputSchema = z.strictObject({
  phone: z
    .string()
    .trim()
    .regex(/^\+?[1-9][0-9 ()-]{6,30}$/)
    .nullable()
    .optional(),
  visibility: z.enum(["private", "application"]).default("private"),
});
export type ContactInput = z.infer<typeof contactInputSchema>;

export const preferenceInputSchema = z
  .strictObject({
    preferredJobTitles: z.array(text(120)).max(20).default([]),
    preferredIndustries: z.array(text(120)).max(20).default([]),
    employmentTypes: z
      .array(z.enum(["full_time", "part_time", "contract", "temporary", "internship", "freelance"]))
      .max(6)
      .default([]),
    preferredLocations: z.array(text(120)).max(20).default([]),
    availability: z
      .enum(["immediate", "notice_period", "specific_date", "not_looking"])
      .nullable()
      .optional(),
    noticePeriodDays: z.number().int().min(0).max(730).nullable().optional(),
    availableFrom: z.coerce.date().nullable().optional(),
    salaryMin: z.number().int().min(0).max(10_000_000).nullable().optional(),
    salaryMax: z.number().int().min(0).max(10_000_000).nullable().optional(),
    salaryCurrency: z
      .string()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional(),
    salaryPeriod: z.enum(["hourly", "monthly", "yearly"]).nullable().optional(),
  })
  .superRefine((value, ctx) => {
    if (
      value.salaryMin !== null &&
      value.salaryMax !== null &&
      value.salaryMin !== undefined &&
      value.salaryMax !== undefined &&
      value.salaryMin > value.salaryMax
    )
      ctx.addIssue({
        code: "custom",
        path: ["salaryMax"],
        message: "Salary maximum must be at least the minimum.",
      });
  });
export type PreferenceInput = z.infer<typeof preferenceInputSchema>;

export const certificationInputSchema = z.strictObject({
  name: text(160),
  issuer: optionalText(160),
  issuedMonth: month,
  expiresMonth: month,
  credentialUrl: z
    .url()
    .refine((value) => value.startsWith("https://"))
    .nullable()
    .optional(),
  credentialId: optionalText(160),
});
export type CertificationInput = z.infer<typeof certificationInputSchema>;
export const achievementInputSchema = z.strictObject({
  title: text(160),
  description: text(1200),
  achievedMonth: month,
  experienceId: z.uuid().nullable().optional(),
  projectId: z.uuid().nullable().optional(),
});
export type AchievementInput = z.infer<typeof achievementInputSchema>;
export const professionalLinkInputSchema = z.strictObject({
  kind: z.enum(["github", "linkedin", "portfolio", "website", "other"]),
  label: optionalText(80),
  url: z
    .url()
    .refine((value) => value.startsWith("https://"))
    .pipe(z.string().max(2048)),
});
export type ProfessionalLinkInput = z.infer<typeof professionalLinkInputSchema>;
