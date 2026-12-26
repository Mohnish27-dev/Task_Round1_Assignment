import HiringPage from "@/components/Hiring/HiringPage";

export const metadata = { title: "Opening details · Zelosify" };

export default async function Page({ params }) {
  return <HiringPage role="IT_VENDOR" openingId={(await params).id} />;
}
