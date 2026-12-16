-- Messages inbox: Messenger + Instagram DM conversations/messages.
CREATE TYPE "MessagePlatform" AS ENUM ('messenger', 'instagram');
CREATE TYPE "ConversationStatus" AS ENUM ('open', 'resolved');
CREATE TYPE "MessageDirection" AS ENUM ('inbound', 'outbound');

CREATE TABLE "conversations" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "platform" "MessagePlatform" NOT NULL,
    "providerConversationId" TEXT,
    "participantId" TEXT NOT NULL,
    "participantName" TEXT NOT NULL,
    "unreadCount" INTEGER NOT NULL DEFAULT 0,
    "status" "ConversationStatus" NOT NULL DEFAULT 'open',
    "lastMessageAt" TIMESTAMP(3),
    "lastInboundAt" TIMESTAMP(3),
    "lastMessagePreview" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "conversations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "messages" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "platform" "MessagePlatform" NOT NULL,
    "providerMessageId" TEXT NOT NULL,
    "direction" "MessageDirection" NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderName" TEXT,
    "text" TEXT NOT NULL,
    "attachments" JSONB,
    "isEcho" BOOLEAN NOT NULL DEFAULT false,
    "providerCreatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "messages_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "conversations_socialAccountId_platform_participantId_key" ON "conversations"("socialAccountId", "platform", "participantId");
CREATE INDEX "conversations_workspaceId_clientId_status_lastMessageAt_idx" ON "conversations"("workspaceId", "clientId", "status", "lastMessageAt");
CREATE INDEX "conversations_clientId_platform_unreadCount_idx" ON "conversations"("clientId", "platform", "unreadCount");
CREATE UNIQUE INDEX "messages_socialAccountId_providerMessageId_key" ON "messages"("socialAccountId", "providerMessageId");
CREATE INDEX "messages_workspaceId_clientId_providerCreatedAt_idx" ON "messages"("workspaceId", "clientId", "providerCreatedAt");
CREATE INDEX "messages_conversationId_providerCreatedAt_idx" ON "messages"("conversationId", "providerCreatedAt");

ALTER TABLE "conversations" ADD CONSTRAINT "conversations_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "social_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "messages" ADD CONSTRAINT "messages_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "messages" ADD CONSTRAINT "messages_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "messages" ADD CONSTRAINT "messages_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "social_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
