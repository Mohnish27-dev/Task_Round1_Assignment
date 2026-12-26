import { randomUUID } from "node:crypto";
import { chooseTools, instructions, ProviderError, tools, type Tool, type Usage } from "./groq.js";
import { PdfWorkerError } from "./pdf.js";
import { parseResume, normalize } from "./resume.js";
import {
  decision, match, parseFeatures, parseOpening, parseResumeFields, score,
  type Features, type Opening, type Resume,
} from "./scoring.js";

export const RECOMMENDATION_VERSION = "groq-tools-v1";

type Input = {
  opening: Opening;
  loadFile: () => Promise<Buffer>;
  fileName: string;
  signal: AbortSignal;
  /** Correlates logs with the stored row. Never sent to the provider. */
  profileId?: number;
};

/** Carries a fixed, safe message. The queue decides whether and when to try again. */
export class RecommendationError extends Error {
  constructor(
    message: string, readonly retryable: boolean, readonly retryAfterMs = 0, readonly rateLimited = false,
  ) {
    super(message);
  }
}

export async function recommend(input: Input) {
  const runId = randomUUID();
  const started = performance.now();
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(1500)]);
  const elapsed = () => Math.round(performance.now() - started);
  const log = (event: string, data: object) => console.info(JSON.stringify({
    event: "recommendation." + event, runId, profileId: input.profileId, elapsedMs: elapsed(), ...data,
  }));
  log("start", { startTime: new Date().toISOString() });
  function checkDeadline() {
    if (signal.aborted || performance.now() - started >= 1500) throw new Error("Recommendation timed out");
  }

  let error = "Invalid recommendation input";
  let retryable = false;
  let retryAfterMs = 0;
  let rateLimited = false;
  try {
    checkDeadline();
    const opening = parseOpening(input.opening); // strips unrelated model fields
    const format = input.fileName.toLowerCase().split(".").pop();
    if (format !== "pdf" && format !== "pptx") throw new Error();
    const model = process.env.GROQ_MODEL?.trim() || "qwen/qwen3.8-27b";
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) {
      error = "GROQ_API_KEY is required";
      throw new Error();
    }

    const messages: object[] = [
      instructions,
      { role: "user", content: JSON.stringify({ opening, file: { format, parsed: false } }) },
    ];
    const completed = new Set<Tool>();
    const trace: { tool: Tool; latencyMs: number }[] = [];
    const attempts: { latencyMs: number; status: number; usage: Usage | null }[] = [];
    function onAttempt(latencyMs: number, status: number, usage?: Usage) {
      const attempt = { latencyMs, status, usage: usage ?? null };
      attempts.push(attempt);
      log("provider", attempt);
    }

    // This state belongs to one run. The model chooses tools, never storage identifiers,
    // features, score inputs or thresholds. Only validated tool results re-enter context.
    let resume: Resume;
    let features: Features;
    let vector: ReturnType<typeof match>;
    let breakdown: ReturnType<typeof score>;
    let requirements = opening;
    let needsNormalization = false;
    async function invoke(name: Exclude<Tool, "explain">) {
      switch (name) {
        case "parse_resume": {
          error = "Unable to retrieve resume";
          retryable = true;
          const file = await input.loadFile();
          checkDeadline();
          error = "Unable to parse resume";
          retryable = false;
          resume = await parseResume(file, format as "pdf" | "pptx", opening, signal).catch(cause => {
            retryable = cause instanceof PdfWorkerError;
            throw cause;
          });
          needsNormalization = resume.normalizedSkills.length !== resume.skills.length ||
            opening.requiredSkills.some(skill => normalize([skill])[0] !== skill);
          return { ...resume, needsNormalization };
        }
        case "normalize_skills":
          requirements = parseOpening({ ...opening, requiredSkills: normalize(opening.requiredSkills) });
          resume = parseResumeFields({ ...resume, normalizedSkills: normalize(resume.skills) });
          needsNormalization = false;
          if (completed.has("extract_features")) {
            features = parseFeatures({ ...features, skills: resume.normalizedSkills });
          }
          return { skills: resume.normalizedSkills, requiredSkills: requirements.requiredSkills };
        case "extract_features":
          features = parseFeatures({
            experienceYears: resume.experienceYears, location: resume.location,
            skills: needsNormalization ? resume.skills : resume.normalizedSkills,
          });
          return features;
        case "match":
          vector = match(requirements, features);
          return vector;
        case "score":
          breakdown = score(vector);
          return { ...breakdown, decision: decision(breakdown.finalScore) };
      }
    }

    // One turn may request a whole dependency chain. Dispatch only requested calls,
    // in topological order, and return each result with its original tool call ID.
    for (let turn = 0; turn <= tools.length; turn++) {
      checkDeadline();
      const available = tools.filter(name => {
        if (completed.has("score")) return name === "explain";
        return name !== "explain" && !completed.has(name) &&
          !(name === "normalize_skills" && completed.has("match"));
      });
      error = "Invalid agent response";
      retryable = true;
      const plan = await chooseTools({ signal, model, apiKey, messages, available, onAttempt })
        .catch(cause => {
          if (cause instanceof ProviderError) {
            ({ message: error, retryable, retryAfterMs } = cause);
            rateLimited = cause.status === 429;
          }
          throw cause;
        });
      checkDeadline();
      messages.push({ role: "assistant", content: null, tool_calls: plan.map(item => item.call) });
      for (const name of available) {
        const item = plan.find(item => item.call.function.name === name);
        if (!item) continue;
        const start = performance.now();
        if (name === "explain") {
          const { finalScore } = breakdown!;
          const badge = decision(finalScore);
          const metadata = {
            runId, model, attempts, trace, decision: badge, breakdown: breakdown!,
            skillCount: features!.skills.length,
            requiredSkillCount: requirements.requiredSkills.length,
            locationFound: Boolean(features!.location),
            experienceFound: features!.experienceYears > 0,
          };
          log("complete", { finalScore, decision: badge });
          return { ...item.result!, recommended: badge === "RECOMMENDED", score: finalScore, metadata };
        }
        let result: object;
        if ((name === "match" || name === "score") && needsNormalization) {
          result = { blocked: "Call normalize_skills before matching and scoring." };
        } else {
          result = await invoke(name);
          checkDeadline();
          completed.add(name);
          const step = { tool: name, latencyMs: Math.round(performance.now() - start) };
          trace.push(step);
          log("tool", step);
        }
        messages.push({ role: "tool", name, tool_call_id: item.call.id, content: JSON.stringify(result) });
      }
    }
    error = "Invalid agent response";
    throw new Error();
  } catch {
    if (signal.aborted || elapsed() >= 1500) {
      error = "Recommendation timed out";
      retryable = true;
    }
    log("error", { error, retryable, rateLimited });
    throw new RecommendationError(error, retryable, retryAfterMs, rateLimited);
  }
}
