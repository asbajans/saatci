-- Mobile app foundation (client clinic): clinicCode on LicenseConfig, UserDevice, Notification, UserSipAccount
-- Idempotent migration: safe to run on existing databases.

-- 1) LicenseConfig addition
ALTER TABLE "LicenseConfig" ADD COLUMN IF NOT EXISTS "clinicCode" TEXT;

-- 2) UserDevice (Expo Push + iOS VoIP PushKit + Android FCM tokens)
CREATE TABLE IF NOT EXISTS "UserDevice" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "expoPushToken" TEXT,
    "apnsVoipToken" TEXT,
    "fcmToken" TEXT,
    "platform" TEXT NOT NULL,
    "deviceName" TEXT,
    "appVersion" TEXT,
    "locale" TEXT DEFAULT 'tr',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserDevice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserDevice_expoPushToken_key" ON "UserDevice"("expoPushToken");
CREATE INDEX IF NOT EXISTS "UserDevice_userId_isActive_idx" ON "UserDevice"("userId", "isActive");
CREATE INDEX IF NOT EXISTS "UserDevice_apnsVoipToken_idx" ON "UserDevice"("apnsVoipToken");

DO $$ BEGIN
  ALTER TABLE "UserDevice"
    ADD CONSTRAINT "UserDevice_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3) Notification (In-app Notification Center & Push log)
CREATE TABLE IF NOT EXISTS "Notification" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "data" JSONB,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "Notification_userId_readAt_createdAt_idx" ON "Notification"("userId", "readAt", "createdAt");
CREATE INDEX IF NOT EXISTS "Notification_createdAt_idx" ON "Notification"("createdAt");

DO $$ BEGIN
  ALTER TABLE "Notification"
    ADD CONSTRAINT "Notification_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 4) UserSipAccount (Per-user encrypted VoIP/SIP softphone credentials)
CREATE TABLE IF NOT EXISTS "UserSipAccount" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "userId" UUID NOT NULL,
    "sipExtension" TEXT NOT NULL,
    "sipUsername" TEXT,
    "sipPasswordEnc" TEXT,
    "sipDomain" TEXT,
    "wssUrl" TEXT,
    "displayName" TEXT,
    "iceServers" JSONB,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserSipAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserSipAccount_userId_key" ON "UserSipAccount"("userId");
CREATE INDEX IF NOT EXISTS "UserSipAccount_sipExtension_idx" ON "UserSipAccount"("sipExtension");
CREATE INDEX IF NOT EXISTS "UserSipAccount_isActive_idx" ON "UserSipAccount"("isActive");

DO $$ BEGIN
  ALTER TABLE "UserSipAccount"
    ADD CONSTRAINT "UserSipAccount_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
