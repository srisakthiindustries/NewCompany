CREATE TABLE IF NOT EXISTS compliance_certificates (
  id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  standard TEXT NOT NULL CHECK (btrim(standard) <> ''),
  issuer TEXT NOT NULL CHECK (btrim(issuer) <> ''),
  certificate_number TEXT NOT NULL CHECK (btrim(certificate_number) <> ''),
  issued_on DATE NOT NULL,
  expires_on DATE NOT NULL CHECK (expires_on >= issued_on),
  scope TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  renews_id INTEGER UNIQUE REFERENCES compliance_certificates(id),
  file_id UUID UNIQUE REFERENCES public."MediaFile"(id),
  recorded_by INTEGER REFERENCES admin_users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS compliance_certificate_identifier
  ON compliance_certificates (lower(standard), lower(issuer), lower(certificate_number), issued_on);
