import Link from "next/link";
import { RegisterForm } from "@/components/auth-forms";

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const { callbackUrl } = await searchParams;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-lg font-extrabold text-white">S</span>
        <span className="text-lg font-bold">SocialsHub</span>
      </Link>
      <RegisterForm callbackUrl={callbackUrl} />
    </main>
  );
}
