-- 1) Fix missing Commission table (causes backup failure when querying prisma.commission.findMany)
CREATE TABLE IF NOT EXISTS "Commission" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "totalAmount" DECIMAL(65,30) NOT NULL,
    "commissionRate" DECIMAL(65,30) NOT NULL,
    "calculatedAmount" DECIMAL(65,30) NOT NULL,
    "status" TEXT NOT NULL,
    "calculatedAt" TIMESTAMP(3),
    "paidAt" TIMESTAMP(3),
    "paymentReference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "doctorPatientId" UUID,
    "salesPatientId" UUID,
    "callcenterLeadId" UUID,
    "bankoInvoiceId" UUID,
    CONSTRAINT "Commission_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Commission_userId_idx" ON "Commission"("userId");
CREATE INDEX IF NOT EXISTS "Commission_type_idx" ON "Commission"("type");
CREATE INDEX IF NOT EXISTS "Commission_status_idx" ON "Commission"("status");
CREATE INDEX IF NOT EXISTS "Commission_periodStart_periodEnd_idx" ON "Commission"("periodStart", "periodEnd");

DO $$ BEGIN
  ALTER TABLE "Commission" ADD CONSTRAINT "Commission_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Commission" ADD CONSTRAINT "Commission_doctorPatientId_fkey"
    FOREIGN KEY ("doctorPatientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Commission" ADD CONSTRAINT "Commission_salesPatientId_fkey"
    FOREIGN KEY ("salesPatientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Commission" ADD CONSTRAINT "Commission_callcenterLeadId_fkey"
    FOREIGN KEY ("callcenterLeadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "Commission" ADD CONSTRAINT "Commission_bankoInvoiceId_fkey"
    FOREIGN KEY ("bankoInvoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2) Extend IntegrationType and MessagingChannelType enums safely
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'WHATSAPP_QR';
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'TWILIO_SMS';
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'SMTP_EMAIL';
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'PBX_ASTERISK';
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'PBX_TWILIO';
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'PBX_ZADARMA';
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'AI_PROVIDER';
ALTER TYPE "IntegrationType" ADD VALUE IF NOT EXISTS 'OKLIVA_LICENSE';

ALTER TYPE "MessagingChannelType" ADD VALUE IF NOT EXISTS 'SMS';
ALTER TYPE "MessagingChannelType" ADD VALUE IF NOT EXISTS 'EMAIL';
ALTER TYPE "MessagingChannelType" ADD VALUE IF NOT EXISTS 'WEBCHAT';

-- 3) Create new enums for Messaging Provider, Session Status, and Telephony
DO $$ BEGIN
  CREATE TYPE "MessagingProvider" AS ENUM ('META_CLOUD', 'WA_QR_BRIDGE', 'TWILIO_SMS', 'SMTP_EMAIL', 'CUSTOM_WEBHOOK');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "ChannelSessionStatus" AS ENUM ('IDLE', 'QR_READY', 'CONNECTING', 'CONNECTED', 'DISCONNECTED', 'ERROR');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "CallDirection" AS ENUM ('INBOUND', 'OUTBOUND');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE "CallStatus" AS ENUM ('RINGING', 'IN_PROGRESS', 'COMPLETED', 'MISSED', 'FAILED', 'VOICEMAIL');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 4) Extend MessagingChannel with provider, QR session tracking & AI auto-reply
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "provider" "MessagingProvider" NOT NULL DEFAULT 'META_CLOUD';
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "sessionId" TEXT;
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "sessionStatus" "ChannelSessionStatus" NOT NULL DEFAULT 'IDLE';
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "lastConnectedAt" TIMESTAMP(3);
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "lastDisconnectedAt" TIMESTAMP(3);
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "lastSyncAt" TIMESTAMP(3);
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "qrCode" TEXT;
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "qrUpdatedAt" TIMESTAMP(3);
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "aiAutoReply" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "aiPrompt" TEXT;
ALTER TABLE "MessagingChannel" ADD COLUMN IF NOT EXISTS "config" JSONB;

CREATE INDEX IF NOT EXISTS "MessagingChannel_provider_idx" ON "MessagingChannel"("provider");
CREATE INDEX IF NOT EXISTS "MessagingChannel_sessionId_idx" ON "MessagingChannel"("sessionId");

-- 5) Extend Conversation with AI auto-reply override and AI analytics
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "aiAutoReply" BOOLEAN;
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "aiSummary" TEXT;
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "aiSentiment" TEXT;
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "aiIntent" TEXT;
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "aiScore" INTEGER;
ALTER TABLE "Conversation" ADD COLUMN IF NOT EXISTS "aiAnalyzedAt" TIMESTAMP(3);

-- 6) Extend Message with lossless outbox retry queue fields & AI marker
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "retryCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "nextRetryAt" TIMESTAMP(3);
ALTER TABLE "Message" ADD COLUMN IF NOT EXISTS "sentByAi" BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS "Message_status_nextRetryAt_idx" ON "Message"("status", "nextRetryAt");

