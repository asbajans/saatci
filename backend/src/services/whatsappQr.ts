import { ChannelSessionStatus, MessagingChannel } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { decryptConfig } from '../lib/secrets';
import { assertFeatureAllowed, getLicenseState, recordUsage } from './oklivaLicense';

export type WaBridgeConfig = {
  baseUrl: string;
  apiKey: string;
  webhookSecret?: string;
  webhookUrl: string;
};

export type WaQrSessionStatus = {
  channelId: string;
  sessionId: string;
  status: ChannelSessionStatus;
  qrCode: string | null;
  qrImageUrl: string | null;
  bridgeOnline: boolean;
  phoneNumber: string | null;
  lastConnectedAt: string | null;
  lastDisconnectedAt: string | null;
  lastSyncAt: string | null;
  queuedCount: number;
};

function sanitizeSessionName(raw: string) {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return cleaned.slice(0, 48) || `saatci_wa_${Date.now()}`;
}

export async function resolveWaBridgeConfig(channel?: MessagingChannel | null): Promise<WaBridgeConfig> {
  let baseUrl = String(process.env.WA_BRIDGE_URL || 'http://wa-bridge:8080').trim().replace(/\/+$/, '');
  let apiKey = String(process.env.WA_BRIDGE_API_KEY || '').trim();
  let webhookSecret = String(process.env.WA_BRIDGE_WEBHOOK_SECRET || '').trim();

  if (channel?.integrationId) {
    const integration = await prisma.integration.findUnique({ where: { id: channel.integrationId } });
    if (integration) {
      const cfg = decryptConfig(integration.config);
      if (cfg.baseUrl) baseUrl = String(cfg.baseUrl).trim().replace(/\/+$/, '');
      if (cfg.apiKey) apiKey = String(cfg.apiKey).trim();
      if (cfg.webhookSecret) webhookSecret = String(cfg.webhookSecret).trim();
    }
  } else {
    const integration = await prisma.integration.findFirst({
      where: { type: 'WHATSAPP_QR' as any, isActive: true },
      orderBy: { createdAt: 'desc' },
    });
    if (integration) {
      const cfg = decryptConfig(integration.config);
      if (cfg.baseUrl) baseUrl = String(cfg.baseUrl).trim().replace(/\/+$/, '');
      if (cfg.apiKey) apiKey = String(cfg.apiKey).trim();
      if (cfg.webhookSecret) webhookSecret = String(cfg.webhookSecret).trim();
    }
  }

  const internalBase = String(
    process.env.WA_BRIDGE_WEBHOOK_BASE_URL ||
      process.env.INTERNAL_BACKEND_URL ||
      'http://backend:3001'
  )
    .trim()
    .replace(/\/+$/, '');

  return {
    baseUrl,
    apiKey,
    webhookSecret: webhookSecret || undefined,
    webhookUrl: `${internalBase}/api/webhooks/whatsapp-qr`,
  };
}

async function bridgeRequest<T = any>(
  cfg: WaBridgeConfig,
  method: string,
  path: string,
  body?: unknown,
  timeoutMs = 15000
): Promise<T> {
  const url = `${cfg.baseUrl}/${path.replace(/^\/+/, '')}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (cfg.apiKey) headers.apikey = cfg.apiKey;
    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await response.text();
    let data: any = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }
    if (!response.ok) {
      throw new Error(`WA Bridge (${response.status}): ${data?.message || data?.error || text.slice(0, 240)}`);
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

function findFirstString(obj: any, keys: string[]): string | null {
  if (!obj) return null;
  if (typeof obj === 'string') return obj;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = findFirstString(item, keys);
      if (found) return found;
    }
    return null;
  }
  if (typeof obj === 'object') {
    for (const key of keys) {
      if (typeof obj[key] === 'string' && obj[key].trim()) return obj[key].trim();
    }
    for (const val of Object.values(obj)) {
      const found = findFirstString(val, keys);
      if (found) return found;
    }
  }
  return null;
}

export function mapBridgeState(raw?: string | null): ChannelSessionStatus {
  const s = String(raw || '').toLowerCase();
  if (s.includes('open') || s.includes('connected') || s.includes('online')) return 'CONNECTED';
  if (s.includes('qr')) return 'QR_READY';
  if (s.includes('connect') || s.includes('sync') || s.includes('init')) return 'CONNECTING';
  if (s.includes('close') || s.includes('logout') || s.includes('disconnect')) return 'DISCONNECTED';
  if (s.includes('error') || s.includes('fail')) return 'ERROR';
  return 'IDLE';
}

export function buildQrImageUrl(qrCode?: string | null, qrBase64?: string | null): string | null {
  if (qrBase64) {
    return qrBase64.startsWith('data:image') ? qrBase64 : `data:image/png;base64,${qrBase64}`;
  }
  if (qrCode) {
    if (qrCode.startsWith('data:image')) return qrCode;
    return `https://quickchart.io/qr?size=280&text=${encodeURIComponent(qrCode)}`;
  }
  return null;
}

