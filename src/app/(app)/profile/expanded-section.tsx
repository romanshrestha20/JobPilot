import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { ExpandedProfileRepository } from "@/features/candidate-profile/expanded-repository";
import {
  addAchievementAction,
  addCertificationAction,
  addProfessionalLinkAction,
  deleteAchievementAction,
  deleteCertificationAction,
  deleteProfessionalLinkAction,
  saveContactAction,
  savePreferencesAction,
} from "./expanded-actions";

type Snapshot = Awaited<ReturnType<ExpandedProfileRepository["get"]>>;

const inputClass = "rounded-md border bg-background px-3 py-2 text-sm";

export function ExpandedProfileSection({ data }: { data: Snapshot }) {
  return (
    <div className="flex flex-col gap-6">
      <Card id="contact" role="region" aria-labelledby="contact-heading">
        <CardHeader>
          <CardTitle id="contact-heading">Contact</CardTitle>
          <CardDescription>Optional contact details. Private is the default.</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={saveContactAction} className="grid max-w-xl gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-label">
              Phone
              <input name="phone" defaultValue={data.contact?.phone ?? ""} className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Use in applications
              <select
                name="visibility"
                defaultValue={data.contact?.visibility ?? "private"}
                className={inputClass}
              >
                <option value="private">Keep private</option>
                <option value="application">Include when I choose</option>
              </select>
            </label>
            <button
              className="w-fit rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"
              type="submit"
            >
              Save contact
            </button>
          </form>
        </CardContent>
      </Card>

      <Card id="preferences" role="region" aria-labelledby="preferences-heading">
        <CardHeader>
          <CardTitle id="preferences-heading">Job preferences</CardTitle>
          <CardDescription>These guide matching and onboarding.</CardDescription>
        </CardHeader>
        <CardContent>
          <form action={savePreferencesAction} className="grid max-w-3xl gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-label">
              Preferred titles
              <input
                name="preferredJobTitles"
                placeholder="Engineer, Product manager"
                defaultValue={data.preferences?.preferredJobTitles.join(", ") ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Industries
              <input
                name="preferredIndustries"
                defaultValue={data.preferences?.preferredIndustries.join(", ") ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Locations
              <input
                name="preferredLocations"
                defaultValue={data.preferences?.preferredLocations.join(", ") ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Availability
              <select
                name="availability"
                defaultValue={data.preferences?.availability ?? ""}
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
              Notice period days
              <input
                name="noticePeriodDays"
                type="number"
                min="0"
                max="730"
                defaultValue={data.preferences?.noticePeriodDays ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Available from
              <input
                name="availableFrom"
                type="date"
                defaultValue={data.preferences?.availableFrom ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Minimum salary
              <input
                name="salaryMin"
                type="number"
                min="0"
                defaultValue={data.preferences?.salaryMin ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Maximum salary
              <input
                name="salaryMax"
                type="number"
                min="0"
                defaultValue={data.preferences?.salaryMax ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Currency
              <input
                name="salaryCurrency"
                placeholder="EUR"
                defaultValue={data.preferences?.salaryCurrency ?? ""}
                className={inputClass}
              />
            </label>
            <label className="flex flex-col gap-1 text-label">
              Salary period
              <select
                name="salaryPeriod"
                defaultValue={data.preferences?.salaryPeriod ?? ""}
                className={inputClass}
              >
                <option value="">Not specified</option>
                <option value="hourly">Hourly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
            </label>
            <button
              className="w-fit rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"
              type="submit"
            >
              Save preferences
            </button>
          </form>
        </CardContent>
      </Card>

      <Card id="links" role="region" aria-labelledby="links-heading">
        <CardHeader>
          <CardTitle id="links-heading">Professional links</CardTitle>
          <CardDescription>HTTPS links only; JobPilot never fetches them.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {data.professionalLinks.map((link) => (
            <div key={link.id} className="flex items-center justify-between gap-3 text-sm">
              <a className="underline" href={link.url} rel="noreferrer">
                {link.label || link.kind}: {link.url}
              </a>
              <form action={deleteProfessionalLinkAction}>
                <input type="hidden" name="id" value={link.id} />
                <button className="text-destructive" type="submit">
                  Remove
                </button>
              </form>
            </div>
          ))}
          <form action={addProfessionalLinkAction} className="grid max-w-xl gap-3 sm:grid-cols-3">
            <select name="kind" className={inputClass} defaultValue="website">
              <option value="github">GitHub</option>
              <option value="linkedin">LinkedIn</option>
              <option value="portfolio">Portfolio</option>
              <option value="website">Website</option>
              <option value="other">Other</option>
            </select>
            <input name="label" placeholder="Label" className={inputClass} />
            <input name="url" type="url" required placeholder="https://…" className={inputClass} />
            <button
              className="w-fit rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"
              type="submit"
            >
              Add link
            </button>
          </form>
        </CardContent>
      </Card>

      <Card id="certifications" role="region" aria-labelledby="certifications-heading">
        <CardHeader>
          <CardTitle id="certifications-heading">Certifications</CardTitle>
          <CardDescription>Credentials remain reviewable profile data.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {data.certifications.map((item) => (
            <div key={item.id} className="flex items-center justify-between gap-3 text-sm">
              <span>
                {item.name}
                {item.issuer ? ` · ${item.issuer}` : ""}
              </span>
              <form action={deleteCertificationAction}>
                <input type="hidden" name="id" value={item.id} />
                <button className="text-destructive" type="submit">
                  Remove
                </button>
              </form>
            </div>
          ))}
          <form action={addCertificationAction} className="grid max-w-3xl gap-3 sm:grid-cols-2">
            <input name="name" required placeholder="Certification name" className={inputClass} />
            <input name="issuer" placeholder="Issuer" className={inputClass} />
            <input name="issuedMonth" type="month" className={inputClass} />
            <input name="expiresMonth" type="month" className={inputClass} />
            <input
              name="credentialUrl"
              type="url"
              placeholder="https://credential…"
              className={inputClass}
            />
            <input name="credentialId" placeholder="Credential ID" className={inputClass} />
            <button
              className="w-fit rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"
              type="submit"
            >
              Add certification
            </button>
          </form>
        </CardContent>
      </Card>

      <Card id="achievements" role="region" aria-labelledby="achievements-heading">
        <CardHeader>
          <CardTitle id="achievements-heading">Achievements</CardTitle>
          <CardDescription>Evidence you may want to use in applications.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {data.achievements.map((item) => (
            <div key={item.id} className="flex items-start justify-between gap-3 text-sm">
              <span>
                <strong>{item.title}</strong>
                <br />
                {item.description}
              </span>
              <form action={deleteAchievementAction}>
                <input type="hidden" name="id" value={item.id} />
                <button className="text-destructive" type="submit">
                  Remove
                </button>
              </form>
            </div>
          ))}
          <form action={addAchievementAction} className="grid max-w-3xl gap-3">
            <input name="title" required placeholder="Achievement" className={inputClass} />
            <textarea
              name="description"
              required
              maxLength={1200}
              placeholder="What did you achieve?"
              className={inputClass}
            />
            <input name="achievedMonth" type="month" className={inputClass} />
            <button
              className="w-fit rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"
              type="submit"
            >
              Add achievement
            </button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
