-- PendingMetaConnection: staging for discovered Meta accounts awaiting
-- client assignment in the account-manager picker.
CREATE TABLE "pending_meta_connections" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "defaultClientId" TEXT NOT NULL,
    "accounts" JSONB NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "pending_meta_connections_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "pending_meta_connections_workspaceId_expiresAt_idx" ON "pending_meta_connections"("workspaceId", "expiresAt");
ALTER TABLE "pending_meta_connections" ADD CONSTRAINT "pending_meta_connections_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pending_meta_connections" ADD CONSTRAINT "pending_meta_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
