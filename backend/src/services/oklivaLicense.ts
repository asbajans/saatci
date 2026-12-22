import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { decryptConfig, encryptConfig } from '../lib/secrets';

export type LicenseFeature =
  | 'whatsappQr'
  | 'messagingApi'
  | 'metaMessaging'
  | 'metaLeadAdsCapi'
  | 'aiAdsManager'
  | 'aiAutoReply'
  | 'aiTranscript'
  | 'aiAnalysis'
  | 'pbxIntegration'
  | 'voiceAiAgent'
  | 'mobileApp';

export type UsageMetric =
  | 'AI_TOKENS'
  | 'AI_REPLY'
  | 'AI_ANALYSIS'
  | 'STT_MINUTES'
  | 'PBX_CALL_MINUTES'
  | 'WHATSAPP_QR_MESSAGE'
  | 'META_MESSAGE'
  | 'META_CAPI_EVENT'
  | 'META_ADS_SYNC';

export type LicenseEntitlements = Record<LicenseFeature, boolean>;

export type LicenseQuotas = {
  aiTokensLimit: number | null;
  aiRepliesLimit: number | null;
  transcriptMinutesLimit: number | null;
  callMinutesLimit: number | null;
  whatsappSessionsLimit: number | null;
  metaMessagesLimit: number | null;
  metaCapiEventsLimit: number | null;
};

const DEFAULT_ENTITLEMENTS: LicenseEntitlements = {
  whatsappQr: true,
  messagingApi: true,
  metaMessaging: true,
  metaLeadAdsCapi: true,
  aiAdsManager: true,
  aiAutoReply: true,
  aiTranscript: true,
  aiAnalysis: true,
  pbxIntegration: true,
  voiceAiAgent: true,
  mobileApp: true,
};

const DEFAULT_QUOTAS: LicenseQuotas = {
  aiTokensLimit: null,
  aiRepliesLimit: null,
  transcriptMinutesLimit: null,
  callMinutesLimit: null,
  whatsappSessionsLimit: 3,
  metaMessagesLimit: null,
  metaCapiEventsLimit: null,
};

const GRACE_HOURS = Math.max(1, Number(process.env.OKLIVA_GRACE_HOURS || 72));
const CACHE_TTL_MS = 60_000;

let cachedState: { at: number; state: LicenseRuntimeState } | null = null;

export type LicenseRuntimeState = {
  configured: boolean;
  enforced: boolean;
  productCode: string;
  panelUrl: string;
  apiBaseUrl: string;
  clientKeyHint: string | null;
  clinicCode: string | null;
  clientName: string | null;
  planCode: string | null;
  planName: string | null;
  status: string;
  validUntil: string | null;
  lastVerifiedAt: string | null;
  lastError: string | null;
  signatureValid: boolean;
  entitlements: LicenseEntitlements;
  quotas: LicenseQuotas;
  localMonthlyUsage: Record<UsageMetric, number>;
  remoteUsageSnapshot: Record<string, number>;
  unsyncedEventCount: number;
};

