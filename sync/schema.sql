-- The account survives revocation of the last device. Only recovery can reset it.
CREATE TABLE IF NOT EXISTS accounts (
  uid TEXT PRIMARY KEY, bootstrap TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS devices (
  uid TEXT NOT NULL REFERENCES accounts(uid), id TEXT NOT NULL,
  digest TEXT NOT NULL, name TEXT NOT NULL, createdAt INTEGER NOT NULL,
  PRIMARY KEY(uid,id)
);
CREATE TABLE IF NOT EXISTS invites (
  uid TEXT NOT NULL, issuer TEXT NOT NULL, digest TEXT NOT NULL, expiresAt INTEGER NOT NULL,
  PRIMARY KEY(uid,issuer), UNIQUE(uid,digest),
  FOREIGN KEY(uid,issuer) REFERENCES devices(uid,id) ON DELETE CASCADE
);
-- No deletion. Each mutation takes the next per-account revision in one SQL statement.
CREATE TABLE IF NOT EXISTS drafts (
  uid TEXT NOT NULL REFERENCES accounts(uid), key TEXT NOT NULL,
  rev INTEGER NOT NULL, digest TEXT NOT NULL, time INTEGER NOT NULL, body TEXT NOT NULL,
  PRIMARY KEY(uid,key), UNIQUE(uid,rev)
);
-- Never cascade or expire uncertain external writes.
CREATE TABLE IF NOT EXISTS locks (
  uid TEXT NOT NULL REFERENCES accounts(uid), pid TEXT NOT NULL, key TEXT NOT NULL,
  lockId TEXT NOT NULL, deviceId TEXT NOT NULL, createdAt INTEGER NOT NULL,
  PRIMARY KEY(uid,pid), UNIQUE(uid,lockId)
);
