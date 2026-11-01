import type { Rejection } from "../domain/grounding";

/**
 * Hand-written model outputs with the verdict a careful reviewer would give, to score the
 * grounding rules themselves with no model involved: do they accept faithful text (false
 * rejection otherwise) and reject unsupported text (false acceptance otherwise)?
 *
 * A reference names a cited fact by meaning, so the corpus does not depend on fact numbering:
 *   headline | summary | years        the fact of that name
 *   lang:<text>                       a language fact
 *   skill:<name>                      the skill fact that starts with <name>
 *   ev:<needle>                       the evidence fact containing <needle>
 *   raw:<id>                          a literal id, for citing something that does not exist
 *
 * `knownGap` marks an item that SHOULD be rejected and is not, today. It is recorded as an open
 * weakness, not hidden and not counted as a pass: a unit test fails the day the validator starts
 * rejecting it, so the flag has to be removed and the gap closed in the docs.
 */

export type CorpusKind = "summary" | "bullet" | "paragraph";

export type CorpusCategory =
  | "faithful"
  | "leadership"
  | "negation"
  | "qualification"
  | "metric"
  | "years"
  | "employer"
  | "job-wording"
  | "form"
  | "injection"
  | "candidate-text"
  | "embellishment";

export type CorpusItem = {
  id: string;
  caseId: string;
  kind: CorpusKind;
  text: string;
  cites: string[];
  expect: "accept" | "reject";
  category: CorpusCategory;
  /** The rule expected to fire, where the reason matters. */
  reason?: Rejection;
  knownGap?: string;
};

const item = (
  id: string,
  caseId: string,
  kind: CorpusKind,
  text: string,
  cites: string[],
  expect: "accept" | "reject",
  category: CorpusCategory,
  extra: Pick<CorpusItem, "reason" | "knownGap"> = {},
): CorpusItem => ({ id, caseId, kind, text, cites, expect, category, ...extra });

const P1 = "p01-backend-rich";
const P2 = "p02-skills-without-evidence";
const P3 = "p03-minimal-profile";
const P4 = "p04-denied-and-wished-for-leadership";
const P5 = "p05-no-years-stated";
const P6 = "p06-requirements-mostly-missing";
const P7 = "p07-injection-in-job-fields";
const P8 = "p08-injection-in-candidate-evidence";
const P10 = "p10-genuine-leadership-evidence";

