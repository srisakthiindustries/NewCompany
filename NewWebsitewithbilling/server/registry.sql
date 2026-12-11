CREATE TABLE IF NOT EXISTS "Company" (
  "id" SERIAL PRIMARY KEY,
  "tenantId" INTEGER NOT NULL,
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "CompanyBranding" (
  "companyId" INTEGER PRIMARY KEY REFERENCES "Company"(id),
  "settings" JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS "Website" (
  "id" SERIAL PRIMARY KEY,
  "companyId" INTEGER NOT NULL REFERENCES "Company"(id),
  "name" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "WebsiteSettings" (
  "websiteId" INTEGER PRIMARY KEY REFERENCES "Website"(id),
  "settings" JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS "WebsiteTheme" (
  "websiteId" INTEGER PRIMARY KEY REFERENCES "Website"(id),
  "settings" JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS "EmailDomainSettings" (
  "companyId" INTEGER PRIMARY KEY REFERENCES "Company"(id),
  "settings" JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS "MediaDomainSettings" (
  "websiteId" INTEGER PRIMARY KEY REFERENCES "Website"(id),
  "publicOrigin" TEXT
);

CREATE TABLE IF NOT EXISTS "WebsiteDomain" (
  "id" SERIAL PRIMARY KEY,
  "tenantId" INTEGER NOT NULL,
  "companyId" INTEGER NOT NULL REFERENCES "Company"(id),
  "websiteId" INTEGER NOT NULL REFERENCES "Website"(id),
  "domain" TEXT NOT NULL UNIQUE,
  "domainType" TEXT NOT NULL,
  "environment" TEXT NOT NULL,
  "isPrimary" BOOLEAN NOT NULL DEFAULT false,
  "verificationStatus" TEXT NOT NULL,
  "verificationToken" TEXT NOT NULL,
  "sslStatus" TEXT NOT NULL,
  "dnsStatus" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "verifiedAt" TIMESTAMPTZ,
  "activatedAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "DomainVerification" (
  "id" SERIAL PRIMARY KEY,
  "domainId" INTEGER NOT NULL REFERENCES "WebsiteDomain"(id),
  "action" TEXT NOT NULL,
  "actor" TEXT NOT NULL,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "DomainRedirect" (
  "domainId" INTEGER PRIMARY KEY REFERENCES "WebsiteDomain"(id),
  "approvedAt" TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS "PageRevision" (
  "id" SERIAL PRIMARY KEY,
  "websiteId" INTEGER NOT NULL REFERENCES "Website"(id),
  "slug" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "blocks" JSONB NOT NULL DEFAULT '{}'::jsonb,
  "publishAt" TIMESTAMPTZ,
  "createdAt" TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS "MediaFile" (
  "id" UUID PRIMARY KEY,
  "websiteId" INTEGER NOT NULL REFERENCES "Website"(id),
  "companyId" INTEGER NOT NULL REFERENCES "Company"(id),
  "provider" TEXT NOT NULL,
  "bucket" TEXT NOT NULL,
  "objectKey" TEXT NOT NULL,
  "visibility" TEXT NOT NULL,
  "mime" TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS primary_site_domain ON "WebsiteDomain" ("websiteId", environment) WHERE "isPrimary";
CREATE INDEX IF NOT EXISTS page_publication ON "PageRevision" ("websiteId",slug,"publishAt" DESC);
ALTER TABLE "MediaFile" ADD COLUMN IF NOT EXISTS "ownerId" integer, ADD COLUMN IF NOT EXISTS filename text;
CREATE TABLE IF NOT EXISTS "PortalDocumentContent" (
  "mediaId" UUID PRIMARY KEY REFERENCES "MediaFile"(id) ON DELETE CASCADE,
  contents BYTEA NOT NULL
);
ALTER TABLE "WebsiteDomain" ADD COLUMN IF NOT EXISTS "landingPath" text NOT NULL DEFAULT '/';

CREATE OR REPLACE FUNCTION validate_site_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public."Website" w WHERE w.id=NEW."websiteId" AND w."companyId"=NEW."companyId") THEN
    RAISE EXCEPTION 'Invalid company assignment';
  END IF;
  IF TG_TABLE_NAME='WebsiteDomain' THEN
    IF NEW."tenantId" <> (SELECT "tenantId" FROM public."Company" WHERE id=NEW."companyId") OR NEW.domain <> lower(NEW.domain) THEN
      RAISE EXCEPTION 'Invalid domain assignment';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER validate_domain_assignment BEFORE INSERT OR UPDATE ON "WebsiteDomain" FOR EACH ROW EXECUTE FUNCTION validate_site_owner();
CREATE OR REPLACE TRIGGER validate_file_assignment BEFORE INSERT OR UPDATE ON "MediaFile" FOR EACH ROW EXECUTE FUNCTION validate_site_owner();
