import crypto from 'crypto';
import { ChannelSessionStatus, MessagingChannel } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { assertFeatureAllowed, getOklivaClientCredentials, recordUsage } from './oklivaLicense';

export type WaQrSessionStatus = {
  channelId: string;
  channelName: string;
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

async function oklivaWaRequest<T = any>(method: string, path: string, body?: unknown, timeoutMs = 20000): Promise<T> {
  const creds = await getOklivaClientCredentials();
  if (!creds.clientKey) {
    const err = new Error('WhatsApp QR bağlantısı için önce Ayarlar → Lisans ekranından lisans anahtarınızı girin.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const url = `${creds.apiBaseUrl}/whatsapp-qr/${path.replace(/^\/+/, '')}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.clientKey}`,
        'X-CRDent-Instance': creds.instanceUrl,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const text = await res.text();
    let payload: any = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { message: text.slice(0, 200) };
    }
    if (!res.ok) {
      const err = new Error(payload?.message || payload?.error || `WhatsApp servisi yanıt vermedi (${res.status})`);
      (err as Error & { statusCode?: number }).statusCode = res.status;
      throw err;
    }
    return (payload?.data ?? payload) as T;
  } finally {
    clearTimeout(timer);
  }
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

export async function ensureQuickWaQrChannel(): Promise<MessagingChannel> {
  const existing = await prisma.messagingChannel.findFirst({
    where: { type: 'WHATSAPP', provider: 'WA_QR_BRIDGE' },
    orderBy: { createdAt: 'asc' },
  });
  if (existing) return existing;

  return prisma.messagingChannel.upsert({
    where: {
      type_externalId: { type: 'WHATSAPP', externalId: 'okliva_whatsapp_qr' },
    },
    create: {
      type: 'WHATSAPP',
      provider: 'WA_QR_BRIDGE',
      name: 'WhatsApp (QR)',
      externalId: 'okliva_whatsapp_qr',
      sessionId: 'okliva_whatsapp_qr',
      sessionStatus: 'IDLE',
      autoCreateLead: true,
      isActive: true,
    },
    update: {
      provider: 'WA_QR_BRIDGE',
      isActive: true,
    },
  });
}

export async function createWaQrChannel(params: {
  name: string;
  phoneNumber?: string | null;
  accessMode?: 'ALL_STAFF' | 'ASSIGNED_ONLY';
}): Promise<MessagingChannel> {
  const externalId = `wa_qr_${crypto.randomBytes(6).toString('hex')}`;
  return prisma.messagingChannel.create({
    data: {
      type: 'WHATSAPP',
      provider: 'WA_QR_BRIDGE',
      name: params.name.trim(),
      externalId,
      sessionId: externalId,
      phoneNumber: params.phoneNumber?.trim() || null,
      sessionStatus: 'IDLE',
      accessMode: params.accessMode || 'ASSIGNED_ONLY',
      autoCreateLead: true,
      isActive: true,
    },
  });
}

export async function checkBridgeHealth(): Promise<{ online: boolean; error?: string }> {
  try {
    const resp = await oklivaWaRequest<{ bridgeOnline?: boolean }>('GET', 'status', undefined, 6000);
    return { online: resp.bridgeOnline !== false };
  } catch (err) {
    return { online: false, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function startOrReconnectWaQrSession(params: {
  channelId?: string;
  forceReset?: boolean;
}): Promise<WaQrSessionStatus> {
  const gate = await assertFeatureAllowed('whatsappQr');
  if (!gate.allowed) {
    const err = new Error(gate.reason || 'WhatsApp QR modülü paketinizde aktif değil.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const channel = params.channelId
    ? await prisma.messagingChannel.findUnique({ where: { id: params.channelId } })
    : await ensureQuickWaQrChannel();

  if (!channel) {
    const err = new Error('WhatsApp kanalı bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const resp = await oklivaWaRequest<{
    sessionId: string;
    status: string;
    qrCode: string | null;
    qrImageUrl: string | null;
    bridgeOnline: boolean;
  }>(
    'POST',
    'connect',
    {
      forceReset: Boolean(params.forceReset),
      sessionKey: channel.externalId,
      label: channel.name,
    },
    25000
  );

  const status = mapBridgeState(resp.status);
  const updated = await prisma.messagingChannel.update({
    where: { id: channel.id },
    data: {
      provider: 'WA_QR_BRIDGE',
      sessionId: resp.sessionId || channel.sessionId,
      sessionStatus: status,
      qrCode: status === 'CONNECTED' ? null : resp.qrImageUrl || resp.qrCode || null,
      qrUpdatedAt: status === 'QR_READY' ? new Date() : channel.qrUpdatedAt,
      ...(status === 'CONNECTED' ? { lastConnectedAt: new Date() } : {}),
    },
  });

  const queuedCount = await prisma.message.count({
    where: { conversation: { channelId: channel.id }, status: 'QUEUED', direction: 'OUTBOUND' },
  });

  return {
    channelId: updated.id,
    channelName: updated.name,
    sessionId: updated.sessionId || resp.sessionId,
    status,
    qrCode: status === 'CONNECTED' ? null : resp.qrCode,
    qrImageUrl: status === 'CONNECTED' ? null : resp.qrImageUrl || buildQrImageUrl(resp.qrCode),
    bridgeOnline: resp.bridgeOnline !== false,
    phoneNumber: updated.phoneNumber,
    lastConnectedAt: updated.lastConnectedAt?.toISOString() || null,
    lastDisconnectedAt: updated.lastDisconnectedAt?.toISOString() || null,
    lastSyncAt: updated.lastSyncAt?.toISOString() || null,
    queuedCount,
  };
}

export async function getWaQrSessionStatus(channelId?: string): Promise<WaQrSessionStatus> {
  const channel = channelId
    ? await prisma.messagingChannel.findUnique({ where: { id: channelId } })
    : await ensureQuickWaQrChannel();

  if (!channel) {
    const err = new Error('WhatsApp kanalı bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const queuedCount = await prisma.message.count({
    where: { conversation: { channelId: channel.id }, status: 'QUEUED', direction: 'OUTBOUND' },
  });

  try {
    const resp = await oklivaWaRequest<{
      sessionId: string;
      status: string;
      qrCode?: string | null;
      qrImageUrl?: string | null;
      bridgeOnline: boolean;
    }>('GET', `status?sessionKey=${encodeURIComponent(channel.externalId)}`, undefined, 8000);
    let status = mapBridgeState(resp.status);
    let qrCode = resp.qrCode || channel.qrCode;
    let qrImageUrl = resp.qrImageUrl || buildQrImageUrl(qrCode);

    if (status === 'CONNECTED') {
      qrCode = null;
      qrImageUrl = null;
      if (channel.sessionStatus !== 'CONNECTED') {
        await prisma.messagingChannel.update({
          where: { id: channel.id },
          data: {
            sessionId: resp.sessionId || channel.sessionId,
            sessionStatus: 'CONNECTED',
            qrCode: null,
            lastConnectedAt: new Date(),
          },
        });
      }
    } else if (resp.qrImageUrl || resp.qrCode) {
      status = 'QR_READY';
      await prisma.messagingChannel
        .update({
          where: { id: channel.id },
          data: {
            sessionId: resp.sessionId || channel.sessionId,
            sessionStatus: 'QR_READY',
            qrCode: resp.qrImageUrl || resp.qrCode || null,
            qrUpdatedAt: new Date(),
          },
        })
        .catch(() => {});
    } else if (channel.qrCode && channel.qrUpdatedAt && Date.now() - channel.qrUpdatedAt.getTime() < 90_000) {
      status = 'QR_READY';
    } else if (channel.sessionStatus !== status) {
      await prisma.messagingChannel.update({
        where: { id: channel.id },
        data: {
          sessionId: resp.sessionId || channel.sessionId,
          sessionStatus: status,
          ...(status === 'DISCONNECTED' ? { lastDisconnectedAt: new Date() } : {}),
        },
      });
    }

    return {
      channelId: channel.id,
      channelName: channel.name,
      sessionId: resp.sessionId || channel.sessionId || channel.externalId,
      status,
      qrCode,
      qrImageUrl,
      bridgeOnline: resp.bridgeOnline !== false,
      phoneNumber: channel.phoneNumber,
      lastConnectedAt: channel.lastConnectedAt?.toISOString() || null,
      lastDisconnectedAt: channel.lastDisconnectedAt?.toISOString() || null,
      lastSyncAt: channel.lastSyncAt?.toISOString() || null,
      queuedCount,
    };
  } catch {
    return {
      channelId: channel.id,
      channelName: channel.name,
      sessionId: channel.sessionId || channel.externalId,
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

export async function disconnectWaQrSession(channelId?: string, deleteInstance = false) {
  const channel = channelId
    ? await prisma.messagingChannel.findUnique({ where: { id: channelId } })
    : await ensureQuickWaQrChannel();
  if (!channel) return;

  await oklivaWaRequest(
    'POST',
    'disconnect',
    { sessionKey: channel.externalId, deleteInstance },
    10000
  ).catch(() => {});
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
  const number = params.recipient.replace(/@.*/, '').replace(/\D/g, '');
  if (!number) throw new Error('Geçersiz WhatsApp alıcı numarası');

  const sent = await oklivaWaRequest<{ externalId: string | null; response: unknown }>('POST', 'send', {
    to: number,
    text: params.text,
    sessionKey: params.channel.externalId,
  });

  await recordUsage({
    metric: 'WHATSAPP_QR_MESSAGE',
    quantity: 1,
    unit: 'message',
    referenceType: 'MessagingChannel',
    referenceId: params.channel.id,
  });

  return sent;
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

function findFirstString(obj: any, keys: string[]): string | null {
  if (!obj) return null;
  if (typeof obj === 'string') return obj;
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const f = findFirstString(item, keys);
      if (f) return f;
    }
    return null;
  }
  if (typeof obj === 'object') {
    for (const key of keys) {
      if (typeof obj[key] === 'string' && obj[key].trim()) return obj[key].trim();
    }
    for (const v of Object.values(obj)) {
      const f = findFirstString(v, keys);
      if (f) return f;
    }
  }
  return null;
}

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
  const result: ParsedWaQrWebhook = { instanceName, messages: [], statuses: [] };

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

export async function fetchRecentBridgeMessages(channel: MessagingChannel, limit = 80) {
  const data = await oklivaWaRequest<{ records: any[]; instanceName?: string }>(
    'POST',
    'messages',
    { limit, sessionKey: channel.externalId },
    20000
  );
  return parseWaQrWebhook({
    event: 'messages.upsert',
    instance: data.instanceName || channel.sessionId || channel.externalId,
    data: data.records || [],
  }).messages;
}
