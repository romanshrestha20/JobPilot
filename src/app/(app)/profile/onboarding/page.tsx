import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PageHeader } from "@/components/layout/page-header";
import { PageShell } from "@/components/layout/page-shell";
import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { linkClass } from "@/components/ui/link";
import {
  OnboardingSubmitButton,
  OnboardingTurnPoller,
} from "@/components/onboarding/onboarding-controls";
import {
  OnboardingProgress,
  OnboardingProgressBar,
  OnboardingSectionNavigation,
  type OnboardingSection,
} from "@/components/onboarding/onboarding-navigation";
import {
  EducationSection,
  ExperienceSection,
  ProfileForm,
  ProjectsSection,
  SkillsSection,
  getMyExpandedProfile,
  getMyProfile,
  listMyEducation,
  listMyExperience,
  listMyProjects,
  listMySkills,
  profileCompleteness,
  toFormValues,
} from "@/features/candidate-profile";
import type {
  CandidateEducationDto,
  CandidateExperienceDto,
  CandidateProfileDto,
  CandidateProjectDto,
  CandidateSkillDto,
} from "@/features/candidate-profile";
import type { ExpandedProfileRepository } from "@/features/candidate-profile/expanded-repository";
import { requireUser } from "@/features/identity/server";
import { env } from "@/lib/env";
import {
  getMyOnboarding,
  listMyOnboardingMessages,
  listMyOnboardingSuggestions,
  listMyOnboardingTurns,
} from "@/features/candidate-onboarding/runtime";
import {
  applyOnboardingSuggestionsAction,
  completeOnboardingAction,
  pauseOnboardingAction,
  reviewOnboardingSuggestionAction,
  saveOnboardingSectionAction,
  sendOnboardingMessageAction,
  skipOnboardingAction,
  switchOnboardingMethodAction,
  startAiOnboardingAction,
  startManualOnboardingAction,
} from "./actions";
import { saveContactAction, savePreferencesAction } from "../expanded-actions";

export const metadata = { title: "Profile onboarding · JobPilot" };
export const instant = false;

const sections = [
  ["personal", "About you", "Start with the details that introduce you."],
  ["preferences", "What you want", "Set the direction for matching."],
  ["experience", "Experience", "Add roles and the work behind them."],
  ["education", "Education", "Capture the learning that supports your work."],
  ["skills", "Skills", "Show what you can do and where you used it."],
  ["projects", "Projects", "Keep proof of the work you want to discuss."],
  ["certifications", "Credentials", "Add certifications and achievements."],
  ["links", "Professional links", "Choose the work you want to make visible."],
  ["review", "Review", "Check your profile before you finish."],
] as const satisfies readonly OnboardingSection[];
type SectionKey = (typeof sections)[number][0];
type OnboardingSession = NonNullable<Awaited<ReturnType<typeof getMyOnboarding>>>;
type OnboardingMessage = Awaited<ReturnType<typeof listMyOnboardingMessages>>[number];
type OnboardingSuggestion = Awaited<ReturnType<typeof listMyOnboardingSuggestions>>[number];
type OnboardingTurn = Awaited<ReturnType<typeof listMyOnboardingTurns>>[number];
type ExpandedProfile = Awaited<ReturnType<ExpandedProfileRepository["get"]>>;
type SectionData = {
  profile: CandidateProfileDto | null;
  expanded: ExpandedProfile;
  skills: CandidateSkillDto[];
  experience: CandidateExperienceDto[];
  education: CandidateEducationDto[];
  projects: CandidateProjectDto[];
  skillOptions: { id: string; name: string }[];
  messages: OnboardingMessage[];
  suggestions: OnboardingSuggestion[];
  turns: OnboardingTurn[];
  completeness: ReturnType<typeof profileCompleteness>;
  session: OnboardingSession;
  aiAvailable: boolean;
};

const inputClass =
  "min-h-10 rounded-md border border-input bg-background px-3 py-2 text-body outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring";

