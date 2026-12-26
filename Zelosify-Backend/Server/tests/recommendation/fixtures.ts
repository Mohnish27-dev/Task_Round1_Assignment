import { zipSync, strToU8 } from "fflate";

export const opening = {
  title: "Backend Engineer",
  requiredSkills: ["TypeScript", "Node.js", "PostgreSQL", "AWS"],
  location: "Pune",
  experienceMin: 3,
  experienceMax: 6,
};

export function resumePptx(text = "5 years experience\nLocation: Pune\nSkills: TS, NodeJS, PostgreSQL, AWS\nEducation: B.Tech") {
  const runs = text.split("\n").map(line =>
    '<a:p><a:r><a:t>' + line.replaceAll("&", "&amp;").replaceAll("<", "&lt;") + '</a:t></a:r></a:p>'
  ).join("");
  return Buffer.from(zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/></Types>'),
    "ppt/presentation.xml": strToU8('<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldIdLst/></p:presentation>'),
    "ppt/slides/slide1.xml": strToU8('<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><p:sp><p:txBody>' + runs + '</p:txBody></p:sp></p:spTree></p:cSld></p:sld>'),
  }));
}

export function toolReply(names: string[], args: unknown = {}) {
  const tool_calls = names.map((name, i) => ({
    type: "function", id: "call_" + name + i,
    function: { name, arguments: JSON.stringify(args) },
  }));
  return Response.json({
    choices: [{ message: { role: "assistant", content: null, tool_calls } }],
    usage: { prompt_tokens: 50, completion_tokens: 20, total_tokens: 70 },
  });
}

// No network passthrough. Only the transport is mocked.
export function mockGroq(): typeof fetch {
  return async (request, init) => {
    if (String(request) !== "https://api.groq.com/openai/v1/chat/completions") {
      throw new Error("Unexpected network request in recommendation test");
    }
    const { messages } = JSON.parse(String(init?.body));
    if (messages.some((m: { name: string }) => m.name === "score")) {
      return toolReply(["explain"], {
        confidence: 0.9,
        reason: "Simulated Groq response for the local test. Review the skills, experience and location against the opening.",
      });
    }
    return toolReply(["parse_resume", "normalize_skills", "extract_features", "match", "score"]);
  };
}
