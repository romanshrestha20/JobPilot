import type { ZodError, ZodType } from "zod";
import {
  achievementInputSchema,
  certificationInputSchema,
  contactInputSchema,
  preferenceInputSchema,
  professionalLinkInputSchema,
  type AchievementInput,
  type CertificationInput,
  type ContactInput,
  type PreferenceInput,
  type ProfessionalLinkInput,
} from "./expanded-validation";
import type { ExpandedProfileRepository } from "./expanded-repository";

type Issues = ZodError["issues"];
export type ExpandedProfileResult<T> = { ok: true; value: T } | { ok: false; errors: Issues };

export function createExpandedProfileService(repository: ExpandedProfileRepository) {
  const validate = <T>(schema: ZodType<T>, input: unknown): ExpandedProfileResult<T> => {
    const parsed = schema.safeParse(input);
    return parsed.success
      ? { ok: true, value: parsed.data }
      : { ok: false, errors: parsed.error.issues };
  };
  return {
    getMyExpandedProfile: (user: { id: string }) => repository.get(user.id),
    async saveContact(user: { id: string }, input: unknown) {
      const result = validate<ContactInput>(contactInputSchema, input);
      return result.ok
        ? { ok: true as const, value: await repository.upsertContact(user.id, result.value) }
        : result;
    },
    async savePreferences(user: { id: string }, input: unknown) {
      const result = validate<PreferenceInput>(preferenceInputSchema, input);
      return result.ok
        ? { ok: true as const, value: await repository.upsertPreferences(user.id, result.value) }
        : result;
    },
    async addCertification(user: { id: string }, input: unknown) {
      const result = validate<CertificationInput>(certificationInputSchema, input);
      return result.ok
        ? { ok: true as const, value: await repository.addCertification(user.id, result.value) }
        : result;
    },
    removeCertification: (user: { id: string }, id: string) =>
      repository.removeCertification(user.id, id),
    async addAchievement(user: { id: string }, input: unknown) {
      const result = validate<AchievementInput>(achievementInputSchema, input);
      return result.ok
        ? { ok: true as const, value: await repository.addAchievement(user.id, result.value) }
        : result;
    },
    removeAchievement: (user: { id: string }, id: string) =>
      repository.removeAchievement(user.id, id),
    async addProfessionalLink(user: { id: string }, input: unknown) {
      const result = validate<ProfessionalLinkInput>(professionalLinkInputSchema, input);
      return result.ok
        ? { ok: true as const, value: await repository.addProfessionalLink(user.id, result.value) }
        : result;
    },
    removeProfessionalLink: (user: { id: string }, id: string) =>
      repository.removeProfessionalLink(user.id, id),
  };
}
