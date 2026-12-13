CREATE TABLE "McpCredential" (
  "tokenHash" TEXT PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "challenge" TEXT
);

CREATE INDEX "McpCredential_userId_idx" ON "McpCredential"("userId");
CREATE INDEX "McpCredential_expiresAt_idx" ON "McpCredential"("expiresAt");
