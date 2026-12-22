"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { requireUser } from "@/features/identity/server";
import {
  applyMyOnboardingSuggestions,
  consentAndSubmitOnboardingTurn,
  reviewMyOnboardingSuggestion,
  getMyOnboarding,
  startOrResumeMyOnboarding,
  transitionMyOnboarding,
  setMyOnboardingSection,
} from "@/features/candidate-onboarding/runtime";

const id = (form: FormData) => z.uuid().parse(form.get("sessionId"));

export async function startManualOnboardingAction() {
  const user = await requireUser();
  const session = await startOrResumeMyOnboarding(user, "manual");
  if (!session) throw new Error("onboarding_limit_reached");
  redirect(`/profile/onboarding?session=${session.id}`);
}

export async function startAiOnboardingAction() {
  const user = await requireUser();
  const session = await startOrResumeMyOnboarding(user, "ai");
  if (!session) throw new Error("onboarding_limit_reached");
  redirect(`/profile/onboarding?session=${session.id}`);
}

export async function sendOnboardingMessageAction(form: FormData) {
  const user = await requireUser();
  const sessionId = id(form);
  const session = await getMyOnboarding(user, sessionId);
  if (!session) redirect(`/profile/onboarding?session=${sessionId}&error=session_unavailable`);
  if (!session.privacyConsentAt && form.get("consent") !== "yes") {
    redirect(`/profile/onboarding?session=${sessionId}&error=consent_required`);
  }
  const message = z.string().trim().min(1).max(8000).parse(form.get("message"));
  const turn = await consentAndSubmitOnboardingTurn(user, sessionId, message);
  if (!turn) redirect(`/profile/onboarding?session=${sessionId}&error=turn_unavailable`);
  redirect(`/profile/onboarding?session=${sessionId}`);
}

export async function switchOnboardingMethodAction(form: FormData) {
  const user = await requireUser();
  const sessionId = id(form);
  const method = z.enum(["manual", "ai", "hybrid"]).parse(form.get("method"));
  const session = await getMyOnboarding(user, sessionId);
  if (!session) redirect(`/profile/onboarding?session=${sessionId}&error=session_unavailable`);
  await startOrResumeMyOnboarding(user, method);
  redirect(
    `/profile/onboarding?session=${sessionId}&section=${method === "manual" ? session.currentSection : "review"}`,
  );
}

export async function reviewOnboardingSuggestionAction(form: FormData) {
  const user = await requireUser();
  const suggestionId = z.uuid().parse(form.get("suggestionId"));
  const status = z.enum(["accepted", "rejected"]).parse(form.get("status"));
  await reviewMyOnboardingSuggestion(user, suggestionId, status);
  redirect(`/profile/onboarding?session=${id(form)}`);
}

export async function applyOnboardingSuggestionsAction(form: FormData) {
  const user = await requireUser();
  const sessionId = id(form);
  const ids = form
    .getAll("suggestionId")
    .filter((value): value is string => z.uuid().safeParse(value).success);
  if (ids.length > 0) await applyMyOnboardingSuggestions(user, sessionId, ids);
  redirect(`/profile/onboarding?session=${sessionId}`);
}

export async function saveOnboardingSectionAction(form: FormData) {
  const user = await requireUser();
  const sessionId = id(form);
  const section = z
    .enum([
      "personal",
      "preferences",
      "experience",
      "education",
      "skills",
      "projects",
      "certifications",
      "languages",
      "links",
      "review",
    ])
    .parse(form.get("section"));
  await setMyOnboardingSection(user, sessionId, section);
  redirect(`/profile/onboarding?session=${sessionId}&section=${section}`);
}

export async function pauseOnboardingAction(form: FormData) {
  const user = await requireUser();
  const sessionId = id(form);
  await transitionMyOnboarding(user, sessionId, "paused");
  redirect("/profile");
}

export async function completeOnboardingAction(form: FormData) {
  const user = await requireUser();
  const sessionId = id(form);
  await transitionMyOnboarding(user, sessionId, "completed");
  redirect("/?onboarding=complete");
}

export async function skipOnboardingAction(form: FormData) {
  const user = await requireUser();
  const sessionId = id(form);
  await transitionMyOnboarding(user, sessionId, "skipped");
  redirect("/profile");
}