-- 7) Telephony / PBX CallLog with Transcription & AI Analysis
CREATE TABLE IF NOT EXISTS "CallLog" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "externalCallId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'ASTERISK',
    "direction" "CallDirection" NOT NULL DEFAULT 'INBOUND',
    "status" "CallStatus" NOT NULL DEFAULT 'RINGING',
    "fromNumber" TEXT NOT NULL,
    "toNumber" TEXT,
    "extension" TEXT,
    "routingMode" TEXT NOT NULL DEFAULT 'pbx',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),
    "durationSec" INTEGER NOT NULL DEFAULT 0,
    "recordingUrl" TEXT,
    "transcriptText" TEXT,
    "transcriptSegments" JSONB,
    "transcriptStatus" TEXT NOT NULL DEFAULT 'NONE',
    "aiSummary" TEXT,
    "aiSentiment" TEXT,
    "aiIntent" TEXT,
    "aiScore" INTEGER,
    "aiSuggestedAction" TEXT,
    "aiAnalysis" JSONB,
    "aiAnalyzedAt" TIMESTAMP(3),
    "leadId" UUID,
    "patientId" UUID,
    "handledById" UUID,
    "notes" TEXT,
    "rawPayload" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CallLog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "CallLog_externalCallId_key" ON "CallLog"("externalCallId");
CREATE INDEX IF NOT EXISTS "CallLog_fromNumber_idx" ON "CallLog"("fromNumber");
CREATE INDEX IF NOT EXISTS "CallLog_status_idx" ON "CallLog"("status");
CREATE INDEX IF NOT EXISTS "CallLog_startedAt_idx" ON "CallLog"("startedAt");
CREATE INDEX IF NOT EXISTS "CallLog_leadId_idx" ON "CallLog"("leadId");
CREATE INDEX IF NOT EXISTS "CallLog_patientId_idx" ON "CallLog"("patientId");
CREATE INDEX IF NOT EXISTS "CallLog_handledById_idx" ON "CallLog"("handledById");

DO $$ BEGIN
  ALTER TABLE "CallLog" ADD CONSTRAINT "CallLog_leadId_fkey"
    FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "CallLog" ADD CONSTRAINT "CallLog_patientId_fkey"
    FOREIGN KEY ("patientId") REFERENCES "Patient"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "CallLog" ADD CONSTRAINT "CallLog_handledById_fkey"
    FOREIGN KEY ("handledById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 8) CRDent / Okliva License & Usage Metering tables
CREATE TABLE IF NOT EXISTS "LicenseConfig" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "productCode" TEXT NOT NULL DEFAULT 'CRDENT',
    "panelUrl" TEXT NOT NULL DEFAULT 'https://okliva.com.tr/panel',
    "apiBaseUrl" TEXT NOT NULL DEFAULT 'https://okliva.com.tr/api/v1',
    "clientKeyEnc" TEXT,
    "clientKeyHint" TEXT,
    "clientName" TEXT,
    "planCode" TEXT,
    "planName" TEXT,
    "status" TEXT NOT NULL DEFAULT 'UNCONFIGURED',
    "entitlements" JSONB,
    "quotas" JSONB,
    "usageSnapshot" JSONB,
    "validUntil" TIMESTAMP(3),
    "lastVerifiedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "signatureValid" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LicenseConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "UsageMeterEvent" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "metric" TEXT NOT NULL,
    "quantity" DECIMAL(65,30) NOT NULL DEFAULT 1,
    "unit" TEXT NOT NULL DEFAULT 'count',
    "referenceType" TEXT,
    "referenceId" TEXT,
    "metadata" JSONB,
    "syncedToOkliva" BOOLEAN NOT NULL DEFAULT false,
    "syncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UsageMeterEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "UsageMeterEvent_metric_createdAt_idx" ON "UsageMeterEvent"("metric", "createdAt");
CREATE INDEX IF NOT EXISTS "UsageMeterEvent_syncedToOkliva_createdAt_idx" ON "UsageMeterEvent"("syncedToOkliva", "createdAt");
