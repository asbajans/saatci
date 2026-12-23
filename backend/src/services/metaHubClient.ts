import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { getOklivaClientCredentials, recordUsage } from './oklivaLicense';
import { resolveCampaignId } from '../lib/tracking';
import { createOrAttachLeadSubmission } from '../lib/dedup';
import { ingestMessage } from '../lib/messaging';

export type MetaHubMode = 'LOCAL' | 'DUAL' | 'HUB';

export type AutomationSettingsResolved = {
  metaHubMode: MetaHubMode;
  metaHubTestEventCode: string | null;
  aiDebounceSeconds: number;
  aiTakeoverHours: number;
  aiWorkingHoursStart: string;
  aiWorkingHoursEnd: string;
  aiAfterHoursPrompt: string | null;
  aiAdsMaxDailyBudget: number;
  aiAdsMaxBudgetStepPct: number;
};

const DEFAULT_SETTINGS: AutomationSettingsResolved = {
  metaHubMode: 'LOCAL',
  metaHubTestEventCode: null,
  aiDebounceSeconds: 5,
  aiTakeoverHours: 4,
  aiWorkingHoursStart: '09:00',
  aiWorkingHoursEnd: '19:00',
  aiAfterHoursPrompt: null,
  aiAdsMaxDailyBudget: 5000,
  aiAdsMaxBudgetStepPct: 30,
};

let settingsCache: { at: number; data: AutomationSettingsResolved } | null = null;
const SETTINGS_CACHE_MS = 30_000;

export async function getAutomationSettings(bypassCache = false): Promise<AutomationSettingsResolved> {
  if (!bypassCache && settingsCache && Date.now() - settingsCache.at < SETTINGS_CACHE_MS) {
    return settingsCache.data;
  }
  try {
    const row = await prisma.clinicAutomationSettings.findUnique({ where: { key: 'default' } });
    if (!row) {
      settingsCache = { at: Date.now(), data: DEFAULT_SETTINGS };
      return DEFAULT_SETTINGS;
    }
    const modeRaw = String(row.metaHubMode || 'LOCAL').toUpperCase();
    const metaHubMode: MetaHubMode =
      modeRaw === 'HUB' || modeRaw === 'DUAL' ? (modeRaw as MetaHubMode) : 'LOCAL';
    const data: AutomationSettingsResolved = {
      metaHubMode,
      metaHubTestEventCode: row.metaHubTestEventCode || null,
      aiDebounceSeconds: Math.min(30, Math.max(0, Number(row.aiDebounceSeconds ?? 5))),
      aiTakeoverHours: Math.min(72, Math.max(0, Number(row.aiTakeoverHours ?? 4))),
      aiWorkingHoursStart: row.aiWorkingHoursStart || '09:00',
      aiWorkingHoursEnd: row.aiWorkingHoursEnd || '19:00',
      aiAfterHoursPrompt: row.aiAfterHoursPrompt || null,
      aiAdsMaxDailyBudget: Number(row.aiAdsMaxDailyBudget ?? 5000),
      aiAdsMaxBudgetStepPct: Math.min(100, Math.max(5, Number(row.aiAdsMaxBudgetStepPct ?? 30))),
    };
    settingsCache = { at: Date.now(), data };
    return data;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function saveAutomationSettings(
  input: Partial<{
    metaHubMode: MetaHubMode;
    metaHubTestEventCode: string | null;
    aiDebounceSeconds: number;
    aiTakeoverHours: number;
    aiWorkingHoursStart: string;
    aiWorkingHoursEnd: string;
    aiAfterHoursPrompt: string | null;
    aiAdsMaxDailyBudget: number;
    aiAdsMaxBudgetStepPct: number;
  }>
): Promise<AutomationSettingsResolved> {
  const existing = await prisma.clinicAutomationSettings.findUnique({ where: { key: 'default' } }).catch(() => null);
  await prisma.clinicAutomationSettings.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      metaHubMode: input.metaHubMode || 'LOCAL',
      metaHubTestEventCode: input.metaHubTestEventCode ?? null,
      aiDebounceSeconds: input.aiDebounceSeconds ?? 5,
      aiTakeoverHours: input.aiTakeoverHours ?? 4,
      aiWorkingHoursStart: input.aiWorkingHoursStart || '09:00',
      aiWorkingHoursEnd: input.aiWorkingHoursEnd || '19:00',
      aiAfterHoursPrompt: input.aiAfterHoursPrompt ?? null,
      aiAdsMaxDailyBudget: input.aiAdsMaxDailyBudget ?? 5000,
      aiAdsMaxBudgetStepPct: input.aiAdsMaxBudgetStepPct ?? 30,
    },
    update: {
      ...(input.metaHubMode !== undefined ? { metaHubMode: input.metaHubMode } : {}),
      ...(input.metaHubTestEventCode !== undefined ? { metaHubTestEventCode: input.metaHubTestEventCode || null } : {}),
      ...(input.aiDebounceSeconds !== undefined ? { aiDebounceSeconds: input.aiDebounceSeconds } : {}),
      ...(input.aiTakeoverHours !== undefined ? { aiTakeoverHours: input.aiTakeoverHours } : {}),
      ...(input.aiWorkingHoursStart !== undefined ? { aiWorkingHoursStart: input.aiWorkingHoursStart } : {}),
      ...(input.aiWorkingHoursEnd !== undefined ? { aiWorkingHoursEnd: input.aiWorkingHoursEnd } : {}),
      ...(input.aiAfterHoursPrompt !== undefined ? { aiAfterHoursPrompt: input.aiAfterHoursPrompt || null } : {}),
      ...(input.aiAdsMaxDailyBudget !== undefined ? { aiAdsMaxDailyBudget: input.aiAdsMaxDailyBudget } : {}),
      ...(input.aiAdsMaxBudgetStepPct !== undefined ? { aiAdsMaxBudgetStepPct: input.aiAdsMaxBudgetStepPct } : {}),
      ...(existing ? {} : {}),
    },
  });
  settingsCache = null;
  return getAutomationSettings(true);
}

