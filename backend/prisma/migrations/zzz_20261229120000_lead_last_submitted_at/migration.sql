-- Track latest submission timestamp on Lead so repeat inquiries surface at top of leads list
ALTER TABLE "Lead" ADD COLUMN IF NOT EXISTS "lastSubmittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

UPDATE "Lead" l
SET "lastSubmittedAt" = GREATEST(
  l."createdAt",
  COALESCE(
    (SELECT MAX(s."submittedAt") FROM "LeadSubmission" s WHERE s."leadId" = l."id"),
    l."createdAt"
  )
);

CREATE INDEX IF NOT EXISTS "Lead_lastSubmittedAt_idx" ON "Lead"("lastSubmittedAt");
