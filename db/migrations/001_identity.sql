-- Immutable after application; correct through a new numbered migration.
CREATE TABLE users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255),
  email VARCHAR(255) NOT NULL UNIQUE CHECK (email=lower(btrim(email))),
  "emailVerified" TIMESTAMPTZ,
  image TEXT,
  role TEXT NOT NULL DEFAULT 'patient' CHECK (role IN ('patient','admin')),
  phone_e164 TEXT CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  timezone TEXT NOT NULL DEFAULT 'Europe/Madrid',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE accounts (
  id SERIAL PRIMARY KEY, "userId" INTEGER NOT NULL REFERENCES users(id),
  type VARCHAR(255) NOT NULL, provider VARCHAR(255) NOT NULL,
  "providerAccountId" VARCHAR(255) NOT NULL,
  refresh_token TEXT, access_token TEXT, expires_at BIGINT, id_token TEXT,
  scope TEXT, session_state TEXT, token_type TEXT,
  UNIQUE(provider,"providerAccountId")
);
CREATE INDEX accounts_user_id_idx ON accounts("userId");
CREATE TABLE sessions (
  id SERIAL PRIMARY KEY, "userId" INTEGER NOT NULL REFERENCES users(id),
  expires TIMESTAMPTZ NOT NULL, "sessionToken" VARCHAR(255) NOT NULL UNIQUE
);
CREATE INDEX sessions_user_id_idx ON sessions("userId");
CREATE INDEX sessions_expires_idx ON sessions(expires);
CREATE TABLE verification_token (
  identifier TEXT NOT NULL, token TEXT NOT NULL UNIQUE, expires TIMESTAMPTZ NOT NULL,
  PRIMARY KEY(identifier,token)
);
CREATE INDEX verification_token_expires_idx ON verification_token(expires);
CREATE TABLE auth_rate_limits (
  key TEXT PRIMARY KEY CHECK(length(key)=64),
  window_start TIMESTAMPTZ NOT NULL, count INTEGER NOT NULL CHECK(count BETWEEN 1 AND 3)
);
CREATE INDEX auth_rate_limits_window_idx ON auth_rate_limits(window_start);
CREATE TABLE audit_events (
  id BIGSERIAL PRIMARY KEY, actor_id INTEGER REFERENCES users(id), system_actor TEXT,
  action TEXT NOT NULL, entity TEXT NOT NULL, entity_id TEXT NOT NULL,
  request_id UUID, changes JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK(actor_id IS NOT NULL OR system_actor IS NOT NULL)
);
CREATE INDEX audit_events_entity_idx ON audit_events(entity,entity_id,id);
