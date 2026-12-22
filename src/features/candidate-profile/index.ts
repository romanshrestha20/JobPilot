import "server-only";
import { db } from "@/lib/db";
import { createEntryService } from "./entries";
import { createEducationRepository, toEducationDto } from "./education/repository";
import { educationInputSchema } from "./education/validation";
import { createExperienceRepository, toExperienceDto } from "./experience/repository";
import { experienceInputSchema } from "./experience/validation";
import { createProjectRepository, toProjectDto } from "./projects/repository";
import { projectInputSchema } from "./projects/validation";
import { createProfileRepository } from "./repository";
import { createProfileService } from "./service";
import { createSkillRepository } from "./skills/repository";
import { createSkillService } from "./skills/service";
import { createExpandedProfileRepository } from "./expanded-repository";
import { createExpandedProfileService } from "./expanded-service";
import { createSharedProfileSuggestionApplication } from "./suggestion-application";

// Composition root: the only place the concrete database is bound to the use cases.
const service = createProfileService(createProfileRepository(db));
const skills = createSkillService(createSkillRepository(db));
const experience = createEntryService({
  schema: experienceInputSchema,
  repository: createExperienceRepository(db),
  toDto: toExperienceDto,
});
const education = createEntryService({
  schema: educationInputSchema,
  repository: createEducationRepository(db),
  toDto: toEducationDto,
});
const projects = createEntryService({
  schema: projectInputSchema,
  repository: createProjectRepository(db),
  toDto: toProjectDto,
});
const expanded = createExpandedProfileService(createExpandedProfileRepository(db));
const suggestionApplication = createSharedProfileSuggestionApplication(db);

export const getMyProfile = service.getMyProfile;
export const updateMyProfile = service.updateMyProfile;
export const listMySkills = skills.listMySkills;
export const addMySkill = skills.addMySkill;
export const updateMySkill = skills.updateMySkill;
export const removeMySkill = skills.removeMySkill;
export const listMyExperience = experience.list;
export const addMyExperience = experience.add;
export const updateMyExperience = experience.update;
export const removeMyExperience = experience.remove;
export const listMyEducation = education.list;
export const addMyEducation = education.add;
export const updateMyEducation = education.update;
export const removeMyEducation = education.remove;
export const listMyProjects = projects.list;
export const addMyProject = projects.add;
export const updateMyProject = projects.update;
export const removeMyProject = projects.remove;
export const getMyExpandedProfile = expanded.getMyExpandedProfile;
export const saveMyContact = expanded.saveContact;
export const saveMyPreferences = expanded.savePreferences;
export const addMyCertification = expanded.addCertification;
export const removeMyCertification = expanded.removeCertification;
export const addMyAchievement = expanded.addAchievement;
export const removeMyAchievement = expanded.removeAchievement;
export const addMyProfessionalLink = expanded.addProfessionalLink;
export const removeMyProfessionalLink = expanded.removeProfessionalLink;
export const applySharedProfileSuggestions = suggestionApplication.apply;
export const getMyProfileRevision = suggestionApplication.getRevision;

export { toFormValues } from "./form";
export type { ProfileFormState, ProfileFormValues } from "./form";
export type { UpdateProfileResult } from "./service";
export type { CandidateProfileDto, ProfileInput, WorkMode } from "./validation";
export type { AddSkillResult, UpdateSkillResult } from "./skills/service";
export type { CandidateSkillDto, SkillInput, SkillLevel } from "./skills/validation";
export { SKILL_LEVELS, SKILL_LEVEL_LABELS, SKILL_LIMITS } from "./skills/validation";
export { profileCompleteness } from "./completeness";
export type { ProfileCompleteness } from "./completeness";
export { sharedProfileSuggestionSchema, sharedSuggestionSources } from "./suggestion-application";
export type {
  SharedProfileSuggestion,
  SuggestionApplicationResult,
} from "./suggestion-application";
export type { AddEntryResult, UpdateEntryResult } from "./entries";
export type { CandidateEducationDto } from "./education/validation";
export type { CandidateExperienceDto } from "./experience/validation";
export type { CandidateProjectDto } from "./projects/validation";
export { ProfileForm } from "./ui/profile-form";
export { ProfileChecklist } from "./ui/profile-checklist";
export { EducationSection } from "./ui/education-section";
export { ExperienceSection } from "./ui/experience-section";
export { ProjectsSection } from "./ui/projects-section";
export { SkillsSection } from "./ui/skills-section";
