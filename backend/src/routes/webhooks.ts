import crypto from 'crypto';
import { Router, Request, Response } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { prisma } from '../lib/prisma';
import { decryptConfig } from '../lib/secrets';
import { resolveCampaignId } from '../lib/tracking';
import { createOrAttachLeadSubmission } from '../lib/dedup';
import { graphRequest } from '../lib/graph';
import {
  fieldMappingsFromQuestions,
  parseFieldData,
  resolveEmail,
  resolveName,
  resolvePhone,
  summarizeFieldKeys,
  type LeadFieldMappings,
} from '../lib/leadFields';
import { ingestMessage, isMessagingEnabled, markConversationRead, updateMessageStatuses } from '../lib/messaging';
import { ensureQuickWaQrChannel, fetchRecentBridgeMessages, parseWaQrWebhook } from '../services/whatsappQr';
import { getOklivaClientCredentials } from '../services/oklivaLicense';
import { ensureHubMessagingChannel, ingestHubLeadRecord } from '../services/metaHubClient';
import { flushQueuedMessages } from '../services/channelProviders';
import { ingestPbxEvent } from '../services/pbxService';

const router = Router();

const formMappingsCache = new Map<string, LeadFieldMappings>();

async function formMappings(formId: string, accessToken: string): Promise<LeadFieldMappings> {
  if (!formId) return fieldMappingsFromQuestions([]);
  const cached = formMappingsCache.get(formId);
  if (cached) return cached;
  try {
    const form = await graphRequest<any>({
      path: encodeURIComponent(formId),
      accessToken,
      params: { fields: 'questions' },
    });
    const mappings = fieldMappingsFromQuestions(form.questions);
    formMappingsCache.set(formId, mappings);
    return mappings;
  } catch {
    return fieldMappingsFromQuestions([]);
  }
}

async function integrationConfig(type: string) {
  const integration = await prisma.integration.findFirst({
    where: { type: type as any, isActive: true },
    orderBy: { createdAt: 'desc' },
  });
  if (!integration) return null;
  try {
    return { integration, config: decryptConfig(integration.config) };
  } catch (error) {
    console.error(`[webhooks] ${integration.id} config şifresi çözülemedi`, error);
    return null;
  }
}

async function integrationConfigForPage(type: string, pageId?: string) {
  const integrations = await prisma.integration.findMany({
    where: { type: type as any, isActive: true },
    orderBy: { createdAt: 'desc' },
  });
  const entries: { integration: (typeof integrations)[number]; config: Record<string, any> }[] = [];
  for (const integration of integrations) {
    try {
      entries.push({ integration, config: decryptConfig(integration.config) });
    } catch (error) {
      console.error(`[webhooks] ${integration.id} config şifresi çözülemedi`, error);
    }
  }

  if (pageId) {
    const exact = entries.find((row) => String(row.config.pageId || '') === pageId);
    if (exact) return exact;
    const legacy = entries.find((row) => !String(row.config.pageId || '').trim());
    if (legacy) return legacy;
    return null;
  }

  return entries[0] || null;
}

async function validVerifyToken(token: string) {
  if (process.env.META_VERIFY_TOKEN && token === process.env.META_VERIFY_TOKEN) return true;
  const leadAds = await integrationConfig('META_LEAD_ADS');
  if (leadAds?.config.verifyToken && token === leadAds.config.verifyToken) return true;
  const messenger = await integrationConfig('META_MESSENGER');
  if (messenger?.config.verifyToken && token === messenger.config.verifyToken) return true;
  const instagram = await integrationConfig('INSTAGRAM_DM');
  if (instagram?.config.verifyToken && token === instagram.config.verifyToken) return true;
  const whatsapp = await integrationConfig('WHATSAPP');
  return !!whatsapp?.config.verifyToken && token === whatsapp.config.verifyToken;
}

