"use client";

import { startTransition } from "react";
import { useRouter } from "next/navigation";
import { LoadError } from "@/components/Hiring/Controls";

export default function HiringError({ reset }) {
  const router = useRouter();
  // The session check runs on the server, so refetch it before rendering again.
  const retry = () => startTransition(() => { router.refresh(); reset(); });
  return <LoadError message="We could not display this page. Please try again." retry={retry} />;
}
