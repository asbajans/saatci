-- Idempotent migration: LeadSubmission deduplication, TreatmentItem completion progress,
-- Appointment WhatsApp reminder flags, and ClinicAutomationSettings WhatsApp template fields.

CREATE TABLE IF NOT EXISTS "LeadSubmission" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "leadId" UUID NOT NULL,
  "patientId" UUID,
  "name" TEXT,
  "phone" TEXT,
  "email" TEXT,
  "source" TEXT NOT NULL,
  "campaignId" UUID,
  "formId" UUID,
  "externalId" TEXT,
  "utmSource" TEXT,
  "utmMedium" TEXT,
  "utmCampaign" TEXT,
  "description" TEXT,
  "rawPayload" JSONB,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "LeadSubmission_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "LeadSubmission_leadId_submittedAt_idx" ON "LeadSubmission"("leadId", "submittedAt");
CREATE INDEX IF NOT EXISTS "LeadSubmission_patientId_submittedAt_idx" ON "LeadSubmission"("patientId", "submittedAt");
CREATE INDEX IF NOT EXISTS "LeadSubmission_externalId_idx" ON "LeadSubmission"("externalId");

DO $$ BEGIN
  ALTER TABLE "LeadSubmission"
    ADD CONSTRAINT "LeadSubmission_leadId_fkey"
    FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "LeadSubmission"
    ADD CONSTRAINT "LeadSubmission_patientId_fkey"
    FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "LeadSubmission"
    ADD CONSTRAINT "LeadSubmission_campaignId_fkey"
    FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "LeadSubmission"
    ADD CONSTRAINT "LeadSubmission_formId_fkey"
    FOREIGN KEY ("formId") REFERENCES "WebsiteForm"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- TreatmentItem completion tracking
ALTER TABLE "TreatmentItem" ADD COLUMN IF NOT EXISTS "isCompleted" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "TreatmentItem" ADD COLUMN IF NOT EXISTS "completedAt" TIMESTAMP(3);
ALTER TABLE "TreatmentItem" ADD COLUMN IF NOT EXISTS "completedById" UUID;

CREATE INDEX IF NOT EXISTS "TreatmentItem_completedById_idx" ON "TreatmentItem"("completedById");

DO $$ BEGIN
  ALTER TABLE "TreatmentItem"
    ADD CONSTRAINT "TreatmentItem_completedById_fkey"
    FOREIGN KEY ("completedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Appointment WhatsApp reminder tracking
ALTER TABLE "Appointment" ADD COLUMN IF NOT EXISTS "waReminder24SentAt" TIMESTAMP(3);
ALTER TABLE "Appointment" ADD COLUMN IF NOT EXISTS "waReminder2SentAt" TIMESTAMP(3);

-- ClinicAutomationSettings WhatsApp reminder & template fields
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waReminderEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waReminderHoursBefore" INTEGER NOT NULL DEFAULT 24;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waReminderSecondEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waReminderSecondHours" INTEGER NOT NULL DEFAULT 2;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waClinicName" TEXT;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waClinicAddress" TEXT;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waClinicPhone" TEXT;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waTemplateReminder" TEXT;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waTemplateAppointment" TEXT;
ALTER TABLE "ClinicAutomationSettings" ADD COLUMN IF NOT EXISTS "waTemplateTreatmentPlan" TEXT;