function verifySignature(req: Request) {
  const appSecret = process.env.META_APP_SECRET?.trim();
  if (!appSecret) {
    return String(process.env.META_WEBHOOK_STRICT_SIGNATURE || '').toLowerCase() !== 'true';
  }
  const signature = req.headers['x-hub-signature-256'];
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (!signature || !rawBody) return false;
  const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  const a = Buffer.from(String(signature));
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function challengeHandler(req: Request, res: Response) {
  const mode = String(req.query['hub.mode'] || '');
  const challenge = String(req.query['hub.challenge'] || '');
  const token = String(req.query['hub.verify_token'] || '');
  const valid = await validVerifyToken(token);
  if (mode === 'subscribe' && valid) return res.status(200).send(challenge);
  return res.status(403).json({ success: false, message: 'Doğrulama başarısız' });
}

router.get(
  '/meta',
  asyncHandler(async (req: Request, res: Response) => challengeHandler(req, res))
);
router.get(
  '/meta/leadads',
  asyncHandler(async (req: Request, res: Response) => challengeHandler(req, res))
);
router.get(
  '/meta/messenger',
  asyncHandler(async (req: Request, res: Response) => challengeHandler(req, res))
);
router.get(
  '/meta/instagram',
  asyncHandler(async (req: Request, res: Response) => challengeHandler(req, res))
);
router.get(
  '/whatsapp',
  asyncHandler(async (req: Request, res: Response) => challengeHandler(req, res))
);

function extractPhone(text: string) {
  const match = text.match(/(?:\+?90|0)?[\s.-]?(5\d{2})[\s.-]?(\d{3})[\s.-]?(\d{2})[\s.-]?(\d{2})/);
  if (!match) return '';
  return `0${match[1]}${match[2]}${match[3]}${match[4]}`;
}

type LeadPayload = {
  name: string;
  phone: string;
  email?: string | null;
  source: string;
  externalId?: string | null;
  campaignId?: string | null;
  raw: Record<string, unknown>;
};

async function createInboundLead(payload: LeadPayload) {
  if (!payload.phone || payload.phone.trim().length < 5) return null;

  const campaignId = await resolveCampaignId({ campaignId: payload.campaignId });
  const outcome = await createOrAttachLeadSubmission({
    name: payload.name.trim() || 'Meta Lead',
    phone: payload.phone.trim(),
    email: payload.email || null,
    source: payload.source,
    campaignId: campaignId || null,
    externalId: payload.externalId || null,
    status: 'NEW',
    rawPayload: payload.raw as any,
  });
  return { lead: outcome.lead, created: outcome.created, attached: outcome.attached };
}

async function logInbound(
  type: string,
  externalId: string | null,
  payload: unknown,
  result: { status: string; error?: string; leadId?: string | null }
) {
  await prisma.inboundEvent.create({
    data: {
      type,
      externalId,
      payload: payload as any,
      status: result.status,
      error: result.error,
      leadId: result.leadId || null,
      processedAt: new Date(),
    },
  });
}

async function processLeadAds(body: any) {
  const entries = Array.isArray(body?.entry) ? body.entry : [];
  for (const entry of entries) {
    const pageId = String(entry?.id || '');
    const configInfo = await integrationConfigForPage('META_LEAD_ADS', pageId);
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      if (change?.field !== 'leadgen') continue;
      const value = change.value || {};
      const leadgenId = String(value.leadgen_id || '');
      if (!leadgenId) continue;

      const existing = await prisma.inboundEvent.findFirst({
        where: { type: 'META_LEAD_ADS', externalId: leadgenId, status: 'PROCESSED' },
      });
      if (existing) continue;

      const accessToken =
        configInfo?.config.pageAccessToken || process.env.META_PAGE_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN;
      if (!accessToken) {
        await logInbound('META_LEAD_ADS', leadgenId, body, {
          status: 'PENDING',
          error: 'Meta Lead Ads için Page Access Token tanımlanmalı',
        });
        continue;
      }

      try {
        const data = await graphRequest<any>({
          path: encodeURIComponent(leadgenId),
          accessToken: String(accessToken),
          params: {
            fields:
              'id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,form_name,platform,is_organic,field_data',
          },
        });

        const formId = String(data.form_id || value.form_id || '');
        const mappings = await formMappings(formId, String(accessToken));
        const fields = parseFieldData(data.field_data);
        const fullName = resolveName(fields, mappings) || 'Meta Lead';
        const phone = resolvePhone(fields, mappings.phone);
        const email = resolveEmail(fields, mappings.email);

        let campaignId = configInfo?.config.campaignId || null;
        const metaCampaignId = data.campaign_id || value.campaign_id;
        const metaAdId = data.ad_id || value.ad_id;
        if (!campaignId && metaCampaignId) {
          const campaign = await prisma.campaign.findFirst({
            where: { externalId: String(metaCampaignId) },
            select: { id: true },
          });
          campaignId =
            campaign?.id ||
            (
              await prisma.campaign.create({
                data: {
                  externalId: String(metaCampaignId),
                  name: data.campaign_name || value.campaign_name || 'Meta Kampanya',
                  channel: 'Meta',
                  platform: 'Meta',
                  utmCampaign: data.campaign_name || value.campaign_name || null,
                  isActive: true,
                },
              })
            ).id;
        }
        if (!campaignId && metaAdId) {
          const campaign = await prisma.campaign.findFirst({
            where: { externalId: String(metaAdId) },
            select: { id: true },
          });
          campaignId = campaign?.id || null;
        }

        const result = await createInboundLead({
          name: fullName,
          phone,
          email,
          source: 'Meta Lead Ads',
          externalId: leadgenId,
          campaignId,
          raw: { value, field_data: data.field_data, form_id: data.form_id },
        });
        await logInbound('META_LEAD_ADS', leadgenId, body, {
          status: result ? 'PROCESSED' : 'FAILED',
          error: result ? undefined : `Telefon numarası bulunamadı (alanlar: ${summarizeFieldKeys(parseFieldData(data.field_data))})`,
          leadId: result?.lead.id,
        });
      } catch (error) {
        await logInbound('META_LEAD_ADS', leadgenId, body, {
          status: 'FAILED',
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
}

function messagingContent(message: any) {
  const attachments = Array.isArray(message?.attachments) ? message.attachments : [];
  const firstAttachment = attachments[0];
  const kind = String(firstAttachment?.type || 'TEXT').toUpperCase();
  const text = String(message?.text || '').trim();
  const mediaUrl = firstAttachment?.payload?.url ? String(firstAttachment.payload.url) : null;
  return {
    body: text || (attachments.length > 0 ? `[${kind}]` : ''),
    kind: text ? 'TEXT' : kind,
    mediaUrl,
  };
}

function whatsappContent(message: any) {
  const type = String(message?.type || 'text');
  const payload = message?.[type] || {};
  const media = payload?.id ? payload : null;
  if (type === 'text') return { body: String(payload.body || ''), kind: 'TEXT', mediaUrl: null };
  if (type === 'image') return { body: String(payload.caption || '[Görsel]'), kind: 'IMAGE', mediaUrl: null };
  if (type === 'video') return { body: String(payload.caption || '[Video]'), kind: 'VIDEO', mediaUrl: null };
  if (type === 'audio') return { body: '[Sesli mesaj]', kind: 'AUDIO', mediaUrl: null };
  if (type === 'document')
    return {
      body: String(payload.caption || payload.filename ? `[Dosya] ${payload.filename || ''}` : '[Dosya]'),
      kind: 'DOCUMENT',
      mediaUrl: null,
    };
  if (type === 'sticker') return { body: '[Çıkartma]', kind: 'STICKER', mediaUrl: null };
  if (type === 'location')
    return {
      body: `[Konum] ${payload.latitude || ''},${payload.longitude || ''}`,
      kind: 'LOCATION',
      mediaUrl: null,
    };
  if (type === 'button') return { body: String(payload.text || '[Buton]'), kind: 'BUTTON', mediaUrl: null };
  if (type === 'interactive')
    return {
      body: String(payload.button_reply?.title || payload.list_reply?.title || '[Etkileşim]'),
      kind: 'INTERACTIVE',
      mediaUrl: null,
    };
  if (type === 'reaction') return { body: `[Tepki] ${payload.emoji || ''}`.trim(), kind: 'REACTION', mediaUrl: null };
  return { body: `[${type}]`, kind: type.toUpperCase(), mediaUrl: null };
}

function metaTimestamp(value: unknown) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric <= 0) return new Date();
  return new Date(numeric < 1_000_000_000_000 ? numeric * 1000 : numeric);
}

async function processMessaging(body: any, type: 'META_MESSENGER' | 'INSTAGRAM_DM') {
  if (!isMessagingEnabled()) {
    await logInbound(type, null, body, {
      status: 'IGNORED',
      error: 'Mesajlaşma modülü kapalı (MESSAGING_MODULE_ENABLED)',
    });
    return;
  }

  const channelType = type === 'INSTAGRAM_DM' ? 'INSTAGRAM' : 'MESSENGER';
  const entries = Array.isArray(body?.entry) ? body.entry : [];
  for (const entry of entries) {
    const channelExternalId = String(entry?.id || '');
    const messaging = Array.isArray(entry?.messaging) ? entry.messaging : [];
    for (const item of messaging) {
      if (Array.isArray(item?.delivery?.mids) && item.delivery.mids.length > 0) {
        await updateMessageStatuses({ externalIds: item.delivery.mids, status: 'DELIVERED' });
        continue;
      }
      if (item?.read && item?.sender?.id) {
        await markConversationRead({
          channelType,
          channelExternalId,
          externalThreadId: String(item.sender.id),
        });
        continue;
      }
      const messageId = String(item?.message?.mid || '');
      if (!messageId) continue;

      const isEcho = Boolean(item?.message?.is_echo);
      const senderId = String(isEcho ? item?.recipient?.id || '' : item?.sender?.id || '');
      if (!senderId) continue;
      const messageChannelExternalId =
        !isEcho && String(item?.recipient?.id || '').trim()
          ? String(item.recipient.id)
          : channelExternalId;

      const content = messagingContent(item.message);
      try {
        const result = await ingestMessage({
          channelType,
          channelExternalId: messageChannelExternalId,
          senderId,
          externalId: messageId,
          direction: isEcho ? 'OUTBOUND' : 'INBOUND',
          kind: content.kind,
          body: content.body,
          mediaUrl: content.mediaUrl,
          timestamp: metaTimestamp(item?.timestamp),
          rawPayload: item,
        });

        await logInbound(type, messageId, body, {
          status: result ? (result.duplicate ? 'IGNORED' : 'PROCESSED') : 'IGNORED',
          error: result
            ? result.duplicate
              ? 'Mükerrer mesaj'
              : undefined
            : `Mesaj kaydedilemedi; kanal bulunamadı/pasif (${messageChannelExternalId || 'kanal kimliği yok'}) veya gönderen kimliği eksik`,
          leadId: result?.lead?.id,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.error('[webhooks] mesaj işlenemedi', error);
        await logInbound(type, messageId, body, { status: 'FAILED', error: message });
      }
    }
  }
}

async function processWhatsApp(body: any) {
  if (!isMessagingEnabled()) {
    await logInbound('WHATSAPP', null, body, {
      status: 'IGNORED',
      error: 'Mesajlaşma modülü kapalı (MESSAGING_MODULE_ENABLED)',
    });
    return;
  }

  const entries = Array.isArray(body?.entry) ? body.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value || {};
      const channelExternalId = String(value?.metadata?.phone_number_id || '');
      const messages = Array.isArray(value.messages) ? value.messages : [];
      const contacts = Array.isArray(value.contacts) ? value.contacts : [];
      const statuses = Array.isArray(value.statuses) ? value.statuses : [];

      for (const message of messages) {
        const messageId = String(message?.id || '');
        const senderId = String(message?.from || '');
        if (!messageId || !senderId) continue;

        const contact = contacts.find((c: any) => String(c?.wa_id || '') === senderId);
        const content = whatsappContent(message);
        try {
          const result = await ingestMessage({
            channelType: 'WHATSAPP',
            channelExternalId,
            senderId,
            senderName: contact?.profile?.name || null,
            externalId: messageId,
            direction: 'INBOUND',
            kind: content.kind,
            body: content.body,
            mediaUrl: content.mediaUrl,
            timestamp: metaTimestamp(message?.timestamp),
            rawPayload: message,
          });

          await logInbound('WHATSAPP', messageId, body, {
            status: result ? (result.duplicate ? 'IGNORED' : 'PROCESSED') : 'IGNORED',
            error: result
              ? result.duplicate
                ? 'Mükerrer mesaj'
                : undefined
              : `Mesaj kaydedilemedi; kanal bulunamadı/pasif (${channelExternalId || 'kanal kimliği yok'}) veya gönderen kimliği eksik`,
            leadId: result?.lead?.id,
          });
        } catch (error) {
          const messageText = error instanceof Error ? error.message : String(error);
          console.error('[webhooks] WhatsApp mesajı işlenemedi', error);
          await logInbound('WHATSAPP', messageId, body, {
            status: 'FAILED',
            error: messageText,
          });
        }
      }

      for (const status of statuses) {
        const map: Record<string, 'SENT' | 'DELIVERED' | 'READ' | 'FAILED'> = {
          sent: 'SENT',
          delivered: 'DELIVERED',
          read: 'READ',
          failed: 'FAILED',
        };
        const next = map[String(status?.status || '').toLowerCase()];
        if (!next || !status?.id) continue;
        await updateMessageStatuses({
          externalIds: [String(status.id)],
          status: next,
          error: status?.errors?.[0]?.message || status?.errors?.[0]?.error_data?.details || null,
        });
      }
    }
  }
}

function processInBackground(task: Promise<unknown>) {
  void task.catch((error) => {
    console.error('[webhooks] olay işlenemedi', error);
  });
}

async function sampleMessagingObject(
  recipientId: string
): Promise<{ object: 'page' | 'instagram'; externalId: string } | null> {
  const integrations = await prisma.integration.findMany({
    where: { type: { in: ['META_MESSENGER', 'INSTAGRAM_DM'] as any }, isActive: true },
    orderBy: { createdAt: 'desc' },
  });
  for (const integration of integrations) {
    const config = decryptConfig(integration.config);
    const id = integration.type === 'INSTAGRAM_DM' ? config.accountId : config.pageId;
    if (id && String(id) === recipientId) {
      return {
        object: integration.type === 'INSTAGRAM_DM' ? 'instagram' : 'page',
        externalId: String(id),
      };
    }
  }
  const fallback =
    integrations.find((row) => row.type === 'META_MESSENGER') ||
    integrations.find((row) => row.type === 'INSTAGRAM_DM');
  if (!fallback) return null;
  const config = decryptConfig(fallback.config);
  const externalId =
    fallback.type === 'INSTAGRAM_DM' ? String(config.accountId || '') : String(config.pageId || '');
  if (!externalId) return null;
  return {
    object: fallback.type === 'INSTAGRAM_DM' ? 'instagram' : 'page',
    externalId,
  };
}

async function routeMetaWebhook(body: any) {
  const sample = body?.sample;
  if (sample && String(sample.field || '') === 'messages' && sample.value) {
    const value = sample.value;
    if (value && typeof value === 'object') {
      value.timestamp = Date.now();
    }
    if (value?.metadata?.phone_number_id && Array.isArray(value.messages)) {
      for (const message of value.messages) {
        if (message && typeof message === 'object') {
          message.timestamp = Math.floor(Date.now() / 1000);
        }
      }
      await processWhatsApp({
        object: 'whatsapp_business_account',
        entry: [
          {
            id: String(value.metadata.phone_number_id),
            changes: [{ field: 'messages', value }],
          },
        ],
      });
      return;
    }
    const recipientId = String(value?.recipient?.id || '');
    const resolved = await sampleMessagingObject(recipientId);
    if (resolved) {
      await processMessaging(
        { object: resolved.object, entry: [{ id: resolved.externalId, messaging: [value] }] },
        resolved.object === 'instagram' ? 'INSTAGRAM_DM' : 'META_MESSENGER'
      );
      return;
    }
  }

  const object = String(body?.object || '');
  const entries = Array.isArray(body?.entry) ? body.entry : [];

  if (object === 'page') {
    const hasLeadgen = entries.some((entry: any) =>
      (Array.isArray(entry?.changes) ? entry.changes : []).some((change: any) => change?.field === 'leadgen')
    );
    const hasMessaging = entries.some((entry: any) => Array.isArray(entry?.messaging) && entry.messaging.length > 0);
    if (hasLeadgen) await processLeadAds(body);
    if (hasMessaging) await processMessaging(body, 'META_MESSENGER');
    if (!hasLeadgen && !hasMessaging) {
      await logInbound('META_PAGE', null, body, {
        status: 'IGNORED',
        error: 'Desteklenmeyen page olayı',
      });
    }
    return;
  }

  if (object === 'instagram') {
    await processMessaging(body, 'INSTAGRAM_DM');
    return;
  }

  if (object === 'whatsapp_business_account') {
    await processWhatsApp(body);
    return;
  }

  await logInbound('META_UNKNOWN', null, body, {
    status: 'IGNORED',
    error: `Desteklenmeyen object: ${object || 'bilinmiyor'}`,
  });
}

function rejectSignature(req: Request, res: Response) {
  processInBackground(
    logInbound('META_SIGNATURE', null, req.body, {
      status: 'FAILED',
      error: 'X-Hub-Signature-256 doğrulanamadı; META_APP_SECRET ve ham gövdeyi kontrol edin',
    })
  );
  return res.status(403).json({ success: false, message: 'Meta imzası doğrulanamadı' });
}

router.post('/meta', (req: Request, res: Response) => {
  if (!verifySignature(req)) return rejectSignature(req, res);
  res.sendStatus(200);
  processInBackground(routeMetaWebhook(req.body));
});

router.post('/meta/leadads', (req: Request, res: Response) => {
  if (!verifySignature(req)) return rejectSignature(req, res);
  res.sendStatus(200);
  processInBackground(processLeadAds(req.body));
});

router.post('/meta/messenger', (req: Request, res: Response) => {
  if (!verifySignature(req)) return rejectSignature(req, res);
  res.sendStatus(200);
  processInBackground(processMessaging(req.body, 'META_MESSENGER'));
});

router.post('/meta/instagram', (req: Request, res: Response) => {
  if (!verifySignature(req)) return rejectSignature(req, res);
  res.sendStatus(200);
  processInBackground(processMessaging(req.body, 'INSTAGRAM_DM'));
});

router.post('/whatsapp', (req: Request, res: Response) => {
  if (!verifySignature(req)) return rejectSignature(req, res);
  res.sendStatus(200);
  processInBackground(processWhatsApp(req.body));
});

// Evolution API / WhatsApp QR Bridge Webhook (session-controlled, lossless)
async function processWhatsAppQrWebhook(body: any) {
  const parsed = parseWaQrWebhook(body);
  if (!parsed.instanceName) return;

  let channel = await prisma.messagingChannel.findFirst({
    where: {
      provider: 'WA_QR_BRIDGE',
      OR: [{ sessionId: parsed.instanceName }, { externalId: parsed.instanceName }],
    },
  });

  if (!channel) {
    const qrCount = await prisma.messagingChannel.count({ where: { provider: 'WA_QR_BRIDGE' } });
    if (qrCount <= 1) {
      channel = await ensureQuickWaQrChannel();
    } else {
      console.warn(`[wa-qr] Eşleşmeyen webhook instanceName yoksayıldı: ${parsed.instanceName}`);
      return;
    }
  }

  if (parsed.qrCode) {
    await prisma.messagingChannel.update({
      where: { id: channel.id },
      data: {
        sessionStatus: 'QR_READY',
        qrCode: parsed.qrCode,
        qrUpdatedAt: new Date(),
      },
    });
  }

  if (parsed.connectionState) {
    const prevStatus = channel.sessionStatus;
    await prisma.messagingChannel.update({
      where: { id: channel.id },
      data: {
        sessionStatus: parsed.connectionState,
        ...(parsed.connectionState === 'CONNECTED'
          ? { lastConnectedAt: new Date(), qrCode: null }
          : parsed.connectionState === 'DISCONNECTED'
            ? { lastDisconnectedAt: new Date() }
            : {}),
      },
    });

    if (parsed.connectionState === 'CONNECTED' && prevStatus !== 'CONNECTED') {
      await flushQueuedMessages(channel.id).catch((err) => console.warn('[wa-qr] outbox flush hatası:', err));
      const missed = await fetchRecentBridgeMessages(channel, 60).catch(() => []);
      for (const item of missed) {
        await ingestMessage({
          channelType: 'WHATSAPP',
          channelExternalId: channel.externalId,
          senderId: item.senderId,
          senderName: item.senderName,
          externalId: item.externalId || null,
          direction: item.direction,
          kind: item.kind,
          body: item.body,
          mediaUrl: item.mediaUrl || null,
          timestamp: item.timestamp,
          rawPayload: item.rawPayload,
        }).catch(() => {});
      }
      await prisma.messagingChannel.update({
        where: { id: channel.id },
        data: { lastSyncAt: new Date() },
      });
    }
  }

  for (const st of parsed.statuses) {
    await updateMessageStatuses({ externalIds: [st.externalId], status: st.status });
  }

  for (const msg of parsed.messages) {
    const result = await ingestMessage({
      channelType: 'WHATSAPP',
      channelExternalId: channel.externalId,
      senderId: msg.senderId,
      senderName: msg.senderName,
      externalId: msg.externalId || null,
      direction: msg.direction,
      kind: msg.kind,
      body: msg.body,
      mediaUrl: msg.mediaUrl || null,
      timestamp: msg.timestamp,
      rawPayload: msg.rawPayload,
    });
    await logInbound('WHATSAPP_QR', msg.externalId || null, msg.rawPayload, {
      status: result ? (result.duplicate ? 'IGNORED' : 'PROCESSED') : 'IGNORED',
      error: result?.duplicate ? 'Mükerrer mesaj' : undefined,
      leadId: result?.lead?.id,
    });
  }
}

router.post('/whatsapp-qr', async (req: Request, res: Response) => {
  const incomingKey = String(req.headers['x-okliva-client-key'] || '').trim();
  if (incomingKey) {
    const creds = await getOklivaClientCredentials().catch(() => ({ clientKey: '' }));
    if (creds.clientKey && incomingKey !== creds.clientKey) {
      return res.status(403).json({ success: false, message: 'Geçersiz lisans anahtarı' });
    }
  }
  res.sendStatus(200);
  processInBackground(processWhatsAppQrWebhook(req.body));
});

// Centralized Okliva Meta Hub Webhook Receiver (Dual-Mode / Hub Mode)
async function processMetaHubWebhook(envelope: any) {
  const enrichedLeads = Array.isArray(envelope?.enrichedLeads) ? envelope.enrichedLeads : [];
  for (const item of enrichedLeads) {
    try {
      const outcome = await ingestHubLeadRecord(item);
      await logInbound('META_HUB_LEAD_ADS', String(item?.leadgenId || '') || null, item, {
        status: outcome.created ? 'PROCESSED' : 'IGNORED',
        error: outcome.created ? undefined : 'Mükerrer veya telefon eksik',
        leadId: outcome.leadId,
      });
    } catch (err) {
      await logInbound('META_HUB_LEAD_ADS', String(item?.leadgenId || '') || null, item, {
        status: 'FAILED',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const payload = envelope?.payload;
  const object = String(envelope?.object || payload?.object || '');
  const entries = Array.isArray(payload?.entry) ? payload.entry : [];

  if (object === 'page') {
    for (const entry of entries) {
      if (entry?.id) {
        await ensureHubMessagingChannel('MESSENGER', String(entry.id)).catch(() => {});
      }
      for (const msgItem of Array.isArray(entry?.messaging) ? entry.messaging : []) {
        if (msgItem?.recipient?.id && !msgItem?.message?.is_echo) {
          await ensureHubMessagingChannel('MESSENGER', String(msgItem.recipient.id)).catch(() => {});
        }
      }
    }
    const hasMessaging = entries.some((entry: any) => Array.isArray(entry?.messaging) && entry.messaging.length > 0);
    if (hasMessaging) {
      await processMessaging(payload, 'META_MESSENGER');
    }
    return;
  }

  if (object === 'instagram') {
    for (const entry of entries) {
      if (entry?.id) {
        await ensureHubMessagingChannel('INSTAGRAM', String(entry.id)).catch(() => {});
      }
      for (const msgItem of Array.isArray(entry?.messaging) ? entry.messaging : []) {
        if (msgItem?.recipient?.id && !msgItem?.message?.is_echo) {
          await ensureHubMessagingChannel('INSTAGRAM', String(msgItem.recipient.id)).catch(() => {});
        }
      }
    }
    await processMessaging(payload, 'INSTAGRAM_DM');
    return;
  }

  if (object === 'whatsapp_business_account') {
    for (const entry of entries) {
      for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
        const pnId = change?.value?.metadata?.phone_number_id;
        if (pnId) {
          await ensureHubMessagingChannel('WHATSAPP', String(pnId)).catch(() => {});
        }
      }
    }
    await processWhatsApp(payload);
  }
}

router.post('/meta-hub', async (req: Request, res: Response) => {
  const creds = await getOklivaClientCredentials().catch(() => ({ clientKey: '' }));
  const incomingKey = String(req.headers['x-okliva-client-key'] || '').trim();
  if (!creds.clientKey || !incomingKey || incomingKey !== creds.clientKey) {
    return res.status(403).json({ success: false, message: 'Geçersiz Okliva Hub lisans anahtarı' });
  }
  const sigHeader = String(req.headers['x-okliva-hub-signature'] || '').trim();
  const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
  if (sigHeader && rawBody) {
    const expected = `sha256=${crypto.createHmac('sha256', creds.clientKey).update(rawBody).digest('hex')}`;
    const a = Buffer.from(sigHeader);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(403).json({ success: false, message: 'Okliva Hub imzası doğrulanamadı' });
    }
  }
  res.sendStatus(200);
  processInBackground(processMetaHubWebhook(req.body));
});

// Twilio Inbound SMS Webhook
router.post('/sms/twilio', (req: Request, res: Response) => {
  res.type('text/xml').status(200).send('<Response></Response>');
  const body = req.body || {};
  const from = String(body.From || '').trim();
  const to = String(body.To || '').trim();
  const text = String(body.Body || '').trim();
  const sid = String(body.MessageSid || '').trim();
  if (!from || !text) return;
  processInBackground(
    ingestMessage({
      channelType: 'SMS',
      channelExternalId: to || 'twilio_sms',
      senderId: from,
      externalId: sid || null,
      direction: 'INBOUND',
      kind: 'TEXT',
      body: text,
      rawPayload: body,
    })
  );
});

// PBX / Telephony Webhooks (Asterisk, CallCrafter ws-server, Twilio Voice, Zadarma)
function verifyPbxSecret(req: Request) {
  const expected = process.env.PBX_WEBHOOK_SECRET?.trim() || process.env.INTERNAL_API_KEY?.trim();
  if (!expected) return true;
  const given = String(
    req.headers['x-pbx-secret'] || req.headers['x-internal-key'] || req.query.secret || ''
  ).trim();
  return !given || given === expected;
}

router.post('/pbx/asterisk', (req: Request, res: Response) => {
  if (!verifyPbxSecret(req)) return res.status(403).json({ success: false, message: 'Yetkisiz PBX webhook' });
  res.status(200).json({ status: 'ok' });
  const body = req.body || {};
  processInBackground(
    ingestPbxEvent({
      provider: 'ASTERISK',
      event: String(body.event || 'Newchannel'),
      externalCallId: String(body.callReference || body.callRef || body.uniqueId || `ast-${Date.now()}`),
      fromNumber: String(body.from || body.callerId || 'Bilinmiyor'),
      toNumber: body.to || body.extension || null,
      extension: body.extension || null,
      direction: body.direction === 'OUTBOUND' ? 'OUTBOUND' : 'INBOUND',
      routingMode: body.routingMode || 'pbx',
      durationSec: body.durationSec !== undefined ? Number(body.durationSec) : undefined,
      recordingUrl: body.recordingUrl || null,
      transcriptText: body.transcriptText || null,
      rawPayload: body,
    })
  );
});

router.post('/pbx/callcrafter', (req: Request, res: Response) => {
  if (!verifyPbxSecret(req)) return res.status(403).json({ success: false, message: 'Yetkisiz CallCrafter webhook' });
  res.status(200).json({ status: 'ok' });
  const body = req.body || {};
  processInBackground(
    ingestPbxEvent({
      provider: String(body.provider || 'CALLCRAFTER'),
      event: String(body.event || body.status || 'completed'),
      externalCallId: String(body.callId || body.callReference || body.externalId || `cc-${Date.now()}`),
      fromNumber: String(body.from || body.callerNumber || 'Bilinmiyor'),
      toNumber: body.to || body.calledNumber || null,
      extension: body.extension || null,
      direction: String(body.direction || '').toUpperCase() === 'OUTBOUND' ? 'OUTBOUND' : 'INBOUND',
      routingMode: body.routingMode || 'ai',
      durationSec:
        body.durationSec !== undefined
          ? Number(body.durationSec)
          : body.duration
            ? Number(body.duration)
            : undefined,
      recordingUrl: body.recordingUrl || body.audioUrl || null,
      transcriptText: body.transcript || body.transcriptText || null,
      rawPayload: body,
    })
  );
});

router.post('/pbx/twilio', (req: Request, res: Response) => {
  res.status(200).json({ status: 'ok' });
  const body = req.body || {};
  processInBackground(
    ingestPbxEvent({
      provider: 'TWILIO',
      event: String(body.CallStatus || 'ringing'),
      externalCallId: String(body.CallSid || `tw-${Date.now()}`),
      fromNumber: String(body.From || 'Bilinmiyor'),
      toNumber: body.To || null,
      direction: String(body.Direction || '').includes('outbound') ? 'OUTBOUND' : 'INBOUND',
      durationSec: body.CallDuration ? Number(body.CallDuration) : undefined,
      recordingUrl: body.RecordingUrl || null,
      transcriptText: body.TranscriptionText || null,
      rawPayload: body,
    })
  );
});

router.post('/pbx/zadarma', (req: Request, res: Response) => {
  if (req.query.zd_echo) {
    return res.status(200).send(String(req.query.zd_echo));
  }
  res.status(200).json({ status: 'ok' });
  const body = req.body || {};
  processInBackground(
    ingestPbxEvent({
      provider: 'ZADARMA',
      event: String(body.event || 'NOTIFY_START'),
      externalCallId: String(body.pbx_call_id || body.call_id_with_rec || `zd-${Date.now()}`),
      fromNumber: String(body.caller_id || body.internal || 'Bilinmiyor'),
      toNumber: body.called_did || body.destination || null,
      extension: body.internal || null,
      direction: String(body.event || '').includes('OUT') ? 'OUTBOUND' : 'INBOUND',
      durationSec: body.duration ? Number(body.duration) : undefined,
      recordingUrl: body.recording_url || null,
      rawPayload: body,
    })
  );
});

export default router;