export function isLicenseEnforced() {
  const raw = String(process.env.OKLIVA_ENFORCE_LICENSE || 'false')
    .trim()
    .toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

function maskKey(key: string) {
  const trimmed = key.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}••••`;
  return `${trimmed.slice(0, 6)}••••${trimmed.slice(-4)}`;
}

function encryptKey(key: string) {
  return encryptConfig({ key }).__encrypted;
}

function decryptKey(enc?: string | null) {
  if (!enc) return '';
  try {
    return String(decryptConfig({ __encrypted: enc }).key || '').trim();
  } catch {
    return '';
  }
}

function normalizeEntitlements(raw: unknown): LicenseEntitlements {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const result: LicenseEntitlements = { ...DEFAULT_ENTITLEMENTS };
  for (const key of Object.keys(DEFAULT_ENTITLEMENTS) as LicenseFeature[]) {
    if (typeof obj[key] === 'boolean') {
      result[key] = obj[key] as boolean;
    }
  }
  return result;
}

function normalizeQuotas(raw: unknown): LicenseQuotas {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const numOrNull = (val: unknown, fallback: number | null) => {
    if (val === null || val === undefined || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) && n >= 0 ? n : fallback;
  };
  return {
    aiTokensLimit: numOrNull(obj.aiTokensLimit, DEFAULT_QUOTAS.aiTokensLimit),
    aiRepliesLimit: numOrNull(obj.aiRepliesLimit, DEFAULT_QUOTAS.aiRepliesLimit),
    transcriptMinutesLimit: numOrNull(obj.transcriptMinutesLimit, DEFAULT_QUOTAS.transcriptMinutesLimit),
    callMinutesLimit: numOrNull(obj.callMinutesLimit, DEFAULT_QUOTAS.callMinutesLimit),
    whatsappSessionsLimit: numOrNull(obj.whatsappSessionsLimit, DEFAULT_QUOTAS.whatsappSessionsLimit),
    metaMessagesLimit: numOrNull(obj.metaMessagesLimit, DEFAULT_QUOTAS.metaMessagesLimit),
    metaCapiEventsLimit: numOrNull(obj.metaCapiEventsLimit, DEFAULT_QUOTAS.metaCapiEventsLimit),
  };
}

function monthStartUtc() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
}

export async function getLocalMonthlyUsage(): Promise<Record<UsageMetric, number>> {
  const totals: Record<UsageMetric, number> = {
    AI_TOKENS: 0,
    AI_REPLY: 0,
    AI_ANALYSIS: 0,
    STT_MINUTES: 0,
    PBX_CALL_MINUTES: 0,
    WHATSAPP_QR_MESSAGE: 0,
    META_MESSAGE: 0,
    META_CAPI_EVENT: 0,
    META_ADS_SYNC: 0,
  };
  try {
    const grouped = await prisma.usageMeterEvent.groupBy({
      by: ['metric'],
      where: { createdAt: { gte: monthStartUtc() } },
      _sum: { quantity: true },
    });
    for (const row of grouped) {
      const m = row.metric as UsageMetric;
      if (m in totals) {
        totals[m] = Number(row._sum.quantity || 0);
      }
    }
  } catch (err) {
    console.warn('[okliva] aylık kullanım okunamadı:', err instanceof Error ? err.message : String(err));
  }
  return totals;
}

async function ensureLicenseRow() {
  let row = await prisma.licenseConfig.findFirst({ orderBy: { createdAt: 'asc' } });
  const envKey = String(process.env.OKLIVA_CLIENT_KEY || '').trim();
  const envPanelUrl = String(process.env.OKLIVA_PANEL_URL || 'https://okliva.com.tr/panel').trim();
  const envApiBaseUrl = String(process.env.OKLIVA_API_URL || 'https://okliva.com.tr/api/v1').trim();
  const envProduct = String(process.env.OKLIVA_PRODUCT_CODE || 'CRDENT').trim() || 'CRDENT';

  if (!row) {
    row = await prisma.licenseConfig.create({
      data: {
        productCode: envProduct,
        panelUrl: envPanelUrl,
        apiBaseUrl: envApiBaseUrl,
        clientKeyEnc: envKey ? encryptKey(envKey) : null,
        clientKeyHint: envKey ? maskKey(envKey) : null,
        status: envKey ? 'PENDING' : 'UNCONFIGURED',
        entitlements: DEFAULT_ENTITLEMENTS,
        quotas: DEFAULT_QUOTAS,
      },
    });
  } else if (!row.clientKeyEnc && envKey) {
    row = await prisma.licenseConfig.update({
      where: { id: row.id },
      data: {
        clientKeyEnc: encryptKey(envKey),
        clientKeyHint: maskKey(envKey),
        status: row.status === 'UNCONFIGURED' ? 'PENDING' : row.status,
      },
    });
  }
  return row;
}

function tryDecodeSignedOfflineKey(clientKey: string): null | {
  clientName?: string;
  planCode?: string;
  planName?: string;
  validUntil?: string;
  entitlements?: Partial<LicenseEntitlements>;
  quotas?: Partial<LicenseQuotas>;
  signatureValid: boolean;
} {
  // Format: CRDENT.<base64urlJson>.<hexHmacSha256>
  const parts = clientKey.split('.');
  if (parts.length !== 3 || parts[0].toUpperCase() !== 'CRDENT') return null;
  try {
    const payloadStr = Buffer.from(parts[1], 'base64url').toString('utf8');
    const payload = JSON.parse(payloadStr) as Record<string, any>;
    const secret = String(process.env.OKLIVA_SIGNING_SECRET || '').trim();
    let signatureValid = false;
    if (secret) {
      const expected = crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest('hex');
      const a = Buffer.from(parts[2]);
      const b = Buffer.from(expected);
      signatureValid = a.length === b.length && crypto.timingSafeEqual(a, b);
    }
    return {
      clientName: payload.clientName ? String(payload.clientName) : undefined,
      planCode: payload.planCode ? String(payload.planCode) : undefined,
      planName: payload.planName ? String(payload.planName) : undefined,
      validUntil: payload.validUntil ? String(payload.validUntil) : undefined,
      entitlements: payload.entitlements,
      quotas: payload.quotas,
      signatureValid,
    };
  } catch {
    return null;
  }
}

export async function getLicenseState(forceRefresh = false): Promise<LicenseRuntimeState> {
  if (!forceRefresh && cachedState && Date.now() - cachedState.at < CACHE_TTL_MS) {
    return cachedState.state;
  }

  const row = await ensureLicenseRow();
  const [localMonthlyUsage, unsyncedEventCount] = await Promise.all([
    getLocalMonthlyUsage(),
    prisma.usageMeterEvent.count({ where: { syncedToOkliva: false } }).catch(() => 0),
  ]);

  const configured = Boolean(row.clientKeyEnc);
  const state: LicenseRuntimeState = {
    configured,
    enforced: isLicenseEnforced(),
    productCode: row.productCode || 'CRDENT',
    panelUrl: row.panelUrl || 'https://okliva.com.tr/panel',
    apiBaseUrl: row.apiBaseUrl || 'https://okliva.com.tr/api/v1',
    clientKeyHint: row.clientKeyHint || null,
    clinicCode: row.clinicCode || null,
    clientName: row.clientName || null,
    planCode: row.planCode || null,
    planName: row.planName || null,
    status: row.status || (configured ? 'PENDING' : 'UNCONFIGURED'),
    validUntil: row.validUntil ? row.validUntil.toISOString() : null,
    lastVerifiedAt: row.lastVerifiedAt ? row.lastVerifiedAt.toISOString() : null,
    lastError: row.lastError || null,
    signatureValid: Boolean(row.signatureValid),
    entitlements: normalizeEntitlements(row.entitlements),
    quotas: normalizeQuotas(row.quotas),
    localMonthlyUsage,
    remoteUsageSnapshot:
      row.usageSnapshot && typeof row.usageSnapshot === 'object'
        ? (row.usageSnapshot as Record<string, number>)
        : {},
    unsyncedEventCount,
  };

  cachedState = { at: Date.now(), state };
  return state;
}

export async function saveLicenseConfig(input: {
  clientKey?: string;
  panelUrl?: string;
  apiBaseUrl?: string;
  productCode?: string;
  clientName?: string;
  planName?: string;
  entitlements?: Partial<LicenseEntitlements>;
  quotas?: Partial<LicenseQuotas>;
}) {
  const row = await ensureLicenseRow();
  const updateData: Record<string, unknown> = {};

  if (input.panelUrl !== undefined && input.panelUrl.trim()) {
    updateData.panelUrl = input.panelUrl.trim().replace(/\/+$/, '');
  }
  if (input.apiBaseUrl !== undefined && input.apiBaseUrl.trim()) {
    updateData.apiBaseUrl = input.apiBaseUrl.trim().replace(/\/+$/, '');
  }
  if (input.productCode !== undefined && input.productCode.trim()) {
    updateData.productCode = input.productCode.trim().toUpperCase();
  }
  if (input.clientName !== undefined) {
    updateData.clientName = input.clientName.trim() || null;
  }
  if (input.planName !== undefined) {
    updateData.planName = input.planName.trim() || null;
  }
  if (input.entitlements) {
    updateData.entitlements = {
      ...normalizeEntitlements(row.entitlements),
      ...input.entitlements,
    };
  }
  if (input.quotas) {
    updateData.quotas = {
      ...normalizeQuotas(row.quotas),
      ...input.quotas,
    };
  }
  if (input.clientKey !== undefined && input.clientKey.trim() && !input.clientKey.includes('••••')) {
    const cleanKey = input.clientKey.trim();
    updateData.clientKeyEnc = encryptKey(cleanKey);
    updateData.clientKeyHint = maskKey(cleanKey);
    updateData.status = 'PENDING';
    updateData.lastError = null;
  }

  await prisma.licenseConfig.update({
    where: { id: row.id },
    data: updateData,
  });

  cachedState = null;
  return verifyLicenseWithOkliva();
}

export async function getOklivaClientCredentials(): Promise<{
  clientKey: string;
  apiBaseUrl: string;
  instanceUrl: string;
}> {
  const row = await ensureLicenseRow();
  return {
    clientKey: decryptKey(row.clientKeyEnc),
    apiBaseUrl: (row.apiBaseUrl || process.env.OKLIVA_API_URL || 'https://okliva.com.tr/api/v1')
      .trim()
      .replace(/\/+$/, ''),
    instanceUrl: (process.env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, ''),
  };
}

export async function verifyLicenseWithOkliva(): Promise<LicenseRuntimeState> {
  const row = await ensureLicenseRow();
  const clientKey = decryptKey(row.clientKeyEnc);
  if (!clientKey) {
    await prisma.licenseConfig.update({
      where: { id: row.id },
      data: {
        status: 'UNCONFIGURED',
        lastError: 'Okliva client key henüz girilmedi',
      },
    });
    cachedState = null;
    return getLicenseState(true);
  }

  // First try remote Okliva API verification
  const apiBase = (row.apiBaseUrl || 'https://okliva.com.tr/api/v1').replace(/\/+$/, '');
  const verifyUrl = process.env.OKLIVA_VERIFY_URL?.trim() || `${apiBase}/licenses/verify`;
  const instanceUrl = (process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);

  try {
    const response = await fetch(verifyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${clientKey}`,
        'X-CRDent-Product': row.productCode || 'CRDENT',
        'X-CRDent-Instance': instanceUrl,
      },
      body: JSON.stringify({
        productCode: row.productCode || 'CRDENT',
        clientKey,
        clientName: row.clientName || undefined,
        instanceUrl,
        panelUrl: row.panelUrl,
        version: '1.0.0',
      }),
      signal: controller.signal,
    });

    const text = await response.text();
    let payload: Record<string, any> = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { message: text.slice(0, 200) };
    }

    if (response.ok && (payload.valid === true || payload.status === 'ACTIVE' || payload.data?.valid === true)) {
      const data = payload.data && typeof payload.data === 'object' ? payload.data : payload;
      const validUntil = data.validUntil ? new Date(String(data.validUntil)) : null;
      await prisma.licenseConfig.update({
        where: { id: row.id },
        data: {
          status: String(data.status || 'ACTIVE').toUpperCase(),
          clinicCode: data.clinicCode ? String(data.clinicCode).trim().toUpperCase() : row.clinicCode,
          clientName: data.clientName ? String(data.clientName) : row.clientName,
          planCode: data.planCode ? String(data.planCode) : row.planCode,
          planName: data.planName ? String(data.planName) : row.planName,
          entitlements: data.entitlements ? normalizeEntitlements(data.entitlements) : (row.entitlements as any),
          quotas: data.quotas ? normalizeQuotas(data.quotas) : (row.quotas as any),
          usageSnapshot: data.usage && typeof data.usage === 'object' ? data.usage : (row.usageSnapshot as any),
          validUntil: validUntil && !Number.isNaN(validUntil.getTime()) ? validUntil : row.validUntil,
          lastVerifiedAt: new Date(),
          lastError: null,
          signatureValid: true,
        },
      });
      cachedState = null;
      return getLicenseState(true);
    }

    // Explicit rejection (401/403/suspended/expired)
    if ([401, 402, 403].includes(response.status)) {
      await prisma.licenseConfig.update({
        where: { id: row.id },
        data: {
          status: response.status === 402 ? 'EXPIRED' : 'SUSPENDED',
          lastError: String(payload.message || payload.error || `Okliva doğrulama reddedildi (${response.status})`),
          signatureValid: false,
        },
      });
      cachedState = null;
      return getLicenseState(true);
    }

    // Non-200 but server/endpoint not live yet (404/5xx) → check signed offline key or grace mode
    const offline = tryDecodeSignedOfflineKey(clientKey);
    if (offline) {
      const validUntil = offline.validUntil ? new Date(offline.validUntil) : null;
      const expired = validUntil ? validUntil.getTime() < Date.now() : false;
      await prisma.licenseConfig.update({
        where: { id: row.id },
        data: {
          status: expired ? 'EXPIRED' : 'ACTIVE',
          clientName: offline.clientName || row.clientName,
          planCode: offline.planCode || row.planCode,
          planName: offline.planName || row.planName,
          entitlements: offline.entitlements ? normalizeEntitlements(offline.entitlements) : (row.entitlements as any),
          quotas: offline.quotas ? normalizeQuotas(offline.quotas) : (row.quotas as any),
          validUntil: validUntil && !Number.isNaN(validUntil.getTime()) ? validUntil : row.validUntil,
          lastVerifiedAt: new Date(),
          lastError: `Okliva uzak doğrulama yanıtı (${response.status}); imzalı yerel anahtar kullanılıyor`,
          signatureValid: offline.signatureValid,
        },
      });
    } else {
      const inGrace =
        row.lastVerifiedAt && Date.now() - row.lastVerifiedAt.getTime() <= GRACE_HOURS * 3600 * 1000;
      await prisma.licenseConfig.update({
        where: { id: row.id },
        data: {
          status: inGrace ? 'GRACE' : row.status === 'ACTIVE' ? 'GRACE' : 'PENDING',
          lastError: `Okliva API yanıtı (${response.status}): ${String(payload.message || 'Endpoint hazır değil')}`,
        },
      });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    const offline = tryDecodeSignedOfflineKey(clientKey);
    if (offline) {
      await prisma.licenseConfig.update({
        where: { id: row.id },
        data: {
          status: 'ACTIVE',
          clientName: offline.clientName || row.clientName,
          planCode: offline.planCode || row.planCode,
          planName: offline.planName || row.planName,
          entitlements: offline.entitlements ? normalizeEntitlements(offline.entitlements) : (row.entitlements as any),
          quotas: offline.quotas ? normalizeQuotas(offline.quotas) : (row.quotas as any),
          lastVerifiedAt: new Date(),
          lastError: `Okliva erişilemedi (${msg}); yerel anahtar aktif`,
          signatureValid: offline.signatureValid,
        },
      });
    } else {
      const inGrace =
        row.lastVerifiedAt && Date.now() - row.lastVerifiedAt.getTime() <= GRACE_HOURS * 3600 * 1000;
      await prisma.licenseConfig.update({
        where: { id: row.id },
        data: {
          status: inGrace ? 'GRACE' : row.status === 'ACTIVE' ? 'GRACE' : 'PENDING',
          lastError: `Okliva bağlantı hatası: ${msg}`,
        },
      });
    }
  } finally {
    clearTimeout(timeout);
  }

  cachedState = null;
  return getLicenseState(true);
}

