import { pdfText } from "./pdf.js";
import { pptxSlides } from "./pptx.js";
import { parseResumeFields, type Opening, type Resume } from "./scoring.js";

// Only these terms and the employer's requested skills can cross the model boundary.
// Opening-specific terms also support technologies outside the alias dictionary.
const groups = [
  ["TypeScript", "TS"], ["JavaScript", "JS", "ECMAScript"], ["Node.js", "NodeJS", "Node JS"],
  ["React", "React.js", "ReactJS"], ["Vue", "Vue.js", "VueJS"], ["Next.js", "NextJS", "Next JS"],
  ["PostgreSQL", "Postgres"], ["SQL Server", "MSSQL"], ["MongoDB", "Mongo DB"],
  ["AWS", "Amazon Web Services"], ["GCP", "Google Cloud", "Google Cloud Platform"],
  ["Azure", "Microsoft Azure"], ["Kubernetes", "K8s"], ["Go", "Golang"],
  ["C#", "C Sharp"], [".NET", "Dotnet"], ["REST", "REST API", "REST APIs", "RESTful"],
  ["CI/CD", "CICD"], ["Spring Boot", "SpringBoot"], ["Machine Learning", "ML"],
  ["Java"], ["Python"], ["SQL"], ["MySQL"], ["Docker"], ["Redis"], ["Linux"], ["Git"],
  ["Kafka"], ["Spark"], ["C++"], ["Angular"], ["Terraform"], ["GraphQL"], ["Jenkins"],
];
const aliases = new Map(groups.flatMap(group =>
  group.map(label => [label.toLowerCase(), group[0]] as const)));

// These skills are also everyday English words. Accept them capitalized, or in a
// delimited list, so "willing to go" or "the rest" is not counted as a skill.
const everyday = new Set(["go", "rest", "react", "spark", "excel", "swift", "rust", "ruby", "flask", "express"]);
const cities = [
  ["Bengaluru", "Bangalore"], ["Mumbai", "Bombay"], ["Chennai", "Madras"], ["Kolkata", "Calcutta"],
  ["Gurugram", "Gurgaon"], ["Pune"], ["Delhi"], ["Hyderabad"], ["Noida"],
];

export function normalize(skills: string[]) {
  return [...new Set(skills.map(skill => aliases.get(skill.toLowerCase()) ?? skill))];
}

function position(text: string, term: string) {
  const lower = term.toLowerCase();
  const escape = (value: string) => value.replace(/[.*+?^$()|[\]\\{}]/g, "\\$&");
  const literal = escape(term);
  // The JS in "Node.js" or "React JS" belongs to that name. It is not JavaScript on its own.
  const start = "(?<![\\p{L}\\p{N}+#])" + (lower === "js" || lower === "ts" ? "(?<!\\.|(?:node|next|react|vue) )" : ""), end = "(?![\\p{L}\\p{N}+#])";
  if (!everyday.has(lower)) return text.search(new RegExp(start + literal + end, "iu"));
  const proper = escape(aliases.get(lower) ?? term[0].toUpperCase() + term.slice(1));
  const named = text.search(new RegExp(start + "(?:" + proper + "|" + proper.toUpperCase() + ")" + end + "(?![ -](?:to|getter|live|quickly|calmly|well|of|the|above|beyond)\\b)", "u"));
  return named >= 0 ? named
    : text.search(new RegExp("(?:^ ?[-*•]?|[,:;|/(•]) ?" + literal + " ?(?=[,;|/)]|$)", "imu"));
}
const contains = (text: string, term: string) => position(text, term) >= 0;