async function hubFetch<T = any>(
  path: string,
  options: { method?: 'GET' | 'POST'; body?: unknown; timeoutMs?: number } = {}
): Promise<T> {
  const creds = await getOklivaClientCredentials();
  if (!creds.clientKey) {
    const err = new Error('Okliva Hub bağlantısı için önce Ayarlar → Lisans ekranından Client Key girin.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const base = creds.apiBaseUrl.replace(/\/+$/, '');
  const url = `${base}/meta${path.startsWith('/') ? path : `/${path}`}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 20000);
  try {
    const res = await fetch(url, {
      method: options.method || 'GET',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.clientKey}`,
        'X-CRDent-Instance': creds.instanceUrl,
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });
    const payload: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(payload?.message || payload?.error || `Okliva Meta Hub hatası (${res.status})`);
      (err as Error & { statusCode?: number }).statusCode = res.status;
      throw err;
    }
    return payload as T;
  } finally {
    clearTimeout(timer);
  }
}

export async function syncMetaHubChannelsFromConnection(conn: {
  pageId?: string | null;
  pageName?: string | null;
  connectedPages?: Array<{ id: string; name?: string | null; igAccountId?: string | null; igUsername?: string | null }>;
  igAccountId?: string | null;
  igUsername?: string | null;
  connectedIgAccounts?: Array<{ id: string; username?: string | null; pageId?: string | null; pageName?: string | null }>;
  phoneNumberId?: string | null;
  displayPhoneNumber?: string | null;
}) {
  const upserted: string[] = [];

  if (conn.phoneNumberId) {
    const externalId = String(conn.phoneNumberId).trim();
    await prisma.messagingChannel.upsert({
      where: { type_externalId: { type: 'WHATSAPP', externalId } },
      create: {
        type: 'WHATSAPP',
        provider: 'OKLIVA_META_HUB',
        externalId,
        name: conn.displayPhoneNumber ? `WhatsApp Cloud (${conn.displayPhoneNumber})` : 'WhatsApp Cloud (Hub)',
        phoneNumber: conn.displayPhoneNumber || null,
        sessionStatus: 'CONNECTED',
        lastConnectedAt: new Date(),
        autoCreateLead: true,
        isActive: true,
      },
      update: {
        provider: 'OKLIVA_META_HUB',
        phoneNumber: conn.displayPhoneNumber || undefined,
        sessionStatus: 'CONNECTED',
        lastConnectedAt: new Date(),
        isActive: true,
      },
    });
    upserted.push('WHATSAPP');
  }

  const pagesList =
    Array.isArray(conn.connectedPages) && conn.connectedPages.length > 0
      ? conn.connectedPages
      : conn.pageId
        ? [{ id: conn.pageId, name: conn.pageName || conn.pageId }]
        : [];

  for (const p of pagesList) {
    const externalId = String(p.id || '').trim();
    if (!externalId) continue;
    const displayName = p.name ? String(p.name) : `Messenger (${externalId})`;
    await prisma.messagingChannel.upsert({
      where: { type_externalId: { type: 'MESSENGER', externalId } },
      create: {
        type: 'MESSENGER',
        provider: 'OKLIVA_META_HUB',
        externalId,
        name: displayName,
        sessionStatus: 'CONNECTED',
        lastConnectedAt: new Date(),
        autoCreateLead: true,
        isActive: true,
      },
      update: {
        provider: 'OKLIVA_META_HUB',
        name: displayName,
        sessionStatus: 'CONNECTED',
        lastConnectedAt: new Date(),
        isActive: true,
      },
    });
    upserted.push(`MESSENGER:${externalId}`);
  }

  const igList =
    Array.isArray(conn.connectedIgAccounts) && conn.connectedIgAccounts.length > 0
      ? conn.connectedIgAccounts
      : conn.igAccountId
        ? [{ id: conn.igAccountId, username: conn.igUsername || null, pageName: conn.pageName || null }]
        : [];

  for (const ig of igList) {
    const externalId = String(ig.id || '').trim();
    if (!externalId) continue;
    const displayName = ig.username
      ? `@${ig.username}`
      : ig.pageName
        ? `IG (${ig.pageName})`
        : `Instagram (${externalId})`;
    await prisma.messagingChannel.upsert({
      where: { type_externalId: { type: 'INSTAGRAM', externalId } },
      create: {
        type: 'INSTAGRAM',
        provider: 'OKLIVA_META_HUB',
        externalId,
        name: displayName,
        sessionStatus: 'CONNECTED',
        lastConnectedAt: new Date(),
        autoCreateLead: true,
        isActive: true,
      },
      update: {
        provider: 'OKLIVA_META_HUB',
        name: displayName,
        sessionStatus: 'CONNECTED',
        lastConnectedAt: new Date(),
        isActive: true,
      },
    });
    upserted.push(`INSTAGRAM:${externalId}`);
  }

  return upserted;
}

