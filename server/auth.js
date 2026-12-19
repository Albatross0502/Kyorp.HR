import crypto from "node:crypto";

const TOKEN_TTL_SECONDS = 60 * 60 * 8; // 8 hours
const SCRYPT_KEYLEN = 64;

const FALLBACK_SESSION_SECRET = crypto.randomBytes(32);

function getSessionSecret() {
  const envSecret = process.env.SESSION_SECRET;
  if (typeof envSecret === "string" && envSecret.trim().length >= 16) {
    return Buffer.from(envSecret.trim(), "utf8");
  }
  return FALLBACK_SESSION_SECRET;
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, SCRYPT_KEYLEN).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password, storedHash) {
  if (typeof storedHash !== "string" || !storedHash.startsWith("scrypt:")) {
    return false;
  }
  const parts = storedHash.split(":");
  if (parts.length !== 3) return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;

  const expected = Buffer.from(hexHash, "hex");
  const derived = crypto.scryptSync(password, salt, expected.length);
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

function timingSafeStringEqual(a, b) {
  const hashA = crypto.createHash("sha256").update(String(a)).digest();
  const hashB = crypto.createHash("sha256").update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function base64UrlEncode(buf) {
  return Buffer.from(buf).toString("base64url");
}

function base64UrlDecode(str) {
  return Buffer.from(str, "base64url");
}

export function signSessionToken({ email, role = "admin" }) {
  const now = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({ sub: email, role, jti, iat: now, exp: now + TOKEN_TTL_SECONDS }),
  );
  const data = `${header}.${payload}`;
  const sig = crypto.createHmac("sha256", getSessionSecret()).update(data).digest("base64url");
  return {
    token: `${data}.${sig}`,
    expiresAt: (now + TOKEN_TTL_SECONDS) * 1000,
    jti,
  };
}

export function verifySessionToken(token, db) {
  if (typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  const data = `${header}.${payload}`;
  const expectedSig = crypto.createHmac("sha256", getSessionSecret()).update(data).digest();
  let actualSig;
  try {
    actualSig = base64UrlDecode(sig);
  } catch {
    return null;
  }
  if (actualSig.length !== expectedSig.length || !crypto.timingSafeEqual(actualSig, expectedSig)) {
    return null;
  }

  let claims;
  try {
    claims = JSON.parse(base64UrlDecode(payload).toString("utf8"));
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (!claims || typeof claims.exp !== "number" || claims.exp <= now) {
    return null;
  }
  if (typeof claims.jti !== "string" || typeof claims.sub !== "string" || claims.role !== "admin") {
    return null;
  }

  if (db) {
    const revoked = db.prepare("SELECT jti FROM revoked_tokens WHERE jti = ?").get(claims.jti);
    if (revoked) return null;
  }

  return claims;
}

export function getAuthStatus(db, env = process.env) {
  const envPasscode = typeof env.ADMIN_PASSCODE === "string" ? env.ADMIN_PASSCODE.trim() : "";
  if (envPasscode.length > 0) {
    return { adminConfigured: true, claimAllowed: false, authMode: "env" };
  }
  const row = db.prepare("SELECT id FROM admin_credentials WHERE id = 1").get();
  if (row) {
    return { adminConfigured: true, claimAllowed: false, authMode: "claimed" };
  }
  return { adminConfigured: false, claimAllowed: true, authMode: "unclaimed" };
}

export function verifyAdminLogin(db, { email, password }, env = process.env) {
  const envPasscode = typeof env.ADMIN_PASSCODE === "string" ? env.ADMIN_PASSCODE.trim() : "";
  if (envPasscode.length > 0) {
    if (!timingSafeStringEqual(password, envPasscode)) {
      return { ok: false, error: "Invalid credentials." };
    }
    return { ok: true, email: email || "admin@kyorp.com", authMode: "env" };
  }

  const row = db.prepare("SELECT email, email_norm, password_hash FROM admin_credentials WHERE id = 1").get();
  if (!row) {
    return { ok: false, error: "Admin account has not been configured yet." };
  }
  if (email && row.email_norm !== email.trim().toLowerCase()) {
    return { ok: false, error: "Invalid credentials." };
  }
  if (!verifyPassword(password, row.password_hash)) {
    return { ok: false, error: "Invalid credentials." };
  }
  return { ok: true, email: row.email, authMode: "claimed" };
}

export function extractBearerToken(req) {
  const header = req.headers?.authorization;
  if (typeof header !== "string" || !header.startsWith("Bearer ")) {
    return null;
  }
  const token = header.slice(7).trim();
  return token || null;
}

export function requireAdmin(db) {
  return (req, res, next) => {
    const token = extractBearerToken(req);
    const claims = verifySessionToken(token, db);
    if (!claims) {
      return res.status(401).json({ error: "Authentication required." });
    }
    req.admin = { email: claims.sub, role: claims.role, jti: claims.jti, exp: claims.exp };
    return next();
  };
}

export function cleanupExpiredRevocations(db) {
  const nowSec = Math.floor(Date.now() / 1000);
  db.prepare("DELETE FROM revoked_tokens WHERE expires_at <= ?").run(nowSec);
}
