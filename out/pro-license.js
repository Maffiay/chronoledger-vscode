'use strict';

// ChronoLedger Offline ES256 (ECDSA P-256) Pro License Verifier
// SECURITY: Embeds PUBLIC KEY ONLY. Private signing key never enters extension/ or .vsix.
// Token format: CLPRO-<base64url(JSON payload)>.<base64url(IEEE P1363 64-byte signature)>

const crypto = require('node:crypto');

const LICENSE_PREFIX = 'CLPRO-';
const EXPECTED_PRODUCT = 'chronoledger-pro';
const FREE_HISTORY_DAYS = 14;

// Embedded ECDSA P-256 SPKI Public Key ONLY (private signing key never enters this repository)
const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAExHDzjQ89Jgss6RWUg+cMCB2SoBQQ
DcPc0ehOzMk9R0H2+shyzGAk/6QreUidL2qF4vXluZexAHNf1T5ecrh0tA==
-----END PUBLIC KEY-----`;

function fromBase64Url(str) {
  if (typeof str !== 'string' || !/^[A-Za-z0-9_-]+$/.test(str)) {
    return null;
  }
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

function verifyLicenseKey(rawKey, nowDate = new Date(), customPublicKeyPem = null) {
  if (typeof rawKey !== 'string') {
    return { valid: false, reason: 'License key must be a non-empty string.' };
  }
  const trimmed = rawKey.trim();
  if (!trimmed.startsWith(LICENSE_PREFIX)) {
    return { valid: false, reason: `License key must start with ${LICENSE_PREFIX}.` };
  }

  const body = trimmed.slice(LICENSE_PREFIX.length);
  const parts = body.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return { valid: false, reason: 'Malformed license key structure.' };
  }

  const [payloadB64, sigB64] = parts;
  const payloadBuf = fromBase64Url(payloadB64);
  const sigBuf = fromBase64Url(sigB64);
  if (!payloadBuf || !sigBuf || sigBuf.length !== 64) {
    return { valid: false, reason: 'Invalid license encoding or signature length.' };
  }

  let payload;
  try {
    payload = JSON.parse(payloadBuf.toString('utf8'));
  } catch {
    return { valid: false, reason: 'Corrupted license payload JSON.' };
  }

  if (!payload || typeof payload !== 'object') {
    return { valid: false, reason: 'Empty license payload.' };
  }
  if (payload.product !== EXPECTED_PRODUCT) {
    return { valid: false, reason: 'License key is not issued for ChronoLedger Pro.' };
  }
  if (payload.v !== 1) {
    return { valid: false, reason: 'Unsupported license version.' };
  }
  if (!['solo', 'team'].includes(payload.tier)) {
    return { valid: false, reason: 'Invalid license tier.' };
  }
  if (!Number.isInteger(payload.seats) || payload.seats < 1 || payload.seats > 1000) {
    return { valid: false, reason: 'Invalid seat count.' };
  }
  if (typeof payload.id !== 'string' || payload.id.length < 4) {
    return { valid: false, reason: 'Missing license identifier.' };
  }

  if (payload.exp !== null && payload.exp !== undefined) {
    const expTime = Date.parse(String(payload.exp));
    if (Number.isNaN(expTime)) {
      return { valid: false, reason: 'Invalid expiration date in license.' };
    }
    if (nowDate.getTime() > expTime) {
      return { valid: false, reason: `License expired on ${payload.exp}.` };
    }
  }

  const pem = (customPublicKeyPem || PUBLIC_KEY_PEM).trim();
  let verified = false;
  try {
    verified = crypto.verify(
      'sha256',
      Buffer.from(payloadB64, 'utf8'),
      { key: pem, dsaEncoding: 'ieee-p1363' },
      sigBuf
    );
  } catch {
    return { valid: false, reason: 'Cryptographic signature verification failed.' };
  }

  if (!verified) {
    return { valid: false, reason: 'Invalid ES256 signature — license key rejected.' };
  }

  return {
    valid: true,
    product: payload.product,
    tier: payload.tier,
    seats: payload.seats,
    id: payload.id,
    issuedAt: payload.issuedAt || null,
    exp: payload.exp || null
  };
}

function getFeatureEntitlements(licenseState) {
  const isPro = Boolean(licenseState && licenseState.valid);
  return {
    isPro,
    tier: isPro ? licenseState.tier : 'free',
    seats: isPro ? licenseState.seats : 1,
    licenseId: isPro ? licenseState.id : null,
    maxHistoryDays: isPro ? Infinity : FREE_HISTORY_DAYS,
    canExportCsv: isPro,
    canExportInvoice: isPro,
    canSetCustomRates: isPro,
    canViewAllTime: isPro
  };
}

module.exports = {
  LICENSE_PREFIX,
  EXPECTED_PRODUCT,
  FREE_HISTORY_DAYS,
  PUBLIC_KEY_PEM,
  verifyLicenseKey,
  getFeatureEntitlements
};