export async function ensureHubMessagingChannel(
  type: 'WHATSAPP' | 'MESSENGER' | 'INSTAGRAM',
  externalId: string,
  accountName?: string | null
) {
  const id = String(externalId || '').trim();
  if (!id) return null;
  const existing = await prisma.messagingChannel.findUnique({
    where: { type_externalId: { type, externalId: id } },
  });
  if (existing) {
    const needsUpdate =
      existing.provider !== 'OKLIVA_META_HUB' ||
      (accountName && existing.name.includes('(Hub)'));
    if (needsUpdate) {
      return prisma.messagingChannel.update({
        where: { id: existing.id },
        data: {
          provider: 'OKLIVA_META_HUB',
          sessionStatus: 'CONNECTED',
          isActive: true,
          ...(accountName ? { name: accountName } : {}),
        },
      });
    }
    return existing;
  }
  const label =
    accountName ||
    (type === 'WHATSAPP'
      ? 'WhatsApp Cloud (Hub)'
      : type === 'INSTAGRAM'
        ? 'Instagram DM (Hub)'
        : 'Facebook Messenger (Hub)');
  return prisma.messagingChannel.create({
    data: {
      type,
      provider: 'OKLIVA_META_HUB',
      externalId: id,
      name: label,
      sessionStatus: 'CONNECTED',
      lastConnectedAt: new Date(),
      autoCreateLead: true,
      isActive: true,
    },
  });
}

export async function metaHubGetStatus() {
  const res = await hubFetch<{ success: boolean; data: any }>('/status');
  return res.data;
}

export async function metaHubStartOAuth(opts: { returnUrl?: string; includeAdsManagement?: boolean }) {
  const creds = await getOklivaClientCredentials();
  const returnUrl = opts.returnUrl || `${creds.instanceUrl.replace(/\/+$/, '')}/integrations`;
  const res = await hubFetch<{ success: boolean; data: any }>('/oauth/start', {
    method: 'POST',
    body: {
      returnUrl,
      includeAdsManagement: Boolean(opts.includeAdsManagement),
    },
  });
  return res.data;
}

export async function metaHubSelectAssets(input: {
  pageId?: string;
  pageIds?: string[];
  igAccountId?: string | null;
  igAccountIds?: string[];
  adAccountId?: string | null;
  pixelId?: string | null;
  autoCreateDataset?: boolean;
}) {
  const res = await hubFetch<{ success: boolean; data: any }>('/oauth/select-assets', {
    method: 'POST',
    body: input,
  });
  if (res.data?.connection) {
    await syncMetaHubChannelsFromConnection(res.data.connection).catch(() => {});
  }
  return res.data;
}

