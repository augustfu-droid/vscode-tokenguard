'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_CHECKOUT_URL = process.env.TOKENGUARD_CHECKOUT_URL
  || 'https://augustfu-droid.github.io/tokenguard-mcp/';

const DEFAULT_LICENSE_API = process.env.TOKENGUARD_LICENSE_API
  || 'https://creem-license-proxy.kestrel-devtools.workers.dev';

const OFFLINE_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

function getConfigDir() {
  if (process.env.TOKENGUARD_HOME) return path.resolve(process.env.TOKENGUARD_HOME);
  return path.join(os.homedir(), '.tokenguard');
}

function getLicenseFilePath() {
  return path.join(getConfigDir(), 'license.json');
}

function getMachineFingerprint() {
  const raw = `${os.hostname()}|${os.platform()}|${os.arch()}|${os.userInfo().username}`;
  return `tg-${crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16)}`;
}

async function readStoredLicense() {
  try {
    const raw = await fs.readFile(getLicenseFilePath(), 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeStoredLicense(data) {
  await fs.mkdir(getConfigDir(), { recursive: true });
  await fs.writeFile(getLicenseFilePath(), JSON.stringify(data, null, 2), 'utf8');
}

async function fetchJson(url, fetchOpts = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const res = await fetch(url, { ...fetchOpts, signal: controller.signal });
    const body = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

function verifyOfflineSignedToken(token, publicKeyPem) {
  const str = String(token || '').trim();
  const parts = str.split('.');
  if (parts.length !== 3 || parts[0] !== 'TG1') {
    return { valid: false, error: 'Malformed TG1 offline token.' };
  }
  const pem = String(publicKeyPem || process.env.TOKENGUARD_PUBLIC_KEY || '').trim();
  if (!pem) {
    return { valid: false, error: 'TOKENGUARD_PUBLIC_KEY is not configured for offline TG1 verification.' };
  }

  try {
    const payloadBuf = Buffer.from(parts[1], 'base64url');
    const sigBuf = Buffer.from(parts[2], 'base64url');
    const verified = crypto.verify(null, Buffer.from(parts[1], 'utf8'), pem, sigBuf);
    if (!verified) return { valid: false, error: 'Invalid offline token signature.' };

    const claims = JSON.parse(payloadBuf.toString('utf8'));
    if (claims.exp) {
      const expMs = Date.parse(claims.exp);
      if (!Number.isNaN(expMs) && Date.now() > expMs) {
        return { valid: false, error: `Offline token expired at ${claims.exp}.` };
      }
    }
    return {
      valid: true,
      id: claims.id || 'tg1-offline',
      tier: claims.tier || 'pro',
      expiresAt: claims.exp || null,
    };
  } catch (err) {
    return { valid: false, error: `Offline token parse error: ${err?.message || err}` };
  }
}

function issueOfflineSignedToken(claims, privateKeyPem) {
  const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
  const sigB64 = crypto.sign(null, Buffer.from(payloadB64, 'utf8'), privateKeyPem).toString('base64url');
  return `TG1.${payloadB64}.${sigB64}`;
}

function resolveProvider(key, options = {}, stored = null) {
  if (String(key || '').startsWith('TG1.')) return 'offline';
  if (options.provider) return String(options.provider).toLowerCase();
  if (stored?.provider) return String(stored.provider).toLowerCase();
  if (options.polarOrgId || process.env.TOKENGUARD_POLAR_ORG_ID) return 'polar';
  if (options.payhipProductKey || process.env.TOKENGUARD_PAYHIP_PRODUCT_KEY) return 'payhip';
  if (options.gumroadProductId || process.env.TOKENGUARD_GUMROAD_PRODUCT_ID) return 'gumroad';
  if (options.apiBase || DEFAULT_LICENSE_API) return 'creem';
  return 'unconfigured';
}

function makeRecord(key, provider, instanceId, instanceName, extra = {}) {
  const now = new Date().toISOString();
  return {
    key,
    provider,
    instanceId,
    instanceName,
    status: 'active',
    activatedAt: now,
    lastValidatedAt: now,
    expiresAt: null,
    ...extra,
  };
}

async function activateLicense(licenseKey, options = {}) {
  const key = String(licenseKey || '').trim();
  if (!key) throw new Error('License key is required.');

  const instanceName = options.instanceName || getMachineFingerprint();
  const provider = resolveProvider(key, options, null);
  let record = null;

  if (provider === 'offline') {
    const check = verifyOfflineSignedToken(key, options.publicKeyPem);
    if (!check.valid) throw new Error(check.error);
    record = makeRecord(key, 'offline', check.id || instanceName, instanceName, { expiresAt: check.expiresAt });
  } else if (provider === 'polar') {
    const orgId = options.polarOrgId || process.env.TOKENGUARD_POLAR_ORG_ID;
    if (!orgId) throw new Error('TOKENGUARD_POLAR_ORG_ID is required for Polar.sh activation.');
    const polarBase = String(options.polarBase || 'https://api.polar.sh').replace(/\/+$/, '');
    const res = await fetchJson(`${polarBase}/v1/customer-portal/license-keys/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, organization_id: orgId, conditions: { instance: instanceName } }),
    });
    const lkStatus = res.body?.license_key?.status || res.body?.status;
    if (!res.ok || (lkStatus && lkStatus !== 'granted')) {
      throw new Error(res.body?.detail || res.body?.error || `Polar activation failed (HTTP ${res.status}).`);
    }
    record = makeRecord(key, 'polar', res.body?.id || instanceName, instanceName, {
      polarOrgId: orgId,
      polarBase,
      expiresAt: res.body?.license_key?.expires_at || null,
    });
  } else if (provider === 'payhip') {
    const productKey = options.payhipProductKey || process.env.TOKENGUARD_PAYHIP_PRODUCT_KEY;
    if (!productKey) throw new Error('TOKENGUARD_PAYHIP_PRODUCT_KEY is required for Payhip verification.');
    const payhipBase = String(options.payhipBase || 'https://payhip.com').replace(/\/+$/, '');
    const res = await fetchJson(
      `${payhipBase}/api/v2/license/verify?license_key=${encodeURIComponent(key)}`,
      { method: 'GET', headers: { 'product-secret-key': productKey } },
    );
    const enabled = res.body?.data?.enabled ?? res.body?.enabled;
    if (!res.ok || enabled === false) {
      throw new Error(res.body?.message || res.body?.error || `Payhip license check failed (HTTP ${res.status}).`);
    }
    record = makeRecord(key, 'payhip', instanceName, instanceName, { payhipBase });
  } else if (provider === 'gumroad') {
    const productId = options.gumroadProductId || process.env.TOKENGUARD_GUMROAD_PRODUCT_ID;
    if (!productId) throw new Error('TOKENGUARD_GUMROAD_PRODUCT_ID is required for Gumroad verification.');
    const gumroadBase = String(options.gumroadBase || 'https://api.gumroad.com').replace(/\/+$/, '');
    const form = new URLSearchParams({
      product_id: productId,
      license_key: key,
      increment_uses_count: 'true',
    });
    const res = await fetchJson(`${gumroadBase}/v2/licenses/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    if (!res.ok || !res.body?.success || res.body?.purchase?.refunded || res.body?.purchase?.chargebacked) {
      throw new Error(res.body?.message || `Gumroad license verification failed (HTTP ${res.status}).`);
    }
    record = makeRecord(key, 'gumroad', instanceName, instanceName, { gumroadProductId: productId, gumroadBase });
  } else if (provider === 'creem') {
    const apiBase = String(options.apiBase || DEFAULT_LICENSE_API).replace(/\/+$/, '');
    const res = await fetchJson(`${apiBase}/activate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, instance_name: instanceName }),
    });
    if (!res.ok || res.body?.valid === false) {
      throw new Error(res.body?.error || `License activation failed (HTTP ${res.status}).`);
    }
    record = makeRecord(
      key,
      'creem',
      res.body.instance_id || res.body.instance?.id || instanceName,
      instanceName,
      { status: res.body.status || 'active', expiresAt: res.body.expires_at || null },
    );
  } else {
    throw new Error('No license verification provider configured.');
  }

  await writeStoredLicense(record);
  return record;
}

async function deactivateLicense(options = {}) {
  const stored = await readStoredLicense();
  if (!stored) return { deactivated: false, message: 'No active license found on this machine.' };

  if (stored.provider === 'creem') {
    const apiBase = String(options.apiBase || DEFAULT_LICENSE_API).replace(/\/+$/, '');
    try {
      await fetchJson(`${apiBase}/deactivate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ key: stored.key, instance_id: stored.instanceId }),
      });
    } catch {
      // Always remove local state even when offline
    }
  }

  await fs.rm(getLicenseFilePath(), { force: true });
  return { deactivated: true, message: 'License deactivated on this machine.' };
}

async function remoteValidate(provider, key, stored, options) {
  if (provider === 'offline') {
    const check = verifyOfflineSignedToken(key, options.publicKeyPem);
    return check.valid
      ? { valid: true, instanceId: check.id, expiresAt: check.expiresAt }
      : { valid: false, error: check.error };
  }

  if (provider === 'polar') {
    const orgId = options.polarOrgId || stored?.polarOrgId || process.env.TOKENGUARD_POLAR_ORG_ID;
    const polarBase = String(options.polarBase || stored?.polarBase || 'https://api.polar.sh').replace(/\/+$/, '');
    const res = await fetchJson(`${polarBase}/v1/customer-portal/license-keys/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, organization_id: orgId, activation_id: stored?.instanceId }),
    });
    const status = res.body?.license_key?.status || res.body?.status;
    return res.ok && (!status || status === 'granted')
      ? { valid: true, instanceId: res.body?.id || stored?.instanceId, expiresAt: res.body?.license_key?.expires_at || null }
      : { valid: false, error: res.body?.detail || res.body?.error || 'Polar license inactive.' };
  }

  if (provider === 'payhip') {
    const productKey = options.payhipProductKey || process.env.TOKENGUARD_PAYHIP_PRODUCT_KEY;
    const payhipBase = String(options.payhipBase || stored?.payhipBase || 'https://payhip.com').replace(/\/+$/, '');
    const res = await fetchJson(
      `${payhipBase}/api/v2/license/verify?license_key=${encodeURIComponent(key)}`,
      { method: 'GET', headers: { 'product-secret-key': productKey || '' } },
    );
    const enabled = res.body?.data?.enabled ?? res.body?.enabled;
    return res.ok && enabled !== false
      ? { valid: true, instanceId: stored?.instanceId || getMachineFingerprint(), expiresAt: null }
      : { valid: false, error: res.body?.message || 'Payhip license inactive.' };
  }

  if (provider === 'gumroad') {
    const productId = options.gumroadProductId || stored?.gumroadProductId || process.env.TOKENGUARD_GUMROAD_PRODUCT_ID;
    const gumroadBase = String(options.gumroadBase || stored?.gumroadBase || 'https://api.gumroad.com').replace(/\/+$/, '');
    const form = new URLSearchParams({
      product_id: productId || '',
      license_key: key,
      increment_uses_count: 'false',
    });
    const res = await fetchJson(`${gumroadBase}/v2/licenses/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });
    return res.ok && res.body?.success && !res.body?.purchase?.refunded && !res.body?.purchase?.chargebacked
      ? { valid: true, instanceId: stored?.instanceId || getMachineFingerprint(), expiresAt: null }
      : { valid: false, error: res.body?.message || 'Gumroad license invalid or refunded.' };
  }

  if (provider === 'creem') {
    const apiBase = String(options.apiBase || DEFAULT_LICENSE_API).replace(/\/+$/, '');
    const instanceId = stored?.instanceId || getMachineFingerprint();
    const res = await fetchJson(`${apiBase}/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key, instance_id: instanceId }),
    });
    return res.ok && res.body?.valid
      ? { valid: true, instanceId: res.body.instance_id || instanceId, expiresAt: res.body.expires_at || null }
      : { valid: false, error: res.body?.error || 'License is inactive or invalid.' };
  }

  return { valid: false, error: 'No license verification provider configured.' };
}

async function getLicenseStatus(options = {}) {
  const envKey = (process.env.TOKENGUARD_LICENSE_KEY || '').trim();
  const stored = await readStoredLicense();

  if (!stored && !envKey) {
    return { active: false, tier: 'free', reason: 'No Pro license configured.' };
  }

  const key = stored?.key || envKey;
  const provider = resolveProvider(key, options, stored);

  if (provider === 'offline') {
    const check = verifyOfflineSignedToken(key, options.publicKeyPem);
    return check.valid
      ? { active: true, tier: 'pro', provider: 'offline', source: 'ed25519-offline', instanceId: check.id }
      : { active: false, tier: 'free', provider: 'offline', reason: check.error };
  }

  if (stored && !options.forceRemote && stored.lastValidatedAt) {
    const ageMs = Date.now() - new Date(stored.lastValidatedAt).getTime();
    if (ageMs >= 0 && ageMs < OFFLINE_GRACE_MS && stored.status === 'active') {
      return {
        active: true,
        tier: 'pro',
        provider,
        source: 'local-cache',
        instanceId: stored.instanceId,
        lastValidatedAt: stored.lastValidatedAt,
      };
    }
  }

  try {
    const res = await remoteValidate(provider, key, stored, options);
    if (res.valid) {
      const updated = {
        ...stored,
        key,
        provider,
        instanceId: res.instanceId,
        instanceName: stored?.instanceName || getMachineFingerprint(),
        status: 'active',
        activatedAt: stored?.activatedAt || new Date().toISOString(),
        lastValidatedAt: new Date().toISOString(),
        expiresAt: res.expiresAt || null,
      };
      if (stored) await writeStoredLicense(updated);
      return {
        active: true,
        tier: 'pro',
        provider,
        source: 'remote',
        instanceId: updated.instanceId,
        lastValidatedAt: updated.lastValidatedAt,
      };
    }
    return { active: false, tier: 'free', provider, reason: res.error || 'License inactive.' };
  } catch (err) {
    if (stored?.status === 'active' && stored?.lastValidatedAt) {
      const ageMs = Date.now() - new Date(stored.lastValidatedAt).getTime();
      if (ageMs >= 0 && ageMs < OFFLINE_GRACE_MS) {
        return { active: true, tier: 'pro', provider, source: 'offline-grace', instanceId: stored.instanceId };
      }
    }
    return { active: false, tier: 'free', provider, reason: String(err?.message || err) };
  }
}

module.exports = {
  DEFAULT_CHECKOUT_URL,
  DEFAULT_LICENSE_API,
  getLicenseFilePath,
  verifyOfflineSignedToken,
  issueOfflineSignedToken,
  activateLicense,
  deactivateLicense,
  getLicenseStatus,
};