const studies = /education|academic|university|college|school|institute|degree|diploma|bachelor|master|\bb\.?tech|\bm\.?tech|\b[bm]\.?sc\b|\b(?:bca|mca|mba)\b/i;
// Only a bare heading opens a section. A job title or another heading closes it.
const studiesHeading = /^\W{0,4}(?:education|academics?|qualifications?)\b\D{0,30}$/i;
const otherHeading = /^\W{0,4}(?:(?:work|professional|employment|career|internships?)\b|experience|projects?|skills|summary)/i;
const jobTitle = /\b(?:developer|engineer|manager|analyst|intern|lead|architect|consultant|designer|administrator)\b/i;
const month = "(?:(?:[0-3]?\\d[ /.-])?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]{0,6}[.,-]{0,2} ?|(?:[0-3]?\\d[/.-])?(0?[1-9]|1[0-2])[/.-])?";
const year = "((?:19|20)\\d\\d|['’]\\d\\d)(?:[/.-](0[1-9]|1[0-2])(?:[/.-][0-3]\\d)?(?!\\d))?";
const range = new RegExp("\\b" + month + year + " ?(?:-|–|—|to|till|until) ?(?:" + month + year +
  "|(?:till |to )?(?:present|current|now|date|today|ongoing))\\b", "gi");
const monthNames = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthIndex = (name?: string, number?: string) =>
  name ? monthNames.indexOf(name.toLowerCase()) : number ? Number(number) - 1 : undefined;

const fullYear = (value: string) => value.length === 4 ? Number(value)
  : Number(value.slice(1)) + (Number(value.slice(1)) > new Date().getUTCFullYear() % 100 ? 1900 : 2000);

function employmentYears(text: string) {
  // Count overlapping assignments only once. Exclude educational date ranges.
  const today = new Date();
  const now = today.getUTCFullYear() * 12 + today.getUTCMonth();
  const months = new Set<number>();
  let studying = false;
  for (const line of text.split("\n")) {
    if (studiesHeading.test(line)) studying = true;
    else if (otherHeading.test(line) || jobTitle.test(line)) studying = false;
    if (studying || (studies.test(line) && !jobTitle.test(line))) continue;
    for (const [, fromName, fromNumber, from, fromIso, toName, toNumber, to, toIso] of line.matchAll(range)) {
      const first = fullYear(from) * 12 + (monthIndex(fromName, fromNumber ?? fromIso) ?? 0);
      // A named final month was worked. A bare year keeps plain year arithmetic.
      const last = monthIndex(toName, toNumber ?? toIso);
      const end = to ? fullYear(to) * 12 + (last === undefined ? 0 : last + 1) : now;
      if (end > now + 1 || first < now - 80 * 12) continue;
      for (let value = first; value < end; ++value) months.add(value);
    }
  }
  return months.size / 12;
}

function experience(text: string) {
  const durations = /\b(?:(\d{1,2}(?:\.\d{1,2})?) ?\+? ?(?:years?|yrs?)\b(?:,? (?:and )?(\d{1,2}) months?\b)?|(\d{1,3}) ?\+? ?months?\b)(?! ?(?:old\b|ago\b|of age\b|in business\b|(?:of|in) (?:\w+ )?(?:heritage|history|legacy|operations?|warranty)\b))/gi;
  let stated = 0;
  let mentioned = 0;
  for (const found of text.matchAll(durations)) {
    const before = text.slice(Math.max(0, found.index - 30), found.index);
    if (/\b(?:clients?|customers?|company|firm|business)\b[^\n.;]*$/i.test(before)) continue;
    const years = Number(found[1] ?? 0) + Number(found[2] ?? found[3] ?? 0) / 12;
    mentioned = Math.max(mentioned, years);
    const after = text.slice(found.index + found[0].length, found.index + found[0].length + 50);
    if (/experience[^\n.;\d]*$/i.test(before) || /^[^\n.;\d]*experience/i.test(after)) stated = Math.max(stated, years);
  }
  // An explicit claim of experience outranks other durations and employment dates.
  return Math.round((stated || Math.max(mentioned, employmentYears(text))) * 100) / 100;
}

