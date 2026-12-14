-- Shared ad accounts: one ad account (one card) usable for boosting
-- every brand/client in the workspace when shared = true.
ALTER TABLE "ad_accounts" ADD COLUMN "shared" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "ad_accounts_workspaceId_shared_idx" ON "ad_accounts"("workspaceId", "shared");
