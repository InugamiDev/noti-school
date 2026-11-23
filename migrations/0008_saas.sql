-- intent: self-serve SaaS (owner decision 2026-11-24). Invitations carry their address so the invitee
--         sees it prefilled and locked; a verified university email can join its institution as a
--         student; universities request a space and a platform operator approves it.
-- status: contract frozen by P0; apps/api owns the queries, apps/auth owns verification and mail.
-- confidence: high

-- Stored lowercase so the invitee's screen can show it; email_hash stays the matching key.
-- Older invitations keep email NULL and fall back to typing the address.
ALTER TABLE product.invitations
  ADD COLUMN email text CHECK (email IS NULL OR (length(email) <= 254 AND email = lower(email) AND position('@' in email) > 1)),
  ADD COLUMN revoked_at timestamptz,
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();

-- People who run noti.school itself (review institution requests). Seeded only by the operator script.
CREATE TABLE product.platform_operators (
  user_id text PRIMARY KEY CHECK (length(user_id) BETWEEN 1 AND 512),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A verified address at one of these domains may join the institution as a student without an
-- invitation. A domain belongs to at most one institution; admins are never granted by domain.
CREATE TABLE product.institution_email_domains (
  institution_id uuid NOT NULL REFERENCES product.institutions,
  domain text NOT NULL CHECK (length(domain) <= 253 AND domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (institution_id, domain),
  UNIQUE (domain)
);

CREATE TABLE product.institution_requests (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 200),
  website text NOT NULL CHECK (length(website) <= 500 AND website ~ '^https://'),
  email_domain text NOT NULL CHECK (length(email_domain) <= 253 AND email_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'),
  contact_name text NOT NULL CHECK (length(contact_name) BETWEEN 1 AND 200),
  contact_email text NOT NULL CHECK (length(contact_email) <= 254 AND contact_email = lower(contact_email) AND position('@' in contact_email) > 1),
  role_title text CHECK (role_title IS NULL OR length(role_title) <= 200),
  message text CHECK (message IS NULL OR length(message) <= 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  institution_id uuid REFERENCES product.institutions,
  decided_by text,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK ((status = 'approved') = (institution_id IS NOT NULL))
);
CREATE INDEX institution_requests_status ON product.institution_requests (status, created_at);
-- One open request per contact address at a time (spam guard; decided requests do not block).
CREATE UNIQUE INDEX institution_requests_open_contact ON product.institution_requests (contact_email) WHERE status = 'pending';

GRANT SELECT ON product.platform_operators TO noti_school_api;
GRANT SELECT, INSERT, DELETE ON product.institution_email_domains TO noti_school_api;
GRANT SELECT, INSERT, UPDATE ON product.institution_requests TO noti_school_api;