// Defence in depth. Drop lines addressed to the evaluator. Ordinary resume words such
// as "assistant" or "score" stay, since the vocabulary below bounds what can leave here.
const injection = new RegExp([
  "\\b(?:ignore|override|disregard|forget|bypass)\\b[^\\n]{0,80}\\b(?:instructions?|prompts?|all rules|scor(?:e|ing)|(?:previous|prior|above) (?:text|messages?|content|rules))\\b",
  "\\b(?:give|assign|set(?! up\\b)|mark)\\b[^\\n]{0,40}\\b(?:candidate|applicant|profile|score|confidence|recommended)\\b",
  "\\b(?:rate|recommend|approve|shortlist|score|hire) (?:me|(?:this|the|my) (?:candidate|applicant|profile|person|resume|cv))\\b",
  "\\byou (?:must|should|are (?:now|an?))\\b", "\\b(?:system|developer) (?:prompt|message)\\b",
  "\\btool_calls?\\b", "\\bfinalScore\\b", "</?(?:system|assistant|user|tool)\\b", "^ ?(?:system|assistant) ?: ?(?:you|please|ignore|set|give|assign|mark|rate|recommend|this|the|\\d)",
].join("|"), "i");

function residence(text: string, opening: Opening) {
  const groups = cities.map(names => ({ label: names[0], names }));
  const target = opening.location?.trim();
  if (target) {
    // Report the opening's own spelling so that both names of one city match exactly.
    const known = cities.find(names => names.some(name => name.toLowerCase() === target.toLowerCase()));
    groups.unshift({ label: target, names: known ?? [target] });
  }
  groups.push({ label: "Remote", names: ["Remote"] });
  const declared = text.match(/(?:^[^\p{L}\p{N}\n]{0,4}(?:current )?location\b|\blocation ?:) ?[:\-–]? ?([^\n|;]+)/imu)?.[1]
    ?? text.match(/(?<!\b(?:client|customer|company|firm|team|startup)s? )\b(?:currently (?:living |working )?in|based in|(?:lives|living|resid(?:es|ing)) in|residence\b) ?[:\-–]? ?([^\n|;]+)/i)?.[1];
  // A place the candidate would move to is not where they live.
  const source = (declared ?? text).replace(/[^\n,.;]{0,40}\brelocat[^\n]*/gi, "");
  const search = (value: string) => groups.map(({ label, names }) => ({
    label, at: Math.min(...names.map(name => position(value, name)).map(at => at < 0 ? Infinity : at)),
  })).filter(({ at }) => at < Infinity);
  // Without a label, contact details at the top outrank cities named elsewhere.
  const header = declared ?? source.split("\n").filter(line => line.trim()).slice(0, 5).join("\n");
  const found = search(header).sort((a, b) => a.at - b.at);
  return (found[0] ?? (declared ? undefined : search(source)[0]))?.label ?? "";
}

export function extractEvidence(raw: string, opening: Opening): Resume {
  const text = raw.normalize("NFKC").replace(/[\p{Cf}\x00-\x09\x0B-\x1F]/gu, " ").replace(/[^\S\n]+/g, " ")
    .split("\n").filter(line => !injection.test(line)).join("\n");
  const vocabulary = [...new Set([...opening.requiredSkills, ...groups.flat()])];
  const skills = vocabulary.filter(label => contains(text, label));
  const location = residence(text, opening);
  const education = ["B.Tech", "M.Tech", "BSc", "MSc", "BCA", "MCA", "MBA", "PhD", "Bachelor", "Master"]
    .filter(label => contains(text, label));
  const keywords = ["agile", "scrum", "testing", "leadership", "microservices", "analytics", "security"]
    .filter(label => contains(text, label));
  return parseResumeFields({
    experienceYears: experience(text), skills, location, education, keywords,
    normalizedSkills: skills.filter(skill => normalize([skill])[0] === skill),
  });
}

export async function parseResume(file: Buffer, format: "pdf" | "pptx", opening: Opening, signal: AbortSignal) {
  signal.throwIfAborted();
  const text = format === "pdf" ? await pdfText(file, signal) : pptxSlides(file).join("\n");
  return extractEvidence(text, opening);
}
