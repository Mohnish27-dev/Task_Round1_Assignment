/** Shared presentation helpers. Scores and decisions are always server-provided. */
const dateFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" });

/** Render a hiring date using the viewer's local time zone. */
export function formatDate(value) {
  return value ? dateFormat.format(new Date(value)) : "—";
}

/** Display either a closed or a minimum-only experience range. */
export function experience({ experienceMin: min, experienceMax: max }) {
  return `${min}${max == null ? "+" : min === max ? "" : "–" + max} ${max === 1 && min === 1 ? "year" : "years"}`;
}

/** Format fractional scores for display without recalculating the badge. */
export function percentage(value) {
  if (value == null) return "—";
  // Truncate at two decimals so a value just below a badge threshold stays below it.
  return `${Math.floor(value * 10000 + 1e-9) / 100}%`;
}