export default async function OnboardingPage({
  searchParams,
}: {
  searchParams: Promise<{ session?: string; section?: string; error?: string }>;
}) {
  const user = await requireUser();
  const query = await searchParams;
  const session = query.session ? await getMyOnboarding(user, query.session) : null;
  const aiOnboardingAvailable =
    env.ONBOARDING_PROVIDER !== "disabled" &&
    (env.CANDIDATE_CLOUD_AI_APPROVED || env.LOCAL_CANDIDATE_AI_ENABLED);

  return (
    <PageShell width="wide">
      <PageHeader
        breadcrumbs={[{ label: "Profile", href: "/profile" }, { label: "Onboarding" }]}
        title="Build a profile you can stand behind"
        description="A guided workspace for your real experience. Save as you go, skip what is not ready, and review every suggestion before it changes your profile."
      />
      {!session ? (
        <StartOnboarding aiAvailable={aiOnboardingAvailable} />
      ) : (
        <OnboardingContent
          userId={user.id}
          session={session}
          requestedSection={query.section}
          error={query.error}
          aiAvailable={aiOnboardingAvailable}
        />
      )}
    </PageShell>
  );
}

function StartOnboarding({ aiAvailable }: { aiAvailable: boolean }) {
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(280px,0.9fr)]">
      <section className="flex min-h-[420px] flex-col justify-between rounded-lg border border-border bg-card p-6 shadow-sm sm:p-8">
        <div>
          <p className="text-eyebrow text-primary-strong">PROFILE WORKSPACE</p>
          <h2 className="mt-3 max-w-xl text-display">Your experience, in your words.</h2>
          <p className="mt-4 max-w-xl text-body text-muted-foreground">
            JobPilot keeps confirmed profile data separate from suggestions. Manual onboarding is
            always available and never sends your information to a model.
          </p>
        </div>
        <div className="mt-10 flex flex-wrap items-center gap-3">
          <form action={startManualOnboardingAction}>
            <OnboardingSubmitButton pendingLabel="Starting…">
              Start manual onboarding
            </OnboardingSubmitButton>
          </form>
          <form action={startAiOnboardingAction}>
            <OnboardingSubmitButton
              variant="secondary"
              disabled={!aiAvailable}
              pendingLabel="Starting…"
            >
              Start AI onboarding
            </OnboardingSubmitButton>
          </form>
        </div>
      </section>
      <aside className="flex flex-col justify-between gap-6 rounded-lg border border-border bg-accent/40 p-6">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xl text-beacon" aria-hidden="true">
              ✦
            </span>
            <p className="text-eyebrow text-accent-foreground">HOW IT WORKS</p>
          </div>
          <ol className="mt-6 space-y-5 text-body-sm">
            {[
              ["01", "Fill in what you know", "Every section is optional."],
              ["02", "Save your progress", "Pause and return whenever you like."],
              ["03", "Review before applying", "Suggestions never write directly."],
            ].map(([number, title, copy]) => (
              <li key={number} className="flex gap-3">
                <span className="font-mono text-accent-foreground">{number}</span>
                <span>
                  <strong className="font-medium">{title}</strong>
                  <br />
                  <span className="text-muted-foreground">{copy}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
        {!aiAvailable ? (
          <p className="border-t border-border pt-4 text-caption text-muted-foreground">
            AI onboarding is unavailable until an approved provider and purpose-specific consent are
            configured. Manual onboarding remains available.
          </p>
        ) : null}
      </aside>
    </div>
  );
}

async function OnboardingContent({
  userId,
  session,
  requestedSection,
  error,
  aiAvailable,
}: {
  userId: string;
  session: NonNullable<Awaited<ReturnType<typeof getMyOnboarding>>>;
  requestedSection?: string;
  error?: string;
  aiAvailable: boolean;
}) {
  const activeSection: SectionKey = sections.some(([key]) => key === requestedSection)
    ? (requestedSection as SectionKey)
    : session.method !== "manual"
      ? "review"
      : session.currentSection === "personal"
        ? "personal"
        : (session.currentSection as SectionKey);
  const [profile, skills, experience, projects, education, expanded, messages, suggestions, turns] =
    await Promise.all([
      getMyProfile({ id: userId }),
      listMySkills({ id: userId }),
      listMyExperience({ id: userId }),
      listMyProjects({ id: userId }),
      listMyEducation({ id: userId }),
      getMyExpandedProfile({ id: userId }),
      listMyOnboardingMessages({ id: userId }, session.id),
      listMyOnboardingSuggestions({ id: userId }, session.id),
      listMyOnboardingTurns({ id: userId }, session.id),
    ]);
  const completeness = profileCompleteness({ profile, skills, experience, projects, education });
  const completionPercent = completeness.total
    ? Math.round((completeness.done / completeness.total) * 100)
    : 0;
  const skillOptions = skills.map(({ id, name }) => ({ id, name }));

  return (
    <div className="grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="lg:sticky lg:top-6 lg:self-start">
        <div className="rounded-lg border border-border bg-card p-4 shadow-sm">
          <OnboardingProgress completionPercent={completionPercent} />
          <OnboardingProgressBar completionPercent={completionPercent} />
          <OnboardingSectionNavigation
            sections={sections}
            activeSection={activeSection}
            sessionId={session.id}
            saveAction={saveOnboardingSectionAction}
          />
          <div className="mt-5 border-t border-border pt-4 text-caption text-muted-foreground">
            <span className="font-medium text-foreground">{session.status}</span> · saved progress
          </div>
          <div className="mt-4 border-t border-border pt-4" aria-labelledby="onboarding-method">
            <p id="onboarding-method" className="text-label font-medium">
              Onboarding mode
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <form action={switchOnboardingMethodAction}>
                <input type="hidden" name="sessionId" value={session.id} />
                <input type="hidden" name="method" value="manual" />
                <OnboardingSubmitButton
                  variant={session.method === "manual" ? "secondary" : "ghost"}
                  size="sm"
                  disabled={session.method === "manual"}
                  pendingLabel="Switching…"
                >
                  Manual
                </OnboardingSubmitButton>
              </form>
              <form action={switchOnboardingMethodAction}>
                <input type="hidden" name="sessionId" value={session.id} />
                <input type="hidden" name="method" value="ai" />
                <OnboardingSubmitButton
                  variant={session.method === "ai" ? "secondary" : "ghost"}
                  size="sm"
                  disabled={!aiAvailable || session.method === "ai"}
                  pendingLabel="Switching…"
                >
                  AI-assisted
                </OnboardingSubmitButton>
              </form>
            </div>
            {!aiAvailable ? (
              <p className="mt-2 text-caption text-muted-foreground">
                AI is unavailable here; manual onboarding remains fully available.
              </p>
            ) : null}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <form action={pauseOnboardingAction}>
            <input type="hidden" name="sessionId" value={session.id} />
            <OnboardingSubmitButton variant="ghost" size="sm" pendingLabel="Pausing…">
              Pause
            </OnboardingSubmitButton>
          </form>
          <form action={skipOnboardingAction}>
            <input type="hidden" name="sessionId" value={session.id} />
            <OnboardingSubmitButton variant="ghost" size="sm" pendingLabel="Skipping…">
              Skip for now
            </OnboardingSubmitButton>
          </form>
        </div>
      </aside>

      <main className="min-w-0">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-eyebrow text-primary-strong">
              STEP {sections.findIndex(([key]) => key === activeSection) + 1} OF {sections.length}
            </p>
            <h2 className="mt-2 text-h2">{sections.find(([key]) => key === activeSection)?.[1]}</h2>
          </div>
          {session.method !== "manual" ? (
            <Badge tone="accent">✦ AI-assisted</Badge>
          ) : (
            <Badge tone="neutral">Manual</Badge>
          )}
        </div>
        <SectionContent
          activeSection={activeSection}
          profile={profile}
          expanded={expanded}
          skills={skills}
          experience={experience}
          education={education}
          projects={projects}
          skillOptions={skillOptions}
          messages={messages}
          suggestions={suggestions}
          turns={turns}
          completeness={completeness}
          session={session}
          error={error}
          aiAvailable={aiAvailable}
        />
        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-5">
          <Link href="/profile" className={linkClass}>
            Return to profile
          </Link>
          <form action={completeOnboardingAction}>
            <input type="hidden" name="sessionId" value={session.id} />
            <OnboardingSubmitButton pendingLabel="Finishing…">
              Finish onboarding
            </OnboardingSubmitButton>
          </form>
        </div>
      </main>
    </div>
  );
}

function SectionContent({
  activeSection,
  profile,
  expanded,
  skills,
  experience,
  education,
  projects,
  skillOptions,
  messages,
  suggestions,
  turns,
  completeness,
  session,
  error,
  aiAvailable,
}: { activeSection: SectionKey; error?: string } & SectionData) {
  if (activeSection === "personal")
    return <PersonalSection profile={profile} expanded={expanded} />;
  if (activeSection === "preferences") return <PreferencesSection expanded={expanded} />;
  if (activeSection === "experience")
    return <ExperienceSection entries={experience} skills={skillOptions} />;
  if (activeSection === "education") return <EducationSection entries={education} />;
  if (activeSection === "skills") return <SkillsSection skills={skills} />;
  if (activeSection === "projects")
    return <ProjectsSection entries={projects} skills={skillOptions} />;
  if (activeSection === "certifications" || activeSection === "links")
    return <CredentialSection expanded={expanded} activeSection={activeSection} />;
  return (
    <ReviewSection
      profile={profile}
      skills={skills}
      experience={experience}
      education={education}
      projects={projects}
      messages={messages}
      suggestions={suggestions}
      turns={turns}
      completeness={completeness}
      session={session}
      error={error}
      aiAvailable={aiAvailable}
    />
  );
}

function PersonalSection({ profile, expanded }: Pick<SectionData, "profile" | "expanded">) {
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>About you</CardTitle>
          <CardDescription>
            A short, factual introduction helps you recognise the profile later.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm initialValues={toFormValues(profile)} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Contact details</CardTitle>
          <CardDescription>
            Optional. Private by default and never sent to AI onboarding.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={saveContactAction} className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-label">
              Phone
              <input
                name="phone"
                defaultValue={expanded.contact?.phone ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Visibility
              <select
                name="visibility"
                defaultValue={expanded.contact?.visibility ?? "private"}
                className={inputClass}
              >
                <option value="private">Keep private</option>
                <option value="application">Include when I choose</option>
              </select>
            </label>
            <OnboardingSubmitButton size="sm">Save contact</OnboardingSubmitButton>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

function PreferencesSection({ expanded }: Pick<SectionData, "expanded">) {
  const preferences = expanded.preferences;
  return (
    <Card>
      <CardHeader>
        <CardTitle>What are you looking for?</CardTitle>
        <CardDescription>
          These preferences shape matching. Leave anything open if you are still exploring.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={savePreferencesAction} className="grid gap-4 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-label">
            Preferred titles
            <input
              name="preferredJobTitles"
              defaultValue={preferences?.preferredJobTitles.join(", ") ?? ""}
              placeholder="Backend engineer, product manager"
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-label">
            Industries
            <input
              name="preferredIndustries"
              defaultValue={preferences?.preferredIndustries.join(", ") ?? ""}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-label">
            Locations
            <input
              name="preferredLocations"
              defaultValue={preferences?.preferredLocations.join(", ") ?? ""}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-label">
            Availability
            <select
              name="availability"
              defaultValue={preferences?.availability ?? ""}
              className={inputClass}
            >
              <option value="">Not specified</option>
              <option value="immediate">Immediately</option>
              <option value="notice_period">After notice period</option>
              <option value="specific_date">Specific date</option>
              <option value="not_looking">Not looking</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-label">
            Available from
            <input
              name="availableFrom"
              type="date"
              defaultValue={preferences?.availableFrom ?? ""}
              className={inputClass}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-label">
              Minimum salary
              <input
                name="salaryMin"
                type="number"
                min="0"
                defaultValue={preferences?.salaryMin ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Maximum salary
              <input
                name="salaryMax"
                type="number"
                min="0"
                defaultValue={preferences?.salaryMax ?? ""}
                className={inputClass}
              />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-label">
            Currency
            <input
              name="salaryCurrency"
              placeholder="EUR"
              defaultValue={preferences?.salaryCurrency ?? ""}
              className={inputClass}
            />
          </label>
          <label className="flex flex-col gap-1 text-label">
            Salary period
            <select
              name="salaryPeriod"
              defaultValue={preferences?.salaryPeriod ?? ""}
              className={inputClass}
            >
              <option value="">Not specified</option>
              <option value="hourly">Hourly</option>
              <option value="monthly">Monthly</option>
              <option value="yearly">Yearly</option>
            </select>
          </label>
          <OnboardingSubmitButton className="sm:col-span-2">
            Save preferences
          </OnboardingSubmitButton>
        </form>
      </CardContent>
    </Card>
  );
}

function CredentialSection({
  expanded,
  activeSection,
}: {
  expanded: ExpandedProfile;
  activeSection: "certifications" | "links";
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{activeSection === "links" ? "Professional links" : "Credentials"}</CardTitle>
        <CardDescription>
          {activeSection === "links"
            ? "HTTPS links only. JobPilot never fetches them."
            : "Add only credentials you are comfortable confirming."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          {activeSection === "links"
            ? expanded.professionalLinks.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap justify-between gap-3 border-b border-border pb-3 text-body-sm"
                >
                  <span>
                    <strong>{item.label || item.kind}</strong>
                    <br />
                    <span className="text-muted-foreground">{item.url}</span>
                  </span>
                  <Link href="/profile#links" className={linkClass}>
                    Manage on profile
                  </Link>
                </div>
              ))
            : expanded.certifications.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-wrap justify-between gap-3 border-b border-border pb-3 text-body-sm"
                >
                  <span>
                    <strong>{item.name}</strong>
                    <br />
                    <span className="text-muted-foreground">
                      {item.issuer || "Issuer not specified"}
                    </span>
                  </span>
                  <Link href="/profile#certifications" className={linkClass}>
                    Manage on profile
                  </Link>
                </div>
              ))}
        </div>
        <p className="mt-5 text-body-sm text-muted-foreground">
          Use the profile page to add or remove {activeSection}. Your confirmed data will be
          prefilled here when you return.
        </p>
        <Link
          href={`/profile#${activeSection}`}
          className={buttonVariants({ variant: "secondary", size: "sm", className: "mt-4" })}
        >
          Open profile editor
        </Link>
      </CardContent>
    </Card>
  );
}

function ReviewSection({
  profile,
  skills,
  experience,
  education,
  projects,
  messages,
  suggestions,
  turns,
  completeness,
  session,
  error,
  aiAvailable,
}: Pick<
  SectionData,
  | "profile"
  | "skills"
  | "experience"
  | "education"
  | "projects"
  | "messages"
  | "suggestions"
  | "turns"
  | "completeness"
  | "session"
  | "aiAvailable"
> & { error?: string }) {
  const count = skills.length + experience.length + education.length + projects.length;
  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Review before you finish</CardTitle>
          <CardDescription>
            {count} profile entries are ready. Manual changes are already confirmed; AI suggestions
            below still need your decision.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-3">
          <div className="rounded-md bg-muted p-4">
            <p className="text-caption text-muted-foreground">Profile headline</p>
            <p className="mt-1 text-label">{profile?.headline || "Not added yet"}</p>
          </div>
          <div className="rounded-md bg-muted p-4">
            <p className="text-caption text-muted-foreground">Skills</p>
            <p className="mt-1 font-mono text-score">{skills.length}</p>
          </div>
          <div className="rounded-md bg-muted p-4">
            <p className="text-caption text-muted-foreground">Open suggestions</p>
            <p className="mt-1 font-mono text-score">{suggestions.length}</p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Profile completeness</CardTitle>
          <CardDescription>
            {completeness.done} of {completeness.total} profile foundations are ready. You can
            finish now and return to any missing section later.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="grid gap-2 sm:grid-cols-2">
            {completeness.items.map((item) => (
              <li key={item.key}>
                <Link
                  href={`/profile/onboarding?session=${session.id}&section=${item.section === "about" ? "personal" : item.section}`}
                  className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2 text-body-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>{item.label}</span>
                  <Badge tone={item.done ? "success" : "warning"}>
                    {item.done ? "Ready" : "Open"}
                  </Badge>
                </Link>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
      {session.method !== "manual" ? (
        <AiReview
          messages={messages}
          suggestions={suggestions}
          turns={turns}
          session={session}
          error={error}
          aiAvailable={aiAvailable}
        />
      ) : (
        <Card>
          <CardContent className="p-6">
            <p className="text-body-sm text-muted-foreground">
              You chose manual onboarding. No AI conversation or candidate-data provider is used.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function AiReview({
  messages,
  suggestions,
  turns,
  session,
  error,
  aiAvailable,
}: Pick<SectionData, "messages" | "suggestions" | "turns" | "session" | "aiAvailable"> & {
  error?: string;
}) {
  const latestTurn = turns[0];
  const activeTurn = latestTurn && ["pending", "processing"].includes(latestTurn.status);
  return (
    <div className="space-y-6">
      {activeTurn ? (
        <OnboardingTurnPoller
          timeoutContent={
            <form action={switchOnboardingMethodAction}>
              <input type="hidden" name="sessionId" value={session.id} />
              <input type="hidden" name="method" value="manual" />
              <button type="submit" className="text-label font-medium underline underline-offset-4">
                Continue manually
              </button>
            </form>
          }
        />
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle>AI conversation</CardTitle>
          <CardDescription>
            AI can suggest profile facts, but it cannot change confirmed information. Your messages
            are retained according to the onboarding policy.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {error ? (
            <Alert variant="warning" role="alert">
              {error === "consent_required"
                ? "Confirm the candidate-data consent below before sending a message."
                : error === "turn_unavailable"
                  ? "This message could not be queued. Your saved conversation is still available; try again."
                  : "This onboarding session is unavailable. Switch to manual onboarding or resume it from your profile."}
            </Alert>
          ) : null}
          {latestTurn ? <OnboardingTurnStatus turn={latestTurn} /> : null}
          <div aria-live="polite" aria-label="Onboarding conversation" className="space-y-3">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`rounded-md border p-3 text-body-sm ${message.role === "assistant" ? "bg-accent/40" : "bg-background"}`}
              >
                <p className="text-caption font-medium text-muted-foreground">
                  {message.role === "user" ? "You" : "Assistant"}
                </p>
                <p className="mt-1 whitespace-pre-wrap">{message.content}</p>
              </div>
            ))}
          </div>
          {aiAvailable ? (
            <form
              action={sendOnboardingMessageAction}
              className="space-y-3"
              aria-describedby="onboarding-consent-copy"
            >
              <input type="hidden" name="sessionId" value={session.id} />
              <label htmlFor="onboarding-message" className="text-label">
                Your message
              </label>
              <textarea
                id="onboarding-message"
                name="message"
                required
                maxLength={8000}
                className={`${inputClass} min-h-28 w-full`}
                placeholder="Tell us about a role, skill or goal…"
              />
              {!session.privacyConsentAt ? (
                <div
                  id="onboarding-consent-copy"
                  className="rounded-md border border-border bg-muted/40 p-3"
                >
                  <Checkbox
                    name="consent"
                    value="yes"
                    required
                    label="I consent to this candidate-data conversation through the currently approved local route."
                  />
                  <p className="mt-2 text-caption text-muted-foreground">
                    Cloud candidate-data processing remains disabled. No provider fallback is used.
                  </p>
                </div>
              ) : null}
              <OnboardingSubmitButton size="sm" pendingLabel="Sending…">
                Send message
              </OnboardingSubmitButton>
            </form>
          ) : (
            <p className="border-t border-border pt-4 text-body-sm text-muted-foreground">
              AI onboarding is unavailable. Continue manually; no cloud provider fallback is used.
            </p>
          )}
        </CardContent>
      </Card>
      <SuggestionReview suggestions={suggestions} session={session} />
    </div>
  );
}

function OnboardingTurnStatus({ turn }: { turn: OnboardingTurn }) {
  const retryable = [
    "provider_unavailable",
    "model_unavailable",
    "timeout",
    "rate_limited",
    "invalid_output",
  ].includes(turn.failureCode ?? "");
  const copy =
    turn.status === "pending"
      ? "Your message is queued. The conversation will refresh when the response is ready."
      : turn.status === "processing"
        ? "Your message is being processed through the approved route."
        : turn.status === "failed" && retryable
          ? "The last attempt did not complete. The worker may retry it; you can continue manually if needed."
          : turn.status === "failed"
            ? "The last attempt could not complete. Continue manually; no cloud fallback was used."
            : "The latest conversation turn completed.";
  const variant = turn.status === "failed" ? "warning" : "info";
  return (
    <Alert variant={variant} role="status">
      <span className="font-medium">
        {turn.status === "failed" ? "AI turn needs attention" : "AI turn"}
      </span>{" "}
      {copy}
      {turn.status === "failed" && turn.failureCode
        ? ` (${turn.failureCode.replaceAll("_", " ")}).`
        : ""}
    </Alert>
  );
}

function SuggestionReview({ suggestions, session }: Pick<SectionData, "suggestions" | "session">) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Suggestions to review</CardTitle>
        <CardDescription>
          Accept, reject or leave a suggestion pending. Applying accepted items is one explicit,
          revision-checked action.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {suggestions.length === 0 ? (
          <p className="text-body-sm text-muted-foreground">
            No suggestions are waiting for review.
          </p>
        ) : (
          <>
            <form id="apply-onboarding-suggestions" action={applyOnboardingSuggestionsAction}>
              <input type="hidden" name="sessionId" value={session.id} />
            </form>
            <div className="space-y-4">
              {suggestions.map((suggestion) => (
                <div
                  key={suggestion.id}
                  className="flex flex-col gap-3 border-b border-border pb-4 last:border-b-0 sm:flex-row sm:items-start"
                >
                  <label className="flex min-w-0 flex-1 gap-3">
                    <input
                      type="checkbox"
                      name="suggestionId"
                      value={suggestion.id}
                      form="apply-onboarding-suggestions"
                      disabled={!["accepted", "edited"].includes(suggestion.status)}
                      className="mt-1 size-4 accent-primary"
                    />
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2">
                        <strong className="text-label">{suggestion.target}</strong>
                        <Badge tone="accent">AI suggestion</Badge>
                        <Badge
                          tone={
                            suggestion.status === "rejected"
                              ? "danger"
                              : suggestion.status === "applied"
                                ? "success"
                                : "neutral"
                          }
                        >
                          {suggestion.status}
                        </Badge>
                      </span>
                      <span className="mt-1 block break-words text-body-sm">
                        {formatSuggestionValue(suggestion.value)}
                      </span>
                      <span className="mt-1 block text-caption text-muted-foreground">
                        Evidence: {formatSuggestionValue(suggestion.evidence)}
                      </span>
                    </span>
                  </label>
                  <span className="flex shrink-0 gap-2">
                    <form action={reviewOnboardingSuggestionAction}>
                      <input type="hidden" name="sessionId" value={session.id} />
                      <input type="hidden" name="suggestionId" value={suggestion.id} />
                      <OnboardingSubmitButton
                        type="submit"
                        name="status"
                        value="accepted"
                        variant="secondary"
                        size="sm"
                        disabled={suggestion.status !== "pending"}
                        pendingLabel="Accepting…"
                      >
                        Accept
                      </OnboardingSubmitButton>
                    </form>
                    <form action={reviewOnboardingSuggestionAction}>
                      <input type="hidden" name="sessionId" value={session.id} />
                      <input type="hidden" name="suggestionId" value={suggestion.id} />
                      <OnboardingSubmitButton
                        type="submit"
                        name="status"
                        value="rejected"
                        variant="ghost"
                        size="sm"
                        disabled={suggestion.status !== "pending"}
                        pendingLabel="Rejecting…"
                      >
                        Reject
                      </OnboardingSubmitButton>
                    </form>
                  </span>
                </div>
              ))}
              <OnboardingSubmitButton form="apply-onboarding-suggestions" pendingLabel="Applying…">
                Apply selected suggestions
              </OnboardingSubmitButton>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function formatSuggestionValue(value: string) {
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "string" ? parsed : JSON.stringify(parsed, null, 2);
  } catch {
    return value;
  }
}