export async function metaHubFetchDatasets(adAccountId?: string) {
  const qs = adAccountId ? `?adAccountId=${encodeURIComponent(adAccountId)}` : '';
  const res = await hubFetch<{ success: boolean; data: any }>(`/datasets${qs}`, { timeoutMs: 30000 });
  return res.data;
}

export async function metaHubCreateDataset(input: { adAccountId?: string | null; name?: string }) {
  const res = await hubFetch<{ success: boolean; data: any }>('/datasets/create', {
    method: 'POST',
    body: input,
    timeoutMs: 25000,
  });
  return res.data;
}

export async function metaHubDiagnose() {
  const res = await hubFetch<{ success: boolean; data: any }>('/diagnose', { timeoutMs: 25000 });
  return res.data;
}

export async function metaHubSyncMessagesToLocal(opts: { platform?: 'instagram' | 'messenger' | 'all'; limit?: number } = {}) {
  const res = await hubFetch<{
    success: boolean;
    data: {
      conversations: Array<{
        platform: 'instagram' | 'messenger';
        channelExternalId: string;
        accountName?: string;
        threadId: string;
        senderId: string;
        senderName: string | null;
        messages: Array<{ id: string; text: string; direction: 'INBOUND' | 'OUTBOUND'; timestamp: string | null }>;
      }>;
    };
  }>('/messages/sync', {
    method: 'POST',
    body: opts,
    timeoutMs: 30000,
  });

  const conversations = res.data?.conversations || [];
  let ingested = 0;
  let duplicates = 0;

  for (const conv of conversations) {
    const channelType = conv.platform === 'instagram' ? 'INSTAGRAM' : 'MESSENGER';
    await ensureHubMessagingChannel(channelType, conv.channelExternalId, conv.accountName || null).catch(() => {});
    for (const msg of conv.messages) {
      const outcome = await ingestMessage({
        channelType,
        channelExternalId: conv.channelExternalId,
        senderId: conv.senderId,
        senderName: conv.senderName,
        externalId: msg.id,
        direction: msg.direction,
        kind: 'TEXT',
        body: msg.text,
        timestamp: msg.timestamp ? new Date(msg.timestamp) : new Date(),
      }).catch(() => null);
      if (!outcome) continue;
      if (outcome.duplicate) duplicates += 1;
      else ingested += 1;
    }
  }

  return {
    conversations: conversations.length,
    ingested,
    duplicates,
  };
}

export async function metaHubCompleteWhatsAppEmbeddedSignup(input: {
  code?: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber?: string;
}) {
  const res = await hubFetch<{ success: boolean; data: any }>('/whatsapp/embedded-signup', {
    method: 'POST',
    body: input,
  });
  if (res.data?.connection) {
    await syncMetaHubChannelsFromConnection(res.data.connection).catch(() => {});
  }
  return res.data;
}

export async function metaHubDisconnect(scope: 'all' | 'whatsapp' | 'page' | 'ads' = 'all') {
  const res = await hubFetch<{ success: boolean; data: any }>('/disconnect', {
    method: 'POST',
    body: { scope },
  });
  return res.data;
}

export async function metaHubGetDeliveries(limit = 30) {
  const res = await hubFetch<{ success: boolean; data: any[] }>(`/webhooks/deliveries?limit=${limit}`);
  return res.data || [];
}

export async function metaHubSendMessage(params: {
  channel: 'WHATSAPP' | 'INSTAGRAM_DM' | 'MESSENGER';
  to: string;
  channelExternalId?: string;
  text?: string;
  template?: { name: string; language?: { code: string }; components?: unknown[] };
}) {
  const res = await hubFetch<{ success: boolean; data: { externalId: string | null; raw: unknown } }>(
    '/messages/send',
    {
      method: 'POST',
      body: params,
    }
  );
  await recordUsage({
    metric: 'META_MESSAGE',
    quantity: 1,
    unit: 'message',
    referenceType: params.channel,
    referenceId: res.data?.externalId || undefined,
  }).catch(() => {});
  return res.data;
}

export async function metaHubSendCapiEvent(params: {
  eventName: string;
  eventTime?: number;
  eventId?: string;
  leadEventSource?: string;
  testEventCode?: string;
  value?: number;
  currency?: string;
  customData?: Record<string, unknown>;
  userData: {
    email?: string | null;
    phone?: string | null;
    firstName?: string | null;
    lastName?: string | null;
    leadId?: string | null;
    externalId?: string | null;
  };
}) {
  const res = await hubFetch<{ success: boolean; data: any }>('/capi/event', {
    method: 'POST',
    body: params,
  });
  await recordUsage({
    metric: 'META_CAPI_EVENT',
    quantity: 1,
    unit: 'event',
    referenceType: params.eventName,
    referenceId: params.eventId,
  }).catch(() => {});
  return res.data;
}

