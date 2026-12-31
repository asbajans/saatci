-- Idempotent migration: Favorite services & odontogram visual treatment types
ALTER TABLE "Service" ADD COLUMN IF NOT EXISTS "isFavorite" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Service" ADD COLUMN IF NOT EXISTS "visualType" TEXT;
CREATE INDEX IF NOT EXISTS "Service_isFavorite_idx" ON "Service"("isFavorite");