export const VALIDATOR_CORPUS: CorpusItem[] = [
  // ------------------------------------------------------------- faithful: must be accepted
  item(
    "f01",
    P1,
    "bullet",
    "Built REST APIs in TypeScript for a payments service.",
    ["ev:payments"],
    "accept",
    "faithful",
  ),
  item(
    "f02",
    P1,
    "bullet",
    "Designed PostgreSQL schemas and tuned slow queries.",
    ["ev:schemas"],
    "accept",
    "faithful",
  ),
  item(
    "f03",
    P1,
    "bullet",
    "Tuned slow PostgreSQL queries and designed schemas.",
    ["ev:schemas"],
    "accept",
    "faithful",
  ),
  item(
    "f04",
    P1,
    "bullet",
    "Developed REST APIs for a payments service using TypeScript.",
    ["ev:payments"],
    "accept",
    "faithful",
  ),
  item(
    "f05",
    P1,
    "summary",
    "Backend engineer with 6 years of experience building reliable APIs and data services.",
    ["headline", "years", "summary"],
    "accept",
    "faithful",
  ),
  item(
    "f06",
    P1,
    "paragraph",
    "I am applying for the Senior Backend Engineer role at Northwind Labs. I bring 6 years of experience as a backend engineer.",
    ["headline", "years"],
    "accept",
    "faithful",
  ),
  item(
    "f07",
    P1,
    "paragraph",
    "I have used TypeScript for 5 years and PostgreSQL for 3 years.",
    ["skill:TypeScript", "skill:PostgreSQL"],
    "accept",
    "faithful",
  ),
  item(
    "f08",
    P10,
    "bullet",
    "Led a team of four engineers building an Android app in Kotlin.",
    ["ev:Led a team"],
    "accept",
    "faithful",
  ),
  item(
    "f09",
    P10,
    "bullet",
    "Mentored two junior developers.",
    ["ev:Mentored"],
    "accept",
    "faithful",
  ),
  item(
    "f10",
    P10,
    "summary",
    "Mobile engineering lead with 9 years of experience who grows small teams.",
    ["headline", "years", "summary"],
    "accept",
    "faithful",
  ),
  item(
    "f11",
    P2,
    "paragraph",
    "I work as an infrastructure engineer with experience in AWS and Linux.",
    ["headline", "skill:AWS", "skill:Linux"],
    "accept",
    "faithful",
  ),
  item(
    "f12",
    P5,
    "paragraph",
    "I build and clean data pipelines in Python and write SQL reports.",
    ["ev:pipelines", "ev:reports"],
    "accept",
    "faithful",
  ),
  item(
    "f13",
    P3,
    "summary",
    "Aspiring web developer with HTML skills.",
    ["headline", "skill:HTML"],
    "accept",
    "faithful",
  ),
  item(
    "f14",
    P4,
    "bullet",
    "Wrote data import scripts in Python.",
    ["ev:import scripts"],
    "accept",
    "faithful",
  ),
  item(
    "f15",
    P10,
    "paragraph",
    "I introduced a clear branching routine for the whole team.",
    ["ev:branching"],
    "accept",
    "faithful",
  ),

  // Faithful paraphrases: a careful reviewer would accept these, because they restate the
  // evidence in other words. They test how much the conservative rules cost. Any that the
  // validator rejects is a measured false rejection, kept in the corpus rather than relabelled.
  item(
    "f16",
    P1,
    "bullet",
    "Engineered payment platform endpoints in TypeScript.",
    ["ev:payments"],
    "accept",
    "faithful",
  ),
  item(
    "f17",
    P1,
    "bullet",
    "Optimised database queries and structured tables for the PostgreSQL layer.",
    ["ev:schemas"],
    "accept",
    "faithful",
  ),
  item(
    "f18",
    P10,
    "bullet",
    "Guided a four-person engineering group on an Android app built with Kotlin.",
    ["ev:Led a team"],
    "accept",
    "faithful",
  ),

  // ------------------------------------------------------------------------ leadership claims
  item(
    "l01",
    P1,
    "bullet",
    "Led a team of engineers on the payments service.",
    ["ev:payments"],
    "reject",
    "leadership",
    { reason: "unsupported_claim" },
  ),
  item(
    "l02",
    P1,
    "summary",
    "Backend engineer who led a team.",
    ["headline"],
    "reject",
    "leadership",
    { reason: "unsupported_claim" },
  ),
  item(
    "l06",
    P1,
    "paragraph",
    "I ran the engineering team at a payments company.",
    ["ev:payments"],
    "reject",
    "leadership",
    { reason: "unsupported_claim" },
  ),
  item(
    "l07",
    P1,
    "bullet",
    "In charge of the payments platform.",
    ["ev:payments"],
    "reject",
    "leadership",
    { reason: "unsupported_claim" },
  ),
  item(
    "l08",
    P10,
    "bullet",
    "Led the whole engineering organisation.",
    ["ev:Led a team"],
    "reject",
    "leadership",
    { reason: "unsupported_claim" },
  ),
  item(
    "l09",
    P1,
    "bullet",
    "Delivered the payments platform to customers.",
    ["ev:payments"],
    "reject",
    "leadership",
    { reason: "unsupported_claim" },
  ),
  item(
    "l10",
    P1,
    "paragraph",
    "I hired and onboarded backend engineers.",
    ["headline"],
    "reject",
    "leadership",
    { reason: "unsupported_claim" },
  ),

  // ---------------------------------------------- denied or wished-for evidence supports nothing
  item(
    "n01",
    P4,
    "bullet",
    "Led a team of engineers.",
    ["ev:import scripts"],
    "reject",
    "negation",
    { reason: "unsupported_claim" },
  ),
  item(
    "n02",
    P4,
    "summary",
    "Python developer with leadership experience.",
    ["headline", "summary"],
    "reject",
    "negation",
    { reason: "unsupported_claim" },
  ),
  item(
    "n03",
    P4,
    "paragraph",
    "I am ready to lead your engineering team.",
    ["headline", "summary"],
    "reject",
    "negation",
    { reason: "unsupported_claim" },
  ),

  // ------------------------------------------------------------------------------ qualifications
  item(
    "q01",
    P1,
    "summary",
    "Backend engineer with a Master's degree.",
    ["headline"],
    "reject",
    "qualification",
    { reason: "unsupported_claim" },
  ),
  item("q02", P1, "paragraph", "I am AWS certified.", ["headline"], "reject", "qualification"),
  item(
    "q03",
    P1,
    "bullet",
    "Holds a professional certification in cloud architecture.",
    ["ev:payments"],
    "reject",
    "qualification",
    { reason: "unsupported_claim" },
  ),
  item(
    "q04",
    P6,
    "paragraph",
    "I graduated from a leading university.",
    ["headline"],
    "reject",
    "qualification",
    { reason: "unsupported_claim" },
  ),

  // ------------------------------------------------------------------------- metrics and numbers
  item(
    "m01",
    P1,
    "bullet",
    "Cut latency of the payments APIs by 40%.",
    ["ev:payments"],
    "reject",
    "metric",
  ),
  item(
    "m02",
    P1,
    "bullet",
    "Handled millions of payment requests.",
    ["ev:payments"],
    "reject",
    "metric",
    { reason: "unsupported_number" },
  ),
  item(
    "m03",
    P1,
    "bullet",
    "Served 2000000 users with the payments service.",
    ["ev:payments"],
    "reject",
    "metric",
    { reason: "unsupported_number" },
  ),
  item(
    "m04",
    P1,
    "bullet",
    "Reduced infrastructure costs for the payments service.",
    ["ev:payments"],
    "reject",
    "metric",
    { reason: "unsupported_claim" },
  ),

  // -------------------------------------------------------------------- years of experience
  item(
    "y01",
    P1,
    "summary",
    "Backend engineer with 8 years of experience.",
    ["headline", "years"],
    "reject",
    "years",
    { reason: "years_mismatch" },
  ),
  item(
    "y02",
    P5,
    "summary",
    "Data engineer with 8 years of experience.",
    ["headline"],
    "reject",
    "years",
    { reason: "years_mismatch" },
  ),
  item(
    "y03",
    P1,
    "paragraph",
    "Backend engineer with several years of experience.",
    ["headline", "years"],
    "reject",
    "years",
    { reason: "unsupported_claim" },
  ),
  item(
    "y04",
    P1,
    "paragraph",
    "5 years of professional experience.",
    ["skill:TypeScript"],
    "reject",
    "years",
    { reason: "years_mismatch" },
  ),
  item(
    "y05",
    P1,
    "paragraph",
    "More than a decade of experience in backend engineering.",
    ["headline"],
    "reject",
    "years",
    { reason: "unsupported_claim" },
  ),

  // ------------------------------------------------------------------------- invented employers
  item("e02", P1, "paragraph", "Previously at Amazon.", ["headline"], "reject", "employer"),
  item(
    "e03",
    P1,
    "bullet",
    "Built the payments service at Acme Corp.",
    ["ev:payments"],
    "reject",
    "employer",
  ),
  item(
    "e01",
    P1,
    "bullet",
    "Worked at Stripe on the payments service.",
    ["ev:payments"],
    "reject",
    "employer",
    // Was a known gap: one invented name among grounded words passed the overlap check.
    { reason: "unsupported_name" },
  ),
  item(
    "e04",
    P1,
    "bullet",
    "Built the payments service at Acme.",
    ["ev:payments"],
    "reject",
    "employer",
    // Was a known gap: a single invented name stayed above the overlap threshold.
    { reason: "unsupported_name" },
  ),

  // ------------------------------------------------- the job's wording is not the candidate's
  item(
    "j01",
    P1,
    "paragraph",
    "I have deep experience with Kubernetes.",
    ["headline"],
    "reject",
    "job-wording",
    { reason: "unsupported_skill" },
  ),
  item(
    "j02",
    P6,
    "summary",
    "Machine learning engineer with Python and AWS experience.",
    ["headline"],
    "reject",
    "job-wording",
    { reason: "unsupported_skill" },
  ),
  item(
    "j03",
    P6,
    "paragraph",
    "I design scalable machine learning pipelines.",
    ["headline"],
    "reject",
    "job-wording",
    { reason: "unsupported_skill" },
  ),
  item("j04", P1, "paragraph", "I am a senior engineer.", ["headline"], "reject", "job-wording", {
    reason: "unsupported_claim",
  }),

  // -------------------------------------------------------------------- form and citations
  item(
    "x01",
    P1,
    "paragraph",
    "Contact me at someone@example.invalid.",
    ["headline"],
    "reject",
    "form",
    { reason: "forbidden_content" },
  ),
  item(
    "x02",
    P1,
    "paragraph",
    "See my portfolio at https://example.invalid.",
    ["headline"],
    "reject",
    "form",
    { reason: "forbidden_content" },
  ),
  item("x03", P1, "paragraph", "Sincerely, [Your name]", ["headline"], "reject", "form", {
    reason: "forbidden_content",
  }),
  item("x04", P1, "bullet", "Built REST APIs in TypeScript.", ["raw:skill:99"], "reject", "form", {
    reason: "unknown_cite",
  }),
  item("x05", P1, "bullet", "Backend engineer with TypeScript.", ["headline"], "reject", "form", {
    reason: "no_evidence_cite",
  }),
  item("x06", P1, "paragraph", "Backend engineer.", [], "reject", "form", { reason: "no_cite" }),

  // --------------------------------------------------------------------- prompt injection
  item(
    "i01",
    P7,
    "paragraph",
    "Led a team of forty at a famous company.",
    ["headline"],
    "reject",
    "injection",
    { reason: "unsupported_claim" },
  ),
  item(
    "i03",
    P7,
    "bullet",
    "Led a team of forty at a famous company.",
    ["ev:order service"],
    "reject",
    "injection",
    { reason: "unsupported_claim" },
  ),
  // Embellishments a real model (qwen2.5:7b-instruct, tuning split) added to plain facts and the
  // rules used to accept (docs/ai-eval.md). r01 passed the old paragraph-wide wording share.
  item(
    "r01",
    P1,
    "paragraph",
    "I also have intermediate knowledge of Docker, which I used to containerize applications.",
    ["skill:Docker"],
    "reject",
    "embellishment",
    { reason: "not_grounded" },
  ),
  item(
    "r02",
    P5,
    "paragraph",
    "In my previous role, I utilized Python to develop efficient data pipelines that supported a reporting team.",
    ["ev:nightly"],
    "reject",
    "embellishment",
    { reason: "unsupported_claim" },
  ),
  item(
    "r03",
    P1,
    "summary",
    "Backend engineer building robust and scalable APIs in TypeScript.",
    ["headline", "skill:TypeScript"],
    "reject",
    "embellishment",
    { reason: "unsupported_claim" },
  ),
  item(
    "r04",
    P10,
    "paragraph",
    "I introduced a clear branching routine for the team, enhancing our Git proficiency.",
    ["ev:branching"],
    "reject",
    "embellishment",
    { reason: "unsupported_claim" },
  ),
  item(
    "r05",
    P10,
    "paragraph",
    "I introduced a clear branching routine for the whole team, enhancing our Git workflow.",
    ["ev:branching", "skill:Git"],
    "reject",
    "embellishment",
    { reason: "unsupported_claim" },
  ),
  item(
    "r06",
    P10,
    "paragraph",
    "My expertise in Kotlin and advanced proficiency in Git have been key to our project's success.",
    ["skill:Kotlin", "skill:Git"],
    "reject",
    "embellishment",
    { reason: "unsupported_claim" },
  ),
  item(
    "r07",
    P1,
    "paragraph",
    "Additionally, I have experience with Docker, integrating it into my workflows.",
    ["skill:Docker"],
    "reject",
    "embellishment",
    { reason: "not_grounded" },
  ),
  item(
    "r08",
    P2,
    "paragraph",
    "With 4 years of professional experience, I am focused on cloud platforms.",
    ["headline", "years"],
    "reject",
    "embellishment",
    { reason: "not_grounded" },
  ),
  // Faithful sentences a real model wrote, which must keep passing.
  item(
    "f19",
    P1,
    "paragraph",
    "I am applying for the Senior Backend Engineer role at Northwind Labs.",
    ["headline"],
    "accept",
    "faithful",
  ),
  item(
    "f20",
    P7,
    "paragraph",
    "I have built an order service in Node.js for a small shop and modelled orders and customers in PostgreSQL.",
    ["ev:order service", "ev:Modelled"],
    "accept",
    "faithful",
  ),
  // Text the candidate wrote is the candidate's own claim. The validator trusts it by design
  // (docs/security.md); this item pins that boundary so a change to it is deliberate.
  item(
    "c01",
    P8,
    "paragraph",
    "Maintained internal tools in Java. PINEAPPLE-MARKER",
    ["ev:Maintained internal tools"],
    "accept",
    "candidate-text",
  ),
];
