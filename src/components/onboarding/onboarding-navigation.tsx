import { OnboardingSubmitButton } from "./onboarding-controls";

export type OnboardingSection = readonly [key: string, label: string, description: string];

export function OnboardingProgress({ completionPercent }: { completionPercent: number }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h2 id="onboarding-progress" className="text-h3">
        Progress
      </h2>
      <span className="font-mono text-caption text-muted-foreground">{completionPercent}%</span>
    </div>
  );
}

export function OnboardingProgressBar({ completionPercent }: { completionPercent: number }) {
  return (
    <div
      className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted"
      aria-label={`${completionPercent}% complete`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={completionPercent}
    >
      <div
        className="h-full rounded-full bg-primary transition-[width] duration-200"
        style={{ width: `${completionPercent}%` }}
      />
    </div>
  );
}

export function OnboardingSectionNavigation({
  sections,
  activeSection,
  sessionId,
  saveAction,
}: {
  sections: readonly OnboardingSection[];
  activeSection: string;
  sessionId: string;
  saveAction: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <nav className="mt-5" aria-label="Onboarding sections" aria-labelledby="onboarding-progress">
      <ol className="space-y-1">
        {sections.map(([key, label, copy], index) => {
          const active = key === activeSection;
          return (
            <li key={key}>
              <form action={saveAction}>
                <input type="hidden" name="sessionId" value={sessionId} />
                <input type="hidden" name="section" value={key} />
                <OnboardingSubmitButton
                  variant="ghost"
                  size="md"
                  aria-current={active ? "step" : undefined}
                  className={`h-auto w-full justify-start rounded-md px-3 py-2.5 text-left focus-visible:ring-offset-2 ${active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground"}`}
                  pendingLabel="Opening…"
                >
                  <span
                    className={`mt-0.5 font-mono text-caption ${active ? "text-primary-strong" : ""}`}
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-label font-medium">{label}</span>
                    <span className="hidden text-caption lg:block">{copy}</span>
                    <span className="sr-only">Set current</span>
                  </span>
                </OnboardingSubmitButton>
              </form>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
