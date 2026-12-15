-- Phase 1: caption templates + auto first comment bookkeeping.
ALTER TABLE "posts" ADD COLUMN "firstComment" TEXT;
ALTER TABLE "post_destinations" ADD COLUMN "firstCommentStatus" TEXT;
ALTER TABLE "post_destinations" ADD COLUMN "firstCommentId" TEXT;
ALTER TABLE "post_destinations" ADD COLUMN "firstCommentError" TEXT;

CREATE TABLE "caption_templates" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "hashtags" TEXT,
    "firstComment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "caption_templates_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "caption_templates_workspaceId_clientId_title_idx" ON "caption_templates"("workspaceId", "clientId", "title");
ALTER TABLE "caption_templates" ADD CONSTRAINT "caption_templates_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "caption_templates" ADD CONSTRAINT "caption_templates_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
