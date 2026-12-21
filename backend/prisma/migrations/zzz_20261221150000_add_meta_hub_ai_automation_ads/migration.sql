-- Okliva Meta Hub Dual-Mode + Omnichannel AI Automation + AI Ads Manager

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_enum e
        JOIN pg_type t ON t.oid = e.enumtypid
        WHERE t.typname = 'MessagingProvider' AND e.enumlabel = 'OKLIVA_META_HUB'
    ) THEN
        ALTER TYPE "MessagingProvider" ADD VALUE 'OKLIVA_META_HUB';
    END IF;
END $$;

ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "aiPausedUntil" TIMESTAMP(3);
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "needsHumanAttention" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "aiHandoffReason" TEXT;

CREATE TABLE IF NOT EXISTS "ClinicAutomationSettings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" TEXT NOT NULL DEFAULT 'default',
    "metaHubMode" TEXT NOT NULL DEFAULT 'LOCAL',
    "metaHubTestEventCode" TEXT,
    "aiDebounceSeconds" INTEGER NOT NULL DEFAULT 5,
    "aiTakeoverHours" INTEGER NOT NULL DEFAULT 4,
    "aiWorkingHoursStart" TEXT NOT NULL DEFAULT '09:00',
    "aiWorkingHoursEnd" TEXT NOT NULL DEFAULT '19:00',
    "aiAfterHoursPrompt" TEXT,
    "aiAdsMaxDailyBudget" DECIMAL(65,30) DEFAULT 5000,
    "aiAdsMaxBudgetStepPct" INTEGER NOT NULL DEFAULT 30,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ClinicAutomationSettings_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ClinicAutomationSettings_key_key" ON "ClinicAutomationSettings"("key");

CREATE TABLE IF NOT EXISTS "AdRecommendation" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaignExternalId" TEXT,
    "adsetExternalId" TEXT,
    "adExternalId" TEXT,
    "entityType" TEXT NOT NULL DEFAULT 'campaign',
    "entityName" TEXT NOT NULL,
    "actionType" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "suggestedChanges" JSONB,
    "currentMetrics" JSONB,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "appliedById" UUID,
    "appliedAt" TIMESTAMP(3),
    "applyError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AdRecommendation_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AdRecommendation_status_createdAt_idx" ON "AdRecommendation"("status", "createdAt");
CREATE INDEX IF NOT EXISTS "AdRecommendation_campaignExternalId_idx" ON "AdRecommendation"("campaignExternalId");
