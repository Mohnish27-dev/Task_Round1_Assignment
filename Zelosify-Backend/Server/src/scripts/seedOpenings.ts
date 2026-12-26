import "dotenv/config";
import prisma from "../config/prisma/prisma.js";

const tenantId = "c4254117-9e06-4a00-ade9-d23985a16c12";
const positions: [string, string, string, number, number | null, string[], string][] = [
  ["Backend Engineer", "Pune", "6 months", 3, 6, ["TypeScript", "Node.js", "PostgreSQL", "AWS"], "Build and maintain the partner API and event processing services."],
  ["Product Designer", "Remote", "12 months", 4, 7, ["Figma", "Prototyping", "User research"], "Lead discovery and design for the procurement workspace."],
  ["Data Engineer", "Hyderabad", "Contract to hire", 3, 5, ["Python", "SQL", "Spark"], "Build data pipelines for supply chain forecasting."],
  ["Frontend Engineer", "Bengaluru", "6 months", 2, 5, ["React", "TypeScript", "CSS"], "Develop accessible interfaces and shared components for the design system."],
  ["Cloud Architect", "Mumbai", "12 months", 8, null, ["AWS", "Terraform", "Kubernetes"], "Plan and deliver the migration of internal services to AWS."],
  ["QA Automation Engineer", "Remote", "3 months", 2, 4, ["Playwright", "JavaScript", "CI/CD"], "Extend browser coverage across the vendor platform."],
  ["Site Reliability Engineer", "Pune", "Contract to hire", 4, 8, ["Linux", "Kubernetes", "Prometheus"], "Improve incident response and service reliability across regions."],
  ["Business Analyst", "Delhi", "6 months", 3, 6, ["SQL", "Excel", "Power BI"], "Translate purchasing trends into actionable reporting for finance."],
  ["Mobile Engineer", "Remote", "9 months", 3, 7, ["Kotlin", "Android", "Java"], "Own offline functionality in the field operations app."],
  ["Machine Learning Engineer", "Bengaluru", "12 months", 5, 9, ["Python", "PyTorch", "MLOps"], "Deploy forecasting models and monitor inference quality."],
  ["Platform Engineer", "Chennai", "6 months", 4, 7, ["Go", "Docker", "Terraform"], "Build internal tooling for self-service environments."],
  ["Technical Writer", "Remote", "3 months", 1, 3, ["Markdown", "OpenAPI", "Git"], "Document the partner API and create integration tutorials."],
];

/**
 * Creates the demo tenant, then its openings once a hiring manager has been registered.
 * Users are not created here because each one also needs an account in Keycloak.
 * Safe to run repeatedly.
 */
async function seedOpenings() {
  const manager = await prisma.$transaction(async db => {
    await db.tenants.upsert({
      where: { tenantId }, create: { tenantId, companyName: "Bruce Wayne Corp" }, update: {},
    });
    const manager = await db.user.findFirst({
      where: { tenantId, role: "HIRING_MANAGER" }, orderBy: { id: "asc" }, select: { id: true, username: true },
    });
    if (!manager) return null;
    await db.opening.createMany({
      data: positions.map(([title, location, contractType, experienceMin, experienceMax, requiredSkills, description], i) => ({
        id: "5f816000-deea-4192-b93e-" + String(i + 1).padStart(12, "0"),
        tenantId, hiringManagerId: manager.id, title, location, contractType,
        experienceMin, experienceMax, requiredSkills, description,
        postedDate: new Date(Date.now() - i * 86400000),
        expectedCompletionDate: new Date(Date.now() + (30 - i) * 86400000),
      })),
      skipDuplicates: true,
    });
    return manager;
  });
  console.log("Demo tenant ready. tenantId: " + tenantId);
  console.log(manager ? "Openings ready, managed by " + manager.username + "."
    : "No openings yet. Register a HIRING_MANAGER with this tenantId, then run this again.");
}

if (process.env.NODE_ENV === "production") throw new Error("The demo seed is for development only");
await seedOpenings().finally(() => prisma.$disconnect());
