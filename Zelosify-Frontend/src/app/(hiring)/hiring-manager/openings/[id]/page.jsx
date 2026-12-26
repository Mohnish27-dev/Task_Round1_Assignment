import HiringPage from "@/components/Hiring/HiringPage";

export const metadata = { title: "Opening details · Zelosify" };

export default async function Page({ params }) {
  return <HiringPage role="HIRING_MANAGER" openingId={(await params).id} />;
}
