"use server";

import { revalidatePath } from "next/cache";
import {
  addMyAchievement,
  addMyCertification,
  addMyProfessionalLink,
  removeMyAchievement,
  removeMyCertification,
  removeMyProfessionalLink,
  saveMyContact,
  saveMyPreferences,
} from "@/features/candidate-profile";
import { requireUser } from "@/features/identity/server";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" && value.trim() ? value.trim() : null;
};
const list = (form: FormData, key: string) =>
  (text(form, key) ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

export async function saveContactAction(form: FormData) {
  const user = await requireUser();
  await saveMyContact(user, {
    phone: text(form, "phone"),
    visibility: text(form, "visibility") ?? "private",
  });
  revalidatePath("/profile");
}

export async function savePreferencesAction(form: FormData) {
  const user = await requireUser();
  const number = (key: string) => {
    const value = text(form, key);
    return value === null ? null : Number(value);
  };
  await saveMyPreferences(user, {
    preferredJobTitles: list(form, "preferredJobTitles"),
    preferredIndustries: list(form, "preferredIndustries"),
    employmentTypes: form
      .getAll("employmentTypes")
      .filter((value): value is string => typeof value === "string"),
    preferredLocations: list(form, "preferredLocations"),
    availability: text(form, "availability"),
    noticePeriodDays: number("noticePeriodDays"),
    availableFrom: text(form, "availableFrom"),
    salaryMin: number("salaryMin"),
    salaryMax: number("salaryMax"),
    salaryCurrency: text(form, "salaryCurrency"),
    salaryPeriod: text(form, "salaryPeriod"),
  });
  revalidatePath("/profile");
}

export async function addCertificationAction(form: FormData) {
  const user = await requireUser();
  await addMyCertification(user, {
    name: text(form, "name") ?? "",
    issuer: text(form, "issuer"),
    issuedMonth: text(form, "issuedMonth"),
    expiresMonth: text(form, "expiresMonth"),
    credentialUrl: text(form, "credentialUrl"),
    credentialId: text(form, "credentialId"),
  });
  revalidatePath("/profile");
}

export async function deleteCertificationAction(form: FormData) {
  const user = await requireUser();
  const id = text(form, "id");
  if (id) await removeMyCertification(user, id);
  revalidatePath("/profile");
}

export async function addAchievementAction(form: FormData) {
  const user = await requireUser();
  await addMyAchievement(user, {
    title: text(form, "title") ?? "",
    description: text(form, "description") ?? "",
    achievedMonth: text(form, "achievedMonth"),
    experienceId: text(form, "experienceId"),
    projectId: text(form, "projectId"),
  });
  revalidatePath("/profile");
}

export async function deleteAchievementAction(form: FormData) {
  const user = await requireUser();
  const id = text(form, "id");
  if (id) await removeMyAchievement(user, id);
  revalidatePath("/profile");
}

export async function addProfessionalLinkAction(form: FormData) {
  const user = await requireUser();
  await addMyProfessionalLink(user, {
    kind: text(form, "kind") ?? "other",
    label: text(form, "label"),
    url: text(form, "url") ?? "",
  });
  revalidatePath("/profile");
}

export async function deleteProfessionalLinkAction(form: FormData) {
  const user = await requireUser();
  const id = text(form, "id");
  if (id) await removeMyProfessionalLink(user, id);
  revalidatePath("/profile");
}
