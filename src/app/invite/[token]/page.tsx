import Link from "next/link";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { hashInviteToken, inviteValidity } from "@/lib/plans";
import { acceptInviteAction } from "@/lib/actions/team-actions";
import { Button, Card, FieldError } from "@/components/ui/primitives";

export const dynamic = "force-dynamic";

/**
 * Invite acceptance (M10). The raw token is hashed and looked up;
 * the page shows which workspace/role/email the invite is for.
 * Signed-out visitors log in or register first (callback returns
 * here); the signed-in email must match the invited email.
 */
export default async function InvitePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { token } = await params;
  const { error } = await searchParams;
  const session = await auth();

  const invite = await prisma.workspaceInvite.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    include: { workspace: { select: { name: true } } },
  });
  const validity = invite ? inviteValidity(invite) : null;
  const callback = encodeURIComponent(`/invite/${token}`);

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <Link href="/" className="mb-6 flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-lg font-extrabold text-white">
          S
        </span>
        <span className="text-lg font-bold">SocialsHub</span>
      </Link>
      <Card className="w-full max-w-md">
        <h1 className="text-2xl font-bold">Workspace invite</h1>
        <FieldError message={error} />
        {!invite ? (
          <p className="mt-3 text-sm text-slate-600">
            This invite link is invalid. Ask the person who invited you for a new
            link.
          </p>
        ) : validity === "accepted" ? (
          <p className="mt-3 text-sm text-slate-600">
            This invite was already accepted.{" "}
            <Link href="/dashboard" className="font-semibold text-brand-700 hover:underline">
              Go to your dashboard
            </Link>
            .
          </p>
        ) : validity === "expired" ? (
          <p className="mt-3 text-sm text-slate-600">
            This invite expired on {invite.expiresAt.toLocaleDateString("en-GB")}.
            Ask for a new link.
          </p>
        ) : (
          <>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              You&apos;re invited to join{" "}
              <strong className="text-slate-900">{invite.workspace.name}</strong> as{" "}
              <strong className="capitalize text-slate-900">
                {invite.role.replace("_", " ")}
              </strong>
              . This invite is for{" "}
              <strong className="text-slate-900">{invite.email}</strong> and expires{" "}
              {invite.expiresAt.toLocaleDateString("en-GB")}.
            </p>
            {session?.user ? (
              session.user.email?.toLowerCase() === invite.email ? (
                <form action={acceptInviteAction} className="mt-6">
                  <input type="hidden" name="token" value={token} />
                  <Button type="submit" className="w-full">
                    Accept invite &amp; join {invite.workspace.name}
                  </Button>
                </form>
              ) : (
                <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                  You&apos;re logged in as {session.user.email}, but this invite is
                  for {invite.email}. Log out and log in with the invited email to
                  accept.
                </p>
              )
            ) : (
              <div className="mt-6 space-y-3">
                <Link
                  href={`/login?callbackUrl=${callback}`}
                  className="block rounded-lg bg-brand-600 px-4 py-2 text-center text-sm font-semibold text-white hover:bg-brand-700"
                >
                  Log in to accept
                </Link>
                <Link
                  href={`/register?callbackUrl=${callback}`}
                  className="block rounded-lg border border-slate-300 bg-white px-4 py-2 text-center text-sm font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Create account with {invite.email}
                </Link>
                <p className="text-center text-xs text-slate-500">
                  Use the invited email address — the invite only works for it.
                </p>
              </div>
            )}
          </>
        )}
      </Card>
    </main>
  );
}
