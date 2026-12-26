-- CreateTable
CREATE TABLE "StagedFile" (
    "profileId" INTEGER NOT NULL,
    "content" BYTEA NOT NULL,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StagedFile_pkey" PRIMARY KEY ("profileId")
);

-- CreateIndex
CREATE INDEX "StagedFile_nextAttemptAt_idx" ON "StagedFile"("nextAttemptAt");

-- AddForeignKey
ALTER TABLE "StagedFile" ADD CONSTRAINT "StagedFile_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "hiringProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
