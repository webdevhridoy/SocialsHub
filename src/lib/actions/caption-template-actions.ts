"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  EDITOR_ROLES,
  getClientForUser,
  requireUser,
  requireWorkspaceMember,
} from "@/lib/tenant";

/** Caption template CRUD (Phase 1), scoped to one client/brand. */

const templateSchema = z.object({
  templateId: z.string().optional(),
  clientId: z.string().min(1),
  title: z.string().trim().min(1, "Template title is required.").max(120),
  body: z.string().trim().min(1, "Template caption is required.").max(10000),
  hashtags: z.string().trim().max(1000).optional(),
  firstComment: z.string().trim().max(2000).optional(),
});

function fail(message: string): never {
  redirect(`/dashboard/composer?error=${encodeURIComponent(message)}`);
}

export async function saveCaptionTemplate(formData: FormData) {
  const user = await requireUser();
  const parsed = templateSchema.safeParse({
    templateId: String(formData.get("templateId") ?? "") || undefined,
    clientId: String(formData.get("clientId") ?? ""),
    title: String(formData.get("title") ?? ""),
    body: String(formData.get("body") ?? ""),
    hashtags: String(formData.get("hashtags") ?? "") || undefined,
    firstComment: String(formData.get("firstComment") ?? "") || undefined,
  });
  if (!parsed.success) {
    fail(parsed.error.issues[0]?.message ?? "Invalid template.");
  }
  const data = parsed.data;
  const client = await getClientForUser(user.id, data.clientId);
  if (!client) throw new Error("Client not found in your workspaces.");
  await requireWorkspaceMember(user.id, client.workspaceId, EDITOR_ROLES);

  const values = {
    title: data.title,
    body: data.body,
    hashtags: data.hashtags ?? null,
    firstComment: data.firstComment ?? null,
  };
  if (data.templateId) {
    const existing = await prisma.captionTemplate.findFirst({
      where: {
        id: data.templateId,
        workspaceId: client.workspaceId,
        clientId: client.id,
      },
      select: { id: true },
    });
    if (!existing) fail("Template not found for this client.");
    await prisma.captionTemplate.update({
      where: { id: existing.id },
      data: values,
    });
  } else {
    await prisma.captionTemplate.create({
      data: {
        workspaceId: client.workspaceId,
        clientId: client.id,
        ...values,
      },
    });
  }
  revalidatePath("/dashboard/composer");
  redirect("/dashboard/composer?templateSaved=1");
}

export async function deleteCaptionTemplate(formData: FormData) {
  const user = await requireUser();
  const templateId = String(formData.get("templateId") ?? "");
  const template = await prisma.captionTemplate.findFirst({
    where: {
      id: templateId,
      workspace: { members: { some: { userId: user.id } } },
    },
    select: { id: true, workspaceId: true },
  });
  if (!template) throw new Error("Template not found in your workspaces.");
  await requireWorkspaceMember(user.id, template.workspaceId, EDITOR_ROLES);
  await prisma.captionTemplate.delete({ where: { id: template.id } });
  revalidatePath("/dashboard/composer");
  redirect("/dashboard/composer?templateSaved=1");
}