export async function checkBridgeHealth(channel?: MessagingChannel | null): Promise<{ online: boolean; baseUrl: string; error?: string }> {
  const cfg = await resolveWaBridgeConfig(channel);
  try {
    await bridgeRequest(cfg, 'GET', 'instance/fetchInstances', undefined, 5000);
    return { online: true, baseUrl: cfg.baseUrl };
  } catch (err) {
    return {
      online: false,
      baseUrl: cfg.baseUrl,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function configureInstanceWebhook(cfg: WaBridgeConfig, sessionId: string) {
  await bridgeRequest(cfg, 'POST', `webhook/set/${encodeURIComponent(sessionId)}`, {
    webhook: {
      enabled: true,
      url: cfg.webhookUrl,
      byEvents: false,
      base64: false,
      headers: cfg.webhookSecret ? { 'x-wa-bridge-secret': cfg.webhookSecret } : undefined,
      events: ['MESSAGES_UPSERT', 'MESSAGES_UPDATE', 'CONNECTION_UPDATE', 'QRCODE_UPDATED'],
    },
  });
}

export async function startOrReconnectWaQrSession(params: {
  channelId: string;
  forceReset?: boolean;
}): Promise<WaQrSessionStatus> {
  const gate = await assertFeatureAllowed('whatsappQr');
  if (!gate.allowed) {
    const err = new Error(gate.reason || 'WhatsApp QR modülü lisans kapsamında değil');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const channel = await prisma.messagingChannel.findUnique({ where: { id: params.channelId } });
  if (!channel) {
    const err = new Error('Kanal bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const license = await getLicenseState();
  if (license.quotas.whatsappSessionsLimit && license.quotas.whatsappSessionsLimit > 0) {
    const activeQrCount = await prisma.messagingChannel.count({
      where: {
        provider: 'WA_QR_BRIDGE',
        isActive: true,
        sessionStatus: 'CONNECTED',
        id: { not: channel.id },
      },
    });
    if (activeQrCount >= license.quotas.whatsappSessionsLimit) {
      const err = new Error(
        `WhatsApp QR aktif oturum kotası doldu (${activeQrCount}/${license.quotas.whatsappSessionsLimit}).`
      );
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }
  }

  const sessionId = sanitizeSessionName(channel.sessionId || channel.externalId || `wa_${channel.id.slice(0, 8)}`);
  const cfg = await resolveWaBridgeConfig(channel);

  // Check if already connected when not forcing reset (preserves session without losing state)
  if (!params.forceReset) {
    try {
      const stateResp = await bridgeRequest(cfg, 'GET', `instance/connectionState/${encodeURIComponent(sessionId)}`, undefined, 6000);
      const rawState = findFirstString(stateResp, ['state', 'status', 'connectionStatus']);
      const mapped = mapBridgeState(rawState);
      if (mapped === 'CONNECTED') {
        await configureInstanceWebhook(cfg, sessionId).catch(() => {});
        const updated = await prisma.messagingChannel.update({
          where: { id: channel.id },
          data: {
            provider: 'WA_QR_BRIDGE',
            sessionId,
            sessionStatus: 'CONNECTED',
            qrCode: null,
            lastConnectedAt: new Date(),
          },
        });
        const queuedCount = await prisma.message.count({
          where: { conversation: { channelId: channel.id }, status: 'QUEUED', direction: 'OUTBOUND' },
        });
        return {
          channelId: updated.id,
          sessionId,
          status: 'CONNECTED',
          qrCode: null,
          qrImageUrl: null,
          bridgeOnline: true,
          phoneNumber: updated.phoneNumber,
          lastConnectedAt: updated.lastConnectedAt?.toISOString() || null,
          lastDisconnectedAt: updated.lastDisconnectedAt?.toISOString() || null,
          lastSyncAt: updated.lastSyncAt?.toISOString() || null,
          queuedCount,
        };
      }
    } catch {
      // Instance does not exist yet or is offline; proceed to create/connect
    }
  } else {
    try {
      await bridgeRequest(cfg, 'DELETE', `instance/delete/${encodeURIComponent(sessionId)}`, undefined, 8000);
      await new Promise((r) => setTimeout(r, 600));
    } catch {
      // ignore if not found
    }
  }

  // Create instance if needed (ignore "already exists" error so session files remain intact)
  try {
    await bridgeRequest(cfg, 'POST', 'instance/create', {
      instanceName: sessionId,
      integration: 'WHATSAPP-BAILEYS',
      qrcode: true,
      syncFullHistory: false,
      groupsIgnore: true,
    });
    await new Promise((r) => setTimeout(r, 1500));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/already|exist|in use/i.test(msg)) {
      throw err;
    }
  }

  await configureInstanceWebhook(cfg, sessionId).catch((err) => {
    console.warn('[wa-qr] webhook ayarlanamadı:', err instanceof Error ? err.message : String(err));
  });

  // Poll up to 10s for QR or immediate reconnect
  let qrCode: string | null = null;
  let qrBase64: string | null = null;
  let status: ChannelSessionStatus = 'CONNECTING';

  for (let i = 0; i < 8; i += 1) {
    try {
      const connectResp = await bridgeRequest(cfg, 'GET', `instance/connect/${encodeURIComponent(sessionId)}`, undefined, 8000);
      qrCode = findFirstString(connectResp, ['code', 'qrcode', 'qr', 'qrCode']);
      qrBase64 = findFirstString(connectResp, ['base64', 'qrBase64', 'qrcodeBase64']);
      const rawState = findFirstString(connectResp, ['state', 'status', 'connectionStatus']);
      const mapped = mapBridgeState(rawState);
      if (mapped === 'CONNECTED') {
        status = 'CONNECTED';
        break;
      }
      if (qrBase64 || qrCode) {
        status = 'QR_READY';
        break;
      }
    } catch {
      // wait and retry
    }
    await new Promise((r) => setTimeout(r, 1200));
  }

  const storedQr = qrBase64 ? buildQrImageUrl(qrCode, qrBase64) : qrCode;
  const updated = await prisma.messagingChannel.update({
    where: { id: channel.id },
    data: {
      provider: 'WA_QR_BRIDGE',
      sessionId,
      sessionStatus: status,
      qrCode: status === 'CONNECTED' ? null : storedQr,
      qrUpdatedAt: status === 'QR_READY' ? new Date() : channel.qrUpdatedAt,
      ...(status === 'CONNECTED' ? { lastConnectedAt: new Date() } : {}),
    },
  });

  const queuedCount = await prisma.message.count({
    where: { conversation: { channelId: channel.id }, status: 'QUEUED', direction: 'OUTBOUND' },
  });

  return {
    channelId: updated.id,
    sessionId,
    status,
    qrCode: status === 'CONNECTED' ? null : qrCode,
    qrImageUrl: status === 'CONNECTED' ? null : buildQrImageUrl(qrCode, qrBase64),
    bridgeOnline: true,
    phoneNumber: updated.phoneNumber,
    lastConnectedAt: updated.lastConnectedAt?.toISOString() || null,
    lastDisconnectedAt: updated.lastDisconnectedAt?.toISOString() || null,
    lastSyncAt: updated.lastSyncAt?.toISOString() || null,
    queuedCount,
  };
}

export async function getWaQrSessionStatus(channelId: string): Promise<WaQrSessionStatus> {
  const channel = await prisma.messagingChannel.findUnique({ where: { id: channelId } });
  if (!channel) {
    const err = new Error('Kanal bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const sessionId = sanitizeSessionName(channel.sessionId || channel.externalId || `wa_${channel.id.slice(0, 8)}`);
  const cfg = await resolveWaBridgeConfig(channel);
  const queuedCount = await prisma.message.count({
    where: { conversation: { channelId: channel.id }, status: 'QUEUED', direction: 'OUTBOUND' },
  });

  try {
    const stateResp = await bridgeRequest(cfg, 'GET', `instance/connectionState/${encodeURIComponent(sessionId)}`, undefined, 6000);
    const rawState = findFirstString(stateResp, ['state', 'status', 'connectionStatus']);
    let status = mapBridgeState(rawState);
    let qrCode = channel.qrCode;
    let qrImageUrl = buildQrImageUrl(channel.qrCode);

    if (status === 'CONNECTED') {
      qrCode = null;
      qrImageUrl = null;
      if (channel.sessionStatus !== 'CONNECTED') {
        await prisma.messagingChannel.update({
          where: { id: channel.id },
          data: { sessionStatus: 'CONNECTED', qrCode: null, lastConnectedAt: new Date() },
        });
      }
    } else if (status === 'CONNECTING' || status === 'DISCONNECTED' || status === 'IDLE') {
      if (channel.qrCode && channel.qrUpdatedAt && Date.now() - channel.qrUpdatedAt.getTime() < 90_000) {
        status = 'QR_READY';
      }
      if (channel.sessionStatus !== status) {
        await prisma.messagingChannel.update({
          where: { id: channel.id },
          data: {
            sessionStatus: status,
            ...(status === 'DISCONNECTED' ? { lastDisconnectedAt: new Date() } : {}),
          },
        });
      }
    }

    return {
      channelId: channel.id,
      sessionId,
      status,
      qrCode,
      qrImageUrl,
      bridgeOnline: true,
      phoneNumber: channel.phoneNumber,
      lastConnectedAt: channel.lastConnectedAt?.toISOString() || null,
      lastDisconnectedAt: channel.lastDisconnectedAt?.toISOString() || null,
      lastSyncAt: channel.lastSyncAt?.toISOString() || null,
      queuedCount,
    };
  } catch {
    return {
      channelId: channel.id,
      sessionId,
      status: channel.sessionStatus,
      qrCode: channel.qrCode,
      qrImageUrl: buildQrImageUrl(channel.qrCode),
      bridgeOnline: false,
      phoneNumber: channel.phoneNumber,
      lastConnectedAt: channel.lastConnectedAt?.toISOString() || null,
      lastDisconnectedAt: channel.lastDisconnectedAt?.toISOString() || null,
      lastSyncAt: channel.lastSyncAt?.toISOString() || null,
      queuedCount,
    };
  }
}

export async function disconnectWaQrSession(channelId: string) {
  const channel = await prisma.messagingChannel.findUnique({ where: { id: channelId } });
  if (!channel) {
    const err = new Error('Kanal bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }
  const sessionId = sanitizeSessionName(channel.sessionId || channel.externalId);
  const cfg = await resolveWaBridgeConfig(channel);

  try {
    await bridgeRequest(cfg, 'DELETE', `instance/logout/${encodeURIComponent(sessionId)}`, undefined, 8000);
  } catch {
    try {
      await bridgeRequest(cfg, 'POST', `instance/logout/${encodeURIComponent(sessionId)}`, undefined, 8000);
    } catch {
      // already logged out
    }
  }

  await prisma.messagingChannel.update({
    where: { id: channel.id },
    data: {
      sessionStatus: 'DISCONNECTED',
      qrCode: null,
      lastDisconnectedAt: new Date(),
    },
  });
}

export async function sendWaQrText(params: {
  channel: MessagingChannel;
  recipient: string;
  text: string;
}): Promise<{ externalId: string | null; response: unknown }> {
  const sessionId = sanitizeSessionName(params.channel.sessionId || params.channel.externalId);
  const cfg = await resolveWaBridgeConfig(params.channel);
  const number = params.recipient.replace(/@.*/, '').replace(/\D/g, '');
  if (!number) {
    throw new Error('Geçersiz WhatsApp alıcı numarası');
  }

  const response = await bridgeRequest<any>(cfg, 'POST', `message/sendText/${encodeURIComponent(sessionId)}`, {
    number,
    text: params.text,
    delay: 600,
  });

  const externalId = response?.key?.id || response?.id || response?.messageId || null;

  await recordUsage({
    metric: 'WHATSAPP_QR_MESSAGE',
    quantity: 1,
    unit: 'message',
    referenceType: 'MessagingChannel',
    referenceId: params.channel.id,
  });

  return {
    externalId: externalId ? String(externalId) : null,
    response,
  };
}

export type ParsedWaQrWebhook = {
  instanceName: string;
  connectionState?: ChannelSessionStatus;
  qrCode?: string | null;
  messages: Array<{
    externalId: string;
    senderId: string;
    senderName?: string | null;
    direction: 'INBOUND' | 'OUTBOUND';
    kind: string;
    body: string;
    mediaUrl?: string | null;
    timestamp: Date;
    rawPayload: unknown;
  }>;
  statuses: Array<{
    externalId: string;
    status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
  }>;
};

function extractEvolutionMessageContent(item: any) {
  const msg = item?.message || {};
  let body = '';
  let kind = 'TEXT';
  let mediaUrl: string | null = item?.mediaUrl ? String(item.mediaUrl) : null;

  if (typeof msg.conversation === 'string') {
    body = msg.conversation;
  } else if (msg.extendedTextMessage?.text) {
    body = String(msg.extendedTextMessage.text);
  } else if (msg.imageMessage) {
    kind = 'IMAGE';
    body = String(msg.imageMessage.caption || '[Görsel]');
    mediaUrl = mediaUrl || (msg.imageMessage.url ? String(msg.imageMessage.url) : null);
  } else if (msg.videoMessage) {
    kind = 'VIDEO';
    body = String(msg.videoMessage.caption || '[Video]');
    mediaUrl = mediaUrl || (msg.videoMessage.url ? String(msg.videoMessage.url) : null);
  } else if (msg.audioMessage) {
    kind = 'AUDIO';
    body = '[Sesli mesaj]';
    mediaUrl = mediaUrl || (msg.audioMessage.url ? String(msg.audioMessage.url) : null);
  } else if (msg.documentMessage) {
    kind = 'DOCUMENT';
    body = String(msg.documentMessage.caption || msg.documentMessage.fileName || '[Dosya]');
    mediaUrl = mediaUrl || (msg.documentMessage.url ? String(msg.documentMessage.url) : null);
  } else if (msg.stickerMessage) {
    kind = 'STICKER';
    body = '[Çıkartma]';
  } else if (msg.locationMessage) {
    kind = 'LOCATION';
    body = `[Konum] ${msg.locationMessage.degreesLatitude || ''},${msg.locationMessage.degreesLongitude || ''}`;
  } else if (msg.buttonsResponseMessage) {
    kind = 'BUTTON';
    body = String(msg.buttonsResponseMessage.selectedDisplayText || msg.buttonsResponseMessage.selectedButtonId || '[Buton]');
  } else if (msg.listResponseMessage) {
    kind = 'INTERACTIVE';
    body = String(msg.listResponseMessage.title || '[Liste seçimi]');
  } else if (typeof item?.text === 'string' || typeof item?.body === 'string') {
    body = String(item.text || item.body);
  }

  return { body: body.trim(), kind, mediaUrl };
}

export function parseWaQrWebhook(body: any): ParsedWaQrWebhook {
  const instanceName = String(body?.instance || body?.data?.instance || body?.instanceName || '').trim();
  const eventName = String(body?.event || body?.eventType || '').toLowerCase();
  const result: ParsedWaQrWebhook = {
    instanceName,
    messages: [],
    statuses: [],
  };

  if (eventName.includes('qrcode')) {
    const qrBase64 = findFirstString(body?.data || body, ['base64', 'qrBase64']);
    const qrCode = findFirstString(body?.data || body, ['code', 'qrcode', 'qr']);
    result.qrCode = buildQrImageUrl(qrCode, qrBase64);
    if (result.qrCode) result.connectionState = 'QR_READY';
    return result;
  }

  if (eventName.includes('connection')) {
    const rawState = findFirstString(body?.data || body, ['state', 'status', 'connectionStatus']);
    result.connectionState = mapBridgeState(rawState);
    return result;
  }

  if (eventName.includes('messages.update') || eventName.includes('messages_update')) {
    const items = Array.isArray(body?.data) ? body.data : [body?.data || body];
    for (const item of items) {
      const externalId = String(item?.keyId || item?.key?.id || item?.id || '').trim();
      const rawStatus = String(item?.status || item?.update?.status || '').toLowerCase();
      if (!externalId) continue;
      let status: 'SENT' | 'DELIVERED' | 'READ' | 'FAILED' = 'SENT';
      if (rawStatus.includes('read') || rawStatus.includes('seen') || rawStatus === '4') status = 'READ';
      else if (rawStatus.includes('deliv') || rawStatus === '3') status = 'DELIVERED';
      else if (rawStatus.includes('fail') || rawStatus.includes('error')) status = 'FAILED';
      result.statuses.push({ externalId, status });
    }
    return result;
  }

  if (
    eventName.includes('messages.upsert') ||
    eventName.includes('messages_upsert') ||
    eventName === 'message' ||
    body?.data?.message ||
    Array.isArray(body?.messages)
  ) {
    const rawItems = Array.isArray(body?.data)
      ? body.data
      : Array.isArray(body?.data?.messages)
        ? body.data.messages
        : Array.isArray(body?.messages)
          ? body.messages
          : [body?.data || body];

    for (const item of rawItems) {
      const remoteJid = String(item?.key?.remoteJid || item?.remoteJid || item?.from || '').trim();
      if (!remoteJid || remoteJid.endsWith('@g.us') || remoteJid === 'status@broadcast') continue;

      const senderId = remoteJid.split('@')[0].replace(/\D/g, '');
      if (!senderId) continue;

      const externalId = String(item?.key?.id || item?.id || item?.messageId || '').trim();
      const fromMe = Boolean(item?.key?.fromMe ?? item?.fromMe);
      const content = extractEvolutionMessageContent(item);
      if (!content.body && !content.mediaUrl) continue;

      const ts = Number(item?.messageTimestamp || item?.timestamp);
      const timestamp = Number.isFinite(ts) && ts > 0 ? new Date(ts < 1_000_000_000_000 ? ts * 1000 : ts) : new Date();

      result.messages.push({
        externalId,
        senderId,
        senderName: fromMe ? null : item?.pushName ? String(item.pushName) : null,
        direction: fromMe ? 'OUTBOUND' : 'INBOUND',
        kind: content.kind,
        body: content.body || `[${content.kind}]`,
        mediaUrl: content.mediaUrl,
        timestamp,
        rawPayload: item,
      });
    }
  }

  return result;
}

export async function fetchRecentBridgeMessages(channel: MessagingChannel, limit = 100) {
  const sessionId = sanitizeSessionName(channel.sessionId || channel.externalId);
  const cfg = await resolveWaBridgeConfig(channel);
  const data = await bridgeRequest<any>(
    cfg,
    'POST',
    `chat/findMessages/${encodeURIComponent(sessionId)}`,
    {
      where: {},
      page: 1,
      offset: limit,
    },
    15000
  );

  const records = Array.isArray(data?.messages?.records)
    ? data.messages.records
    : Array.isArray(data?.records)
      ? data.records
      : Array.isArray(data)
        ? data
        : [];

  return parseWaQrWebhook({
    event: 'messages.upsert',
    instance: sessionId,
    data: records,
  }).messages;
}