export type HubNormalizedLead = {
  leadgenId: string;
  formId?: string | null;
  pageId?: string | null;
  name: string;
  phone: string;
  email?: string | null;
  campaignId?: string | null;
  campaignName?: string | null;
  adsetId?: string | null;
  adsetName?: string | null;
  adId?: string | null;
  adName?: string | null;
  platform?: string | null;
  isOrganic?: boolean;
  createdTime?: string | null;
  rawFieldData?: unknown;
};

export async function ingestHubLeadRecord(item: HubNormalizedLead): Promise<{ created: boolean; leadId: string | null }> {
  const leadgenId = String(item.leadgenId || '').trim();
  if (!leadgenId) return { created: false, leadId: null };

  const existing = await prisma.lead.findFirst({
    where: { externalId: leadgenId, source: 'Meta Lead Ads' },
    select: { id: true },
  });
  if (existing) return { created: false, leadId: existing.id };

  const phone = String(item.phone || '').trim();
  if (phone.length < 5) return { created: false, leadId: null };

  let campaignId: string | null = null;
  if (item.campaignId) {
    const campaign = await prisma.campaign.findFirst({
      where: { externalId: String(item.campaignId) },
      select: { id: true },
    });
    campaignId =
      campaign?.id ||
      (
        await prisma.campaign.create({
          data: {
            externalId: String(item.campaignId),
            name: item.campaignName || 'Meta Kampanya',
            channel: 'Meta',
            platform: 'Meta',
            utmCampaign: item.campaignName || null,
            isActive: true,
          },
        })
      ).id;
  }
  if (!campaignId) {
    campaignId = await resolveCampaignId({ utmCampaign: item.campaignName || null });
  }

  const outcome = await createOrAttachLeadSubmission({
    name: String(item.name || '').trim() || 'Meta Lead',
    phone,
    email: item.email || null,
    source: 'Meta Lead Ads',
    externalId: leadgenId,
    campaignId: campaignId || null,
    status: 'NEW',
    utmSource: item.platform || 'meta',
    utmMedium: item.isOrganic ? 'organic' : 'paid',
    utmCampaign: item.campaignName || null,
    rawPayload: item as unknown as Prisma.InputJsonValue,
  });

  return { created: outcome.created, leadId: outcome.lead.id };
}

export async function metaHubSyncLeadsToLocal(opts: { since?: string; limit?: number } = {}) {
  const res = await hubFetch<{
    success: boolean;
    data: { pageId: string; formsChecked: number; leads: HubNormalizedLead[] };
  }>('/leads/sync', {
    method: 'POST',
    body: opts,
    timeoutMs: 30000,
  });

  const leads = res.data?.leads || [];
  let created = 0;
  let skipped = 0;
  for (const item of leads) {
    const outcome = await ingestHubLeadRecord(item).catch(() => ({ created: false, leadId: null }));
    if (outcome.created) created += 1;
    else skipped += 1;
  }

  return {
    pageId: res.data?.pageId || null,
    formsChecked: res.data?.formsChecked || 0,
    fetched: leads.length,
    created,
    skipped,
  };
}

export async function metaHubFetchAdsOverview(opts: { datePreset?: string; since?: string; until?: string } = {}) {
  const query = new URLSearchParams();
  if (opts.datePreset) query.set('datePreset', opts.datePreset);
  if (opts.since) query.set('since', opts.since);
  if (opts.until) query.set('until', opts.until);
  const qs = query.toString() ? `?${query.toString()}` : '';
  const res = await hubFetch<{ success: boolean; data: any }>(`/ads/overview${qs}`, { timeoutMs: 30000 });
  await recordUsage({ metric: 'META_ADS_SYNC', quantity: 1, unit: 'sync', referenceType: 'MetaAds' }).catch(() => {});
  return res.data;
}

export async function metaHubMutateAdEntity(input: {
  entityId: string;
  entityType: 'campaign' | 'adset' | 'ad';
  status?: 'ACTIVE' | 'PAUSED';
  dailyBudgetCents?: number;
}) {
  const res = await hubFetch<{ success: boolean; data: any }>('/ads/mutate', {
    method: 'POST',
    body: input,
  });
  await recordUsage({
    metric: 'META_ADS_SYNC',
    quantity: 1,
    unit: 'mutate',
    referenceType: input.entityType,
    referenceId: input.entityId,
  }).catch(() => {});
  return res.data;
}
