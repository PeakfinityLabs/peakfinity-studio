-- Video QA runs (Workspace → Video QA). Additive: a new table only.
CREATE TABLE "QaRun" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "brief" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "verdict" TEXT,
    "report" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "QaRun_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "QaRun_userId_createdAt_idx" ON "QaRun"("userId", "createdAt");

ALTER TABLE "QaRun" ADD CONSTRAINT "QaRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
