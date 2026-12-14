"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { parseQueueTimes } from "@/lib/time";
import { checkWorkspaceLimit } from "@/lib/usage";
import {
  CLIENT_COOKIE,
  MANAGER_ROLES,
  WORKSPACE_COOKIE,
  getClientForUser,
  requireUser,
  requireWorkspaceMember,
  slugify,
} from "@/lib/tenant";

const COOKIE_OPTS = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
};


function safeReturnTo(formData: FormData): string {
  const raw = String(formData.get("returnTo") ?? "");
  if (
    (raw === "/dashboard" || raw.startsWith("/dashboard/")) &&
    !raw.startsWith("//") &&
    !raw.includes("\\")
  ) {
    return raw;
  }
  return "/dashboard";
}

export async function switchWorkspace(formData: FormData) {
  const user = await requireUser();
  const workspaceId = String(formData.get("workspaceId") ?? "");
  // Throws if the user is not a member — forged values never stick.
  await requireWorkspaceMember(user.id, workspaceId);
  const store = await cookies();
  store.set(WORKSPACE_COOKIE, workspaceId, COOKIE_OPTS);
  store.delete(CLIENT_COOKIE);
  revalidatePath("/dashboard", "layout");
  redirect(safeReturnTo(formData));
}

export async function switchClient(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const client = await getClientForUser(user.id, clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  const store = await cookies();
  store.set(WORKSPACE_COOKIE, client.workspaceId, COOKIE_OPTS);
  store.set(CLIENT_COOKIE, client.id, COOKIE_OPTS);
  revalidatePath("/dashboard", "layout");
  redirect(safeReturnTo(formData));
}

const clientSchema = z.object({
  workspaceId: z.string().min(1),
  name: z.string().trim().min(2, "Client name is required."),
  tagline: z.string().trim().max(200).optional(),
  website: z.string().trim().max(300).optional(),
  whatsapp: z.string().trim().max(30).optional(),
  voice: z.string().trim().max(2000).optional(),
  audience: z.string().trim().max(2000).optional(),
  language: z.string().trim().max(10).optional(),
  guidelines: z.string().trim().max(4000).optional(),
  queueTimes: z.string().trim().max(100).optional(),
});

function parseQueueTimesOrNull(v?: string): string[] | null {
  if (!v) return null;
  try {
    return parseQueueTimes(v);
  } catch {
    return null;
  }
}

function emptyToNull(v?: string) {
  return v && v.length > 0 ? v : null;
}

export async function createClient(formData: FormData) {
  const user = await requireUser();
  const parsed = clientSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(`/dashboard/clients?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid input.")}`);
  }
  const data = parsed.data;
  await requireWorkspaceMember(user.id, data.workspaceId, MANAGER_ROLES);
  // M10: plan limit on clients/brands, enforced server-side.
  const clientCheck = await checkWorkspaceLimit(data.workspaceId, "clients");
  if (!clientCheck.ok) {
    redirect(`/dashboard/clients?error=${encodeURIComponent(clientCheck.message)}`);
  }
  const queueTimes = parseQueueTimesOrNull(data.queueTimes);
  if (data.queueTimes && !queueTimes) {
    redirect(`/dashboard/clients?error=${encodeURIComponent("Invalid queue times. Use 24-hour HH:mm, e.g. 11:00, 19:00.")}`);
  }

  const baseSlug = slugify(data.name);
  let slug = baseSlug;
  for (
    let i = 2;
    await prisma.client.findUnique({
      where: { workspaceId_slug: { workspaceId: data.workspaceId, slug } },
    });
    i++
  ) {
    slug = `${baseSlug}-${i}`;
  }

  const client = await prisma.client.create({
    data: {
      workspaceId: data.workspaceId,
      name: data.name,
      slug,
      tagline: emptyToNull(data.tagline),
      website: emptyToNull(data.website),
      whatsapp: emptyToNull(data.whatsapp),
      ...(queueTimes ? { queueTimes } : {}),
      brandProfile: {
        create: {
          voice: emptyToNull(data.voice),
          audience: emptyToNull(data.audience),
          language: data.language || "bn",
          guidelines: emptyToNull(data.guidelines),
        },
      },
    },
  });

  const store = await cookies();
  store.set(WORKSPACE_COOKIE, data.workspaceId, COOKIE_OPTS);
  store.set(CLIENT_COOKIE, client.id, COOKIE_OPTS);
  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/clients?saved=1");
}

export async function updateClient(formData: FormData) {
  const user = await requireUser();
  const clientId = String(formData.get("clientId") ?? "");
  const existing = await getClientForUser(user.id, clientId);
  if (!existing) throw new Error("Client not found in your workspaces.");
  await requireWorkspaceMember(user.id, existing.workspaceId, MANAGER_ROLES);

  const parsed = clientSchema
    .omit({ workspaceId: true })
    .safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(
      `/dashboard/clients?edit=${clientId}&error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid input.")}`,
    );
  }
  const data = parsed.data;
  const queueTimes = parseQueueTimesOrNull(data.queueTimes);
  if (data.queueTimes && !queueTimes) {
    redirect(
      `/dashboard/clients?edit=${clientId}&error=${encodeURIComponent("Invalid queue times. Use 24-hour HH:mm, e.g. 11:00, 19:00.")}`,
    );
  }

  await prisma.client.update({
    where: { id: clientId },
    data: {
      name: data.name,
      tagline: emptyToNull(data.tagline),
      website: emptyToNull(data.website),
      whatsapp: emptyToNull(data.whatsapp),
      ...(queueTimes ? { queueTimes } : {}),
      brandProfile: {
        upsert: {
          create: {
            voice: emptyToNull(data.voice),
            audience: emptyToNull(data.audience),
            language: data.language || "bn",
            guidelines: emptyToNull(data.guidelines),
          },
          update: {
            voice: emptyToNull(data.voice),
            audience: emptyToNull(data.audience),
            language: data.language || "bn",
            guidelines: emptyToNull(data.guidelines),
          },
        },
      },
    },
  });

  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/clients?saved=1");
}

const workspaceSchema = z.object({
  workspaceId: z.string().min(1),
  name: z.string().trim().min(2, "Workspace name is required."),
  timezone: z.string().trim().min(1).max(60),
});

export async function updateWorkspace(formData: FormData) {
  const user = await requireUser();
  const parsed = workspaceSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) {
    redirect(`/dashboard/settings?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid input.")}`);
  }
  const { workspaceId, name, timezone } = parsed.data;
  await requireWorkspaceMember(user.id, workspaceId, ["owner", "admin"]);

  await prisma.workspace.update({
    where: { id: workspaceId },
    data: { name, timezone },
  });

  revalidatePath("/dashboard", "layout");
  redirect("/dashboard/settings?saved=1");
}