export async function recordUsage(params: {
  metric: UsageMetric;
  quantity: number;
  unit?: string;
  referenceType?: string;
  referenceId?: string;
  metadata?: Record<string, unknown>;
}) {
  if (!Number.isFinite(params.quantity) || params.quantity <= 0) return null;
  try {
    const event = await prisma.usageMeterEvent.create({
      data: {
        metric: params.metric,
        quantity: params.quantity,
        unit: params.unit || (params.metric.includes('MINUTES') ? 'minutes' : params.metric === 'AI_TOKENS' ? 'tokens' : 'count'),
        referenceType: params.referenceType || null,
        referenceId: params.referenceId || null,
        metadata: (params.metadata as any) ?? undefined,
      },
    });
    cachedState = null;
    return event;
  } catch (err) {
    console.warn('[okliva] kullanım kaydı yazılamadı:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

export async function syncUsageToOkliva(): Promise<{ synced: number; failed: number; error?: string }> {
  const row = await ensureLicenseRow();
  const clientKey = decryptKey(row.clientKeyEnc);
  if (!clientKey) {
    return { synced: 0, failed: 0, error: 'Okliva client key tanımlı değil' };
  }

  const events = await prisma.usageMeterEvent.findMany({
    where: { syncedToOkliva: false },
    orderBy: { createdAt: 'asc' },
    take: 200,
  });
  if (events.length === 0) return { synced: 0, failed: 0 };

  const apiBase = (row.apiBaseUrl || 'https://okliva.com.tr/api/v1').replace(/\/+$/, '');
  const usageUrl = process.env.OKLIVA_USAGE_URL?.trim() || `${apiBase}/licenses/usage`;
  const instanceUrl = (process.env.PUBLIC_APP_URL || '').replace(/\/+$/, '');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(usageUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${clientKey}`,
        'X-CRDent-Product': row.productCode || 'CRDENT',
        'X-CRDent-Instance': instanceUrl,
      },
      body: JSON.stringify({
        productCode: row.productCode || 'CRDENT',
        instanceUrl,
        events: events.map((e) => ({
          id: e.id,
          metric: e.metric,
          quantity: Number(e.quantity),
          unit: e.unit,
          referenceType: e.referenceType,
          referenceId: e.referenceId,
          metadata: e.metadata,
          createdAt: e.createdAt.toISOString(),
        })),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      return {
        synced: 0,
        failed: events.length,
        error: `Okliva kullanım aktarımı başarısız (${response.status}): ${body.slice(0, 180)}`,
      };
    }

    await prisma.usageMeterEvent.updateMany({
      where: { id: { in: events.map((e) => e.id) } },
      data: { syncedToOkliva: true, syncedAt: new Date() },
    });
    cachedState = null;
    return { synced: events.length, failed: 0 };
  } catch (error) {
    return {
      synced: 0,
      failed: events.length,
      error: error instanceof Error ? error.message : String(error),
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function assertFeatureAllowed(
  feature: LicenseFeature,
  metricToCheck?: UsageMetric
): Promise<{ allowed: boolean; reason?: string }> {
  const state = await getLicenseState();
  const strict = state.enforced || (state.configured && ['ACTIVE', 'EXPIRED', 'SUSPENDED'].includes(state.status));

  if (state.status === 'SUSPENDED' || state.status === 'EXPIRED') {
    if (strict) {
      return {
        allowed: false,
        reason: `CRDent / Okliva lisans durumu: ${state.status}. Lütfen ${state.panelUrl} üzerinden paketinizi yenileyin.`,
      };
    }
  }

  if (state.enforced && !state.configured) {
    return {
      allowed: false,
      reason: `Bu özellik için Okliva Client Key gereklidir (${state.panelUrl}).`,
    };
  }

  if (state.entitlements[feature] === false && strict) {
    return {
      allowed: false,
      reason: `Mevcut CRDent paketinizde "${feature}" özelliği aktif değil. ${state.panelUrl} üzerinden yükseltebilirsiniz.`,
    };
  }

  if (metricToCheck && strict) {
    const used = state.localMonthlyUsage[metricToCheck] || 0;
    const quotaMap: Partial<Record<UsageMetric, number | null>> = {
      AI_TOKENS: state.quotas.aiTokensLimit,
      AI_REPLY: state.quotas.aiRepliesLimit,
      STT_MINUTES: state.quotas.transcriptMinutesLimit,
      PBX_CALL_MINUTES: state.quotas.callMinutesLimit,
    };
    const limit = quotaMap[metricToCheck];
    if (typeof limit === 'number' && limit > 0 && used >= limit) {
      return {
        allowed: false,
        reason: `Aylık ${metricToCheck} kotası doldu (${used}/${limit}). ${state.panelUrl} üzerinden ek paket tanımlayın.`,
      };
    }
  }

  return { allowed: true };
}

let licenseTimer: NodeJS.Timeout | null = null;

export function startOklivaSyncJob() {
  if (licenseTimer) return;
  // Initial non-blocking check 15s after boot, then every 10 minutes
  setTimeout(() => {
    void verifyLicenseWithOkliva().catch(() => {});
    void syncUsageToOkliva().catch(() => {});
  }, 15_000);

  licenseTimer = setInterval(() => {
    void verifyLicenseWithOkliva().catch(() => {});
    void syncUsageToOkliva().catch(() => {});
  }, 10 * 60 * 1000);
}
