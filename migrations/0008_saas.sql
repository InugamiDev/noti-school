-- intent: self-serve SaaS (owner decision 2026-11-24). Invitations carry their address so the invitee
--         sees it prefilled and locked; a verified university email can join its institution as a
--         student; universities request a space and a platform operator approves it.
-- status: contract frozen by P0, amended the same day after ten independent critiques (domain
--         ownership, operator-issued invitations, revocation, audit, retention). Not yet applied anywhere.
-- confidence: high
SET LOCAL lock_timeout = '3s';

-- Stored lowercase so the invitee's screen can show it; email_hash stays the matching key. The
-- address is erased (set NULL) on redeem, revoke, expiry retention and account deletion.
-- Older invitations keep email NULL and fall back to typing the address.
ALTER TABLE product.invitations
  ADD COLUMN email text CHECK (email IS NULL OR (length(email) <= 254 AND email = lower(email) AND position('@' in email) > 1)),
  ADD COLUMN revoked_at timestamptz,
  ADD COLUMN created_at timestamptz,
  -- Approval of an institution request issues the first admin invitation; no member exists yet, so
  -- check/redeem authorise it through product.platform_operators instead of a phantom admin row.
  ADD COLUMN issued_by_operator boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT invitations_single_outcome CHECK (revoked_at IS NULL OR redeemed_at IS NULL);
ALTER TABLE product.invitations ALTER COLUMN created_at SET DEFAULT now();
CREATE INDEX invitations_institution_page ON product.invitations (institution_id, created_at DESC, id);
CREATE INDEX invitations_created_by ON product.invitations (created_by);

-- Membership provenance: how and when access was granted (NULL for rows that predate 0008).
ALTER TABLE product.memberships
  ADD COLUMN via text CHECK (via IS NULL OR via IN ('invitation', 'domain', 'owner', 'bootstrap')),
  ADD COLUMN created_at timestamptz;
ALTER TABLE product.memberships ALTER COLUMN created_at SET DEFAULT now();
CREATE INDEX memberships_active_admins ON product.memberships (institution_id) WHERE role = 'admin' AND revoked_at IS NULL;

-- People who run noti.school itself (review institution requests, verify domains).
-- Seeded and revoked only by the operator script.
CREATE TABLE product.platform_operators (
  user_id text PRIMARY KEY CHECK (length(user_id) BETWEEN 1 AND 512),
  granted_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- A verified address at one of these domains may join the institution as a student without an
-- invitation. Only school institutions (never personal spaces) may hold domains; a domain belongs to
-- at most one institution and matches sign-up ONLY once verified_at is set (operator verification, or
-- approval of a request whose contact address is at that domain). Admins are never granted by domain.
CREATE TABLE product.institution_email_domains (
  institution_id uuid NOT NULL REFERENCES product.institutions,
  domain text NOT NULL CHECK (length(domain) <= 253 AND domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'),
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  verified_by text,
  verified_at timestamptz,
  CHECK ((verified_at IS NULL) = (verified_by IS NULL)),
  PRIMARY KEY (institution_id, domain),
  UNIQUE (domain)
);

CREATE TABLE product.institution_requests (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 200),
  website text NOT NULL CHECK (length(website) <= 500 AND website ~ '^https://'),
  email_domain text NOT NULL CHECK (length(email_domain) <= 253 AND email_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'),
  contact_name text NOT NULL CHECK (length(contact_name) BETWEEN 1 AND 200),
  -- The contact must be at the claimed domain (or a subdomain): the emailed admin invitation then
  -- proves control of a mailbox there. A gmail contact can never claim hcmiu.edu.vn.
  contact_email text NOT NULL CHECK (length(contact_email) <= 254 AND contact_email = lower(contact_email) AND position('@' in contact_email) > 1
    AND (split_part(contact_email, '@', 2) = email_domain OR split_part(contact_email, '@', 2) LIKE '%.' || email_domain)),
  role_title text CHECK (role_title IS NULL OR length(role_title) <= 200),
  message text CHECK (message IS NULL OR length(message) <= 2000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  institution_id uuid REFERENCES product.institutions,
  decided_by text,
  decided_at timestamptz,
  decision_reason text CHECK (decision_reason IS NULL OR length(decision_reason) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'pending') = (decided_at IS NULL)),
  CHECK ((status = 'pending') = (decided_by IS NULL)),
  CHECK ((status = 'approved') = (institution_id IS NOT NULL))
);
CREATE INDEX institution_requests_status ON product.institution_requests (status, created_at);
-- One open request per contact address and per domain at a time (spam guard; decided requests do not block).
CREATE UNIQUE INDEX institution_requests_open_contact ON product.institution_requests (contact_email) WHERE status = 'pending';
CREATE UNIQUE INDEX institution_requests_open_domain ON product.institution_requests (email_domain) WHERE status = 'pending';

-- Append-only record of access changes: role changes, removals, invitations, domain claims and
-- verification, request decisions, operator grants. No personal free text; subjects are ids/domains.
CREATE TABLE product.audit_events (
  id bigserial PRIMARY KEY,
  institution_id uuid REFERENCES product.institutions,
  actor text NOT NULL,
  action text NOT NULL CHECK (action ~ '^[a-z_]{3,40}$'),
  subject text NOT NULL CHECK (length(subject) <= 512),
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_institution ON product.audit_events (institution_id, at DESC);

GRANT SELECT ON product.platform_operators TO noti_school_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON product.institution_email_domains TO noti_school_api;
GRANT SELECT, INSERT, UPDATE, DELETE ON product.institution_requests TO noti_school_api;
GRANT SELECT, INSERT ON product.audit_events TO noti_school_api;
GRANT USAGE ON SEQUENCE product.audit_events_id_seq TO noti_school_api;
