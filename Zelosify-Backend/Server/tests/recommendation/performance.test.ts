import { afterEach, expect, it, vi } from "vitest";
import { recommend } from "../../src/recommendation/index.js";
import { warmPdfWorkers } from "../../src/recommendation/pdf.js";
import { opening, mockGroq, resumePptx } from "./fixtures.js";
import { resumePdf } from "./pdf.js";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function benchmark(live: boolean, count: number) {
  const concurrency = live ? 1 : 2;
  if (!live) {
    vi.stubEnv("GROQ_API_KEY", "test");
    vi.stubGlobal("fetch", mockGroq());
    vi.spyOn(console, "info").mockImplementation(() => {});
  }
  await warmPdfWorkers(concurrency);
  const files = [resumePptx(), resumePdf()];
  const times: number[] = [];
  for (let i = 0; i < count; i += concurrency) {
    await Promise.all(Array.from({ length: concurrency }, async (_, lane) => {
      const index = (i + lane) % 2;
      const start = performance.now();
      const result = await recommend({
        opening, fileName: index ? "sample.pdf" : "sample.pptx",
        loadFile: async () => files[index],
        signal: AbortSignal.timeout(1500),
      });
      times.push(performance.now() - start);
      expect(result.score).toBe(index ? 0.9 : 1);
      expect(result.metadata.attempts.length).toBeGreaterThanOrEqual(2);
    }));
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.ceil(times.length * 0.95) - 1];
  const max = times[times.length - 1];
  console.log(JSON.stringify({
    event: "recommendation.benchmark", provider: live ? "live" : "mock",
    storage: "memory", count, concurrency, p95Ms: p95, maxMs: max,
  }));
  expect(times.length).toBe(count);
  expect(p95).toBeLessThan(2000);
  expect(max).toBeLessThanOrEqual(1500);
}

it("runs 100 profiles, 50 PDF and 50 PPTX, with simulated storage and Groq", () => benchmark(false, 100), 30_000);

// Only synthetic data. Explicit opt-in because these tests consume provider quota.
it.runIf(process.env.RUN_LIVE_GROQ === "1")("checks live Groq tool calling", () => benchmark(true, 1), 15_000);
it.runIf(process.env.RUN_LIVE_GROQ_PERF === "1")("benchmarks 100 profiles with live Groq", () => benchmark(true, 100), 180_000);
