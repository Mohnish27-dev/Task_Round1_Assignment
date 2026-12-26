import { exactly, ValidationError, validator } from "../utils/validation/validator.js";

const years = { type: "number", minimum: 0, maximum: 100 };
const skills = { type: "array", maxItems: 160, items: { type: "string", maxLength: 100, pattern: "\\S" } };
const fraction = { type: "number", minimum: 0, maximum: 1 };

export type Opening = {
  title: string;
  requiredSkills: string[];
  location: string | null;
  experienceMin: number;
  experienceMax: number | null;
};
export type Features = { experienceYears: number; skills: string[]; location: string };
export type Resume = Features & { normalizedSkills: string[]; education: string[]; keywords: string[] };
type Components = { skillMatchScore: number; experienceMatchScore: number; locationMatchScore: number };

const validOpening = validator<Opening>(exactly({
  title: { type: "string", maxLength: 256, pattern: "\\S" },
  requiredSkills: { ...skills, minItems: 1 },
  location: { type: "string", maxLength: 256, nullable: true },
  experienceMin: years,
  experienceMax: { ...years, nullable: true },
}));

/** Copies only the fields the agent may see, so other model fields can never reach the provider. */
export function parseOpening(input: Opening): Opening {
  const { title, requiredSkills, location, experienceMin, experienceMax } = input;
  const opening = validOpening({ title, requiredSkills, location, experienceMin, experienceMax });
  if (opening.experienceMax !== null && opening.experienceMax < opening.experienceMin) throw new ValidationError();
  return { ...opening, title: title.trim(), requiredSkills: requiredSkills.map(skill => skill.trim()) };
}

const features = { experienceYears: years, skills, location: { type: "string", maxLength: 256 } };
export const parseFeatures = validator<Features>(exactly(features));
export const parseResumeFields = validator<Resume>(exactly({
  ...features, normalizedSkills: skills, education: skills, keywords: skills,
}));

const components = { skillMatchScore: fraction, experienceMatchScore: fraction, locationMatchScore: fraction };
const parseVector = validator<Features & Components>(exactly({ ...features, ...components }));
const parseBreakdown = validator<Components & { finalScore: number }>(exactly({ ...components, finalScore: fraction }));

export function match(opening: Opening, candidate: Features) {
  const required = new Set(opening.requiredSkills);
  const overlapping = [...new Set(candidate.skills)].filter(skill => required.has(skill));
  const exp = candidate.experienceYears;
  const location = opening.location?.trim().toLowerCase();
  return parseVector({
    ...candidate,
    skillMatchScore: overlapping.length / required.size,
    experienceMatchScore: exp < opening.experienceMin ? 0 :
      opening.experienceMax !== null && exp > opening.experienceMax ? 0.8 : 1,
    locationMatchScore: !location || location === "remote" ||
      location === candidate.location.trim().toLowerCase() ? 1 : 0.5,
  });
}

export function score(input: Components) {
  const { skillMatchScore, experienceMatchScore, locationMatchScore } = input;
  return parseBreakdown({
    skillMatchScore, experienceMatchScore, locationMatchScore,
    // Remove binary rounding noise before applying the exact 0.50 and 0.75 thresholds.
    finalScore: Number((0.5 * skillMatchScore + 0.3 * experienceMatchScore + 0.2 * locationMatchScore).toFixed(12)),
  });
}

export function decision(value: number) {
  return value >= 0.75 ? "RECOMMENDED" : value >= 0.5 ? "BORDERLINE" : "NOT_RECOMMENDED";
}
