/** Validate the HTTP-only session server-side. Never trust a client role hint. */
export async function getSession(cookies) {
  const access = cookies.get("access_token");
  if (!access) return null;
  const api = process.env.NEXT_PUBLIC_BACKEND_URL || "http://localhost:5000/api/v1";
  const response = await fetch(`${api.replace(/\/$/, "")}/auth/user`, {
    headers: { Cookie: `access_token=${encodeURIComponent(access.value)}` },
    cache: "no-store",
    signal: AbortSignal.timeout(5000),
    redirect: "error",
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error("Session check failed");
  return response.json();
}
