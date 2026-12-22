import { z } from "zod";

const nonBlank = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => nonBlank(max).nullable().optional();
const boundedList = (maxItems: number, maxText: number) =>
  z.array(nonBlank(maxText)).max(maxItems).default([]);
const month = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Use YYYY-MM.")
  .nullable()
  .optional();
const httpsUrl = z
  .url()
  .refine((value) => value.startsWith("https://"), "Use an HTTPS URL.")
  .nullable()
  .optional();

export const EMPLOYMENT_TYPES = [
  "full_time",
  "part_time",
  "contract",
  "temporary",
  "internship",
  "freelance",
] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const AVAILABILITY_VALUES = [
  "immediate",
  "notice_period",
  "specific_date",
  "not_looking",
] as const;
export type Availability = (typeof AVAILABILITY_VALUES)[number];

export const SALARY_PERIODS = ["hourly", "monthly", "yearly"] as const;
export type SalaryPeriod = (typeof SALARY_PERIODS)[number];

export const CONTACT_VISIBILITIES = ["private", "application"] as const;

export const contactInputSchema = z.strictObject({
  phone: z
    .string()
    .trim()
    .regex(/^\+?[1-9][0-9 ()-]{6,30}$/, "Enter a valid phone number.")
    .nullable()
    .optional(),
  visibility: z.enum(CONTACT_VISIBILITIES).default("private"),
});
export type ContactInput = z.infer<typeof contactInputSchema>;

export const preferenceInputSchema = z
  .strictObject({
    preferredJobTitles: boundedList(20, 120),
    preferredIndustries: boundedList(20, 120),
    employmentTypes: z.array(z.enum(EMPLOYMENT_TYPES)).max(6).default([]),
    preferredLocations: boundedList(20, 120),
    availability: z.enum(AVAILABILITY_VALUES).nullable().optional(),
    noticePeriodDays: z.number().int().min(0).max(730).nullable().optional(),
    availableFrom: z.coerce.date().nullable().optional(),
    salaryMin: z.number().int().min(0).max(10_000_000).nullable().optional(),
    salaryMax: z.number().int().min(0).max(10_000_000).nullable().optional(),
    salaryCurrency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/, "Use a three-letter uppercase currency code.")
      .nullable()
      .optional(),
    salaryPeriod: z.enum(SALARY_PERIODS).nullable().optional(),
  })
  .superRefine((value, context) => {
    if (
      value.salaryMin !== null &&
      value.salaryMin !== undefined &&
      value.salaryMax !== null &&
      value.salaryMax !== undefined &&
      value.salaryMin > value.salaryMax
    ) {
      context.addIssue({
        code: "custom",
        path: ["salaryMax"],
        message: "Salary maximum must be at least the minimum.",
      });
    }
    if (
      value.availability === "notice_period" &&
      (value.noticePeriodDays === null || value.noticePeriodDays === undefined)
    ) {
      context.addIssue({
        code: "custom",
        path: ["noticePeriodDays"],
        message: "Enter the notice period.",
      });
    }
    if (
      value.availability === "specific_date" &&
      (value.availableFrom === null || value.availableFrom === undefined)
    ) {
      context.addIssue({
        code: "custom",
        path: ["availableFrom"],
        message: "Enter the available date.",
      });
    }
  });
export type PreferenceInput = z.infer<typeof preferenceInputSchema>;

export const certificationInputSchema = z
  .strictObject({
    name: nonBlank(160),
    issuer: optionalText(160),
    issuedMonth: month,
    expiresMonth: month,
    credentialUrl: httpsUrl,
    credentialId: optionalText(160),
  })
  .superRefine((value, context) => {
    if (value.issuedMonth && value.expiresMonth && value.expiresMonth < value.issuedMonth) {
      context.addIssue({
        code: "custom",
        path: ["expiresMonth"],
        message: "Expiry cannot precede issue date.",
      });
    }
  });
export type CertificationInput = z.infer<typeof certificationInputSchema>;

export const achievementInputSchema = z.strictObject({
  title: nonBlank(160),
  description: nonBlank(1_200),
  achievedMonth: month,
  experienceId: z.uuid().nullable().optional(),
  projectId: z.uuid().nullable().optional(),
});
export type AchievementInput = z.infer<typeof achievementInputSchema>;

export const PROFESSIONAL_LINK_KINDS = [
  "github",
  "linkedin",
  "portfolio",
  "website",
  "other",
] as const;

export const professionalLinkInputSchema = z.strictObject({
  kind: z.enum(PROFESSIONAL_LINK_KINDS),
  label: optionalText(80),
  url: z
    .url()
    .refine((value) => value.startsWith("https://"), "Use an HTTPS URL.")
    .pipe(z.string().max(2_048)),
});
export type ProfessionalLinkInput = z.infer<typeof professionalLinkInputSchema>;

export const expandedProfileInputSchema = z.strictObject({
  contact: contactInputSchema.optional(),
  preferences: preferenceInputSchema.optional(),
  certifications: z.array(certificationInputSchema).max(20).default([]),
  achievements: z.array(achievementInputSchema).max(50).default([]),
  professionalLinks: z.array(professionalLinkInputSchema).max(20).default([]),
});
export type ExpandedProfileInput = z.infer<typeof expandedProfileInputSchema>;

export const PROFILE_TARGET_KINDS = [
  "profile",
  "contact",
  "preference",
  "skill",
  "experience",
  "education",
  "project",
  "certification",
  "achievement",
  "professional_link",
] as const;
export type ProfileTargetKind = (typeof PROFILE_TARGET_KINDS)[number];
