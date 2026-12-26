import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/utils/Auth/session";
import { getRoleRedirectPath } from "@/utils/Auth/authUtils";
import HiringHeader from "./HiringHeader";
import Openings from "./Openings";
import OpeningDetails from "./OpeningDetails";

/** Gate each page on a verified session, including client-side navigation. */
export default async function HiringPage({ role, openingId }) {
  const user = await getSession(await cookies());
  if (!user) redirect("/login");
  if (user.role !== role) redirect(getRoleRedirectPath(user.role));
  if (openingId && !/^[\w-]{1,128}$/.test(openingId)) notFound();

  const manager = role === "HIRING_MANAGER";
  const base = getRoleRedirectPath(role);
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || user.username;
  return (
    <div className="hiring min-h-screen bg-[#f6f7fb] text-slate-950 dark:bg-[#0d1320] dark:text-slate-50">
      <HiringHeader name={name} tenant={user.tenant?.companyName} manager={manager} base={base} />
      <main className="mx-auto max-w-[1296px] px-4 py-7 sm:px-8 sm:py-10">
        {openingId
          ? <OpeningDetails key={openingId} id={openingId} manager={manager} base={base} />
          : <Openings base={base} manager={manager} />}
      </main>
    </div>
  );
}
