-- CreateEnum
CREATE TYPE "CommentStatus" AS ENUM ('open', 'replied', 'hidden', 'resolved');

-- CreateTable
CREATE TABLE "comments" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "provider" "SocialPlatform" NOT NULL,
    "providerCommentId" TEXT NOT NULL,
    "providerPostId" TEXT NOT NULL,
    "parentProviderId" TEXT,
    "authorName" TEXT NOT NULL,
    "authorId" TEXT,
    "text" TEXT NOT NULL,
    "permalink" TEXT,
    "status" "CommentStatus" NOT NULL DEFAULT 'open',
    "isLead" BOOLEAN NOT NULL DEFAULT false,
    "leadReason" TEXT,
    "assignedToId" TEXT,
    "repliedAt" TIMESTAMP(3),
    "providerCreatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "saved_replies" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "category" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "saved_replies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "webhook_events" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'meta',
    "eventType" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "processedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comments_workspaceId_clientId_status_providerCreatedAt_idx" ON "comments"("workspaceId", "clientId", "status", "providerCreatedAt");

-- CreateIndex
CREATE INDEX "comments_clientId_isLead_status_idx" ON "comments"("clientId", "isLead", "status");

-- CreateIndex
CREATE INDEX "comments_providerPostId_idx" ON "comments"("providerPostId");

-- CreateIndex
CREATE UNIQUE INDEX "comments_socialAccountId_providerCommentId_key" ON "comments"("socialAccountId", "providerCommentId");

-- CreateIndex
CREATE INDEX "saved_replies_workspaceId_clientId_title_idx" ON "saved_replies"("workspaceId", "clientId", "title");

-- CreateIndex
CREATE INDEX "webhook_events_provider_eventType_createdAt_idx" ON "webhook_events"("provider", "eventType", "createdAt");

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "social_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_assignedToId_fkey" FOREIGN KEY ("assignedToId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_replies" ADD CONSTRAINT "saved_replies_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "saved_replies" ADD CONSTRAINT "saved_replies_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

