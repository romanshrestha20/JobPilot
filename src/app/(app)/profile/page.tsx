import { Suspense } from "react";
import { PageShell } from "@/components/layout/page-shell";
import { PageHeader } from "@/components/layout/page-header";
import { LoadingState } from "@/components/layout/loading-state";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  EducationSection,
  ExperienceSection,
  ProfileChecklist,
  ProfileForm,
  ProjectsSection,
  SkillsSection,
  getMyProfile,
  getMyExpandedProfile,
  listMyEducation,
  listMyExperience,
  listMyProjects,
  listMySkills,
  profileCompleteness,
  toFormValues,
} from "@/features/candidate-profile";
import { requireUser } from "@/features/identity/server";
import Link from "next/link";
import { linkClass } from "@/components/ui/link";
import { ExpandedProfileSection } from "./expanded-section";

export const metadata = { title: "Your profile · JobPilot" };

export default function ProfilePage() {
  return (
    <PageShell>
      <PageHeader title="Your profile" />
      <Suspense fallback={<LoadingState label="Loading your profile…" />}>
        <ProfileContent />
      </Suspense>
    </PageShell>
  );
}

// Reads the session, so it streams in behind the Suspense boundary (Cache Components).
async function ProfileContent() {
  const user = await requireUser();
  const [profile, skills, experience, projects, education, expanded] = await Promise.all([
    getMyProfile(user),
    listMySkills(user),
    listMyExperience(user),
    listMyProjects(user),
    listMyEducation(user),
    getMyExpandedProfile(user),
  ]);
  const skillOptions = skills.map(({ id, name }) => ({ id, name }));
  const completeness = profileCompleteness({ profile, skills, experience, projects, education });
  return (
    <div className="flex flex-col gap-6">
      <ProfileChecklist completeness={completeness} />
      <p className="text-body-sm text-muted-foreground">
        <Link href="/profile/onboarding" className={linkClass}>
          Start or resume onboarding
        </Link>{" "}
        · Have a CV?{" "}
        <Link href="/profile/import" className={linkClass}>
          Import details from your CV
        </Link>{" "}
        or{" "}
        <Link href="/profile/import/portfolio" className={linkClass}>
          import projects from GitHub
        </Link>
        . Choose what to add; nothing is added without your review.
      </p>
      <Card id="about" role="region" aria-labelledby="about-heading" className="scroll-mt-4">
        <CardHeader>
          <CardTitle id="about-heading">About you</CardTitle>
          <CardDescription>Your headline, summary and work preferences.</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm initialValues={toFormValues(profile)} />
        </CardContent>
      </Card>
      <ExperienceSection entries={experience} skills={skillOptions} />
      <ProjectsSection entries={projects} skills={skillOptions} />
      <EducationSection entries={education} />
      <SkillsSection skills={skills} />
      <ExpandedProfileSection data={expanded} />
    </div>
  );
}
