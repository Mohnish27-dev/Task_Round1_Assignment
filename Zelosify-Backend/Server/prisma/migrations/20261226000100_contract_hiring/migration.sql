-- CreateEnum
CREATE TYPE "OpeningStatus" AS ENUM ('OPEN', 'CLOSED', 'ON_HOLD');

-- CreateEnum
CREATE TYPE "ProfileStatus" AS ENUM ('SUBMITTED', 'SHORTLISTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RecommendationState" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "Opening" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT,
    "contractType" TEXT,
    "hiringManagerId" TEXT NOT NULL,
    "experienceMin" INTEGER NOT NULL,
    "experienceMax" INTEGER,
    "requiredSkills" TEXT[] NOT NULL CHECK (cardinality("requiredSkills") > 0),
    "postedDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expectedCompletionDate" TIMESTAMP(3),
    "actionDate" TIMESTAMP(3),
    "status" "OpeningStatus" NOT NULL DEFAULT 'OPEN',

    CONSTRAINT "Opening_pkey" PRIMARY KEY ("id"),
    CHECK ("experienceMin" >= 0 AND "experienceMax" >= "experienceMin")
);

-- CreateTable
CREATE TABLE "hiringProfile" (
    "id" SERIAL NOT NULL,
    "openingId" TEXT NOT NULL,
    "s3Key" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "uploadedBy" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "ProfileStatus" NOT NULL DEFAULT 'SUBMITTED',
    "shortlistedBy" TEXT,
    "shortlistedAt" TIMESTAMP(3),
    "rejectedBy" TEXT,
    "rejectedAt" TIMESTAMP(3),
    "recommended" BOOLEAN,
    "recommendationScore" DOUBLE PRECISION,
    "recommendationReason" TEXT,
    "recommendationLatencyMs" INTEGER,
    "recommendationVersion" TEXT,
    "recommendationConfidence" DOUBLE PRECISION,
    "recommendedAt" TIMESTAMP(3),
    "recommendationState" "RecommendationState" NOT NULL DEFAULT 'PENDING',
    "recommendationMetadata" JSONB,
    "recommendationAttempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3),
    "claimedAt" TIMESTAMP(3),
    "isDeleted" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "hiringProfile_pkey" PRIMARY KEY ("id"),
    CHECK ("recommendationScore" BETWEEN 0 AND 1),
    CHECK ("recommendationConfidence" BETWEEN 0 AND 1)
);

-- CreateIndex
CREATE INDEX "Opening_tenantId_status_postedDate_id_idx" ON "Opening"("tenantId", "status", "postedDate", "id");

-- CreateIndex
CREATE INDEX "Opening_tenantId_hiringManagerId_postedDate_id_idx" ON "Opening"("tenantId", "hiringManagerId", "postedDate", "id");

-- CreateIndex
CREATE UNIQUE INDEX "hiringProfile_s3Key_key" ON "hiringProfile"("s3Key");

-- CreateIndex
CREATE INDEX "hiringProfile_openingId_isDeleted_submittedAt_id_idx" ON "hiringProfile"("openingId", "isDeleted", "submittedAt", "id");

-- CreateIndex
CREATE INDEX "hiringProfile_openingId_uploadedBy_isDeleted_idx" ON "hiringProfile"("openingId", "uploadedBy", "isDeleted");

-- CreateIndex
CREATE INDEX "hiringProfile_recommended_idx" ON "hiringProfile"("recommended");

-- CreateIndex
CREATE INDEX "hiringProfile_recommendationState_isDeleted_claimedAt_id_idx" ON "hiringProfile"("recommendationState", "isDeleted", "claimedAt", "id");

-- AddForeignKey
ALTER TABLE "Opening" ADD CONSTRAINT "Opening_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenants"("tenantId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Opening" ADD CONSTRAINT "Opening_hiringManagerId_fkey" FOREIGN KEY ("hiringManagerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hiringProfile" ADD CONSTRAINT "hiringProfile_openingId_fkey" FOREIGN KEY ("openingId") REFERENCES "Opening"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hiringProfile" ADD CONSTRAINT "hiringProfile_uploadedBy_fkey" FOREIGN KEY ("uploadedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
