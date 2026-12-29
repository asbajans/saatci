import { MessagingChannel } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { decryptConfig } from '../lib/secrets';
import { phoneDigits, sendGraphMessage, WhatsAppTemplatePayload } from '../lib/messaging';
import { sendWaQrText } from './whatsappQr';
import { metaHubSendMessage } from './metaHubClient';

export type ProviderSendResult = {
  externalId: string | null;
  status: 'SENT' | 'QUEUED';
  response?: unknown;
  note?: string;
};

async function sendTwilioSms(channel: MessagingChannel, recipient: string, text: string): Promise<ProviderSendResult> {
  let accountSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
  let authToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  let fromNumber = String(channel.phoneNumber || process.env.TWILIO_PHONE_NUMBER || '').trim();

  if (channel.integrationId) {
    const integration = await prisma.integration.findUnique({ where: { id: channel.integrationId } });
    if (integration) {
      const cfg = decryptConfig(integration.config);
      accountSid = String(cfg.accountSid || accountSid).trim();
      authToken = String(cfg.authToken || authToken).trim();
      fromNumber = String(cfg.fromNumber || cfg.phoneNumber || fromNumber).trim();
    }
  }

  if (!accountSid || !authToken || !fromNumber) {
    throw new Error('Twilio SMS ayarları eksik (accountSid, authToken, fromNumber)');
  }

  const digits = phoneDigits(recipient);
  const to = recipient.startsWith('+')
    ? recipient
    : digits.startsWith('90')
      ? `+${digits}`
      : digits.startsWith('0') && digits.length === 11
        ? `+9${digits}`
        : `+${digits}`;

  const body = new URLSearchParams({ To: to, From: fromNumber, Body: text });
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
  const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${auth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Twilio SMS hatası (${res.status}): ${payload?.message || 'Gönderilemedi'}`);
  }
  return {
    externalId: payload?.sid ? String(payload.sid) : null,
    status: 'SENT',
    response: payload,
  };
}

async function sendCustomWebhookMessage(
  channel: MessagingChannel,
  recipient: string,
  text: string
): Promise<ProviderSendResult> {
  const cfg = channel.integrationId
    ? decryptConfig((await prisma.integration.findUnique({ where: { id: channel.integrationId } }))?.config)
    : ((channel.config as Record<string, any>) || {});

  const url = String(cfg.url || cfg.webhookUrl || '').trim();
  if (!url) throw new Error('Özel webhook URL tanımlı değil');

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.secret) headers['X-Webhook-Secret'] = String(cfg.secret);

  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      channelId: channel.id,
      channelType: channel.type,
      to: recipient,
      text,
      sentAt: new Date().toISOString(),
    }),
  });
  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Webhook gönderim hatası (${res.status})`);
  }
  return {
    externalId: payload?.id ? String(payload.id) : null,
    status: 'SENT',
    response: payload,
  };
}

export async function dispatchChannelMessage(params: {
  channel: MessagingChannel;
  recipientId: string;
  text: string;
  template?: WhatsAppTemplatePayload;
}): Promise<ProviderSendResult> {
  const { channel, recipientId, text, template } = params;

  if (channel.provider === 'WA_QR_BRIDGE') {
    if (channel.sessionStatus !== 'CONNECTED') {
      return {
        externalId: null,
        status: 'QUEUED',
        note: 'WhatsApp QR oturumu şu an bağlı değil; mesaj kuyruğa alındı ve bağlantı açılınca otomatik gönderilecek.',
      };
    }
    try {
      const sent = await sendWaQrText({ channel, recipient: recipientId, text });
      return {
        externalId: sent.externalId,
        status: 'SENT',
        response: sent.response,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      // Network/session drop: keep message safely queued instead of losing it
      if (/ECONNREFUSED|fetch failed|disconnect|not connected|close|timeout|502|503|504/i.test(msg)) {
        await prisma.messagingChannel
          .update({
            where: { id: channel.id },
            data: { sessionStatus: 'DISCONNECTED', lastDisconnectedAt: new Date() },
          })
          .catch(() => {});
        return {
          externalId: null,
          status: 'QUEUED',
          note: `WhatsApp QR bağlantısı geçici olarak koptu (${msg}); mesaj kuyruğa alındı.`,
        };
      }
      throw error;
    }
  }

  if (channel.provider === 'TWILIO_SMS' || channel.type === 'SMS') {
    return sendTwilioSms(channel, recipientId, text);
  }

  if (channel.provider === 'CUSTOM_WEBHOOK') {
    return sendCustomWebhookMessage(channel, recipientId, text);
  }

  if (channel.provider === 'OKLIVA_META_HUB') {
    const hubChannel =
      channel.type === 'WHATSAPP'
        ? 'WHATSAPP'
        : channel.type === 'INSTAGRAM'
          ? 'INSTAGRAM_DM'
          : 'MESSENGER';
    const sent = await metaHubSendMessage({
      channel: hubChannel,
      to: recipientId,
      channelExternalId: channel.externalId,
      ...(template?.name
        ? {
            template: {
              name: template.name,
              language: { code: template.languageCode || 'tr' },
              ...(template.bodyParams?.length
                ? {
                    components: [
                      {
                        type: 'body',
                        parameters: template.bodyParams.map((t) => ({ type: 'text', text: String(t) })),
                      },
                    ],
                  }
                : {}),
            },
          }
        : { text }),
    });
    return {
      externalId: sent?.externalId || null,
      status: 'SENT',
      response: sent?.raw,
    };
  }

  // Default: Meta Cloud API (WhatsApp Cloud, Messenger, Instagram DM)
  const sent = await sendGraphMessage({ channel, recipientId, text, template });
  return {
    externalId: sent.externalId,
    status: 'SENT',
    response: sent.response,
  };
}

export async function flushQueuedMessages(channelId?: string): Promise<{ sent: number; deferred: number; failed: number }> {
  const now = new Date();
  const queued = await prisma.message.findMany({
    where: {
      direction: 'OUTBOUND',
      status: 'QUEUED',
      retryCount: { lt: 10 },
      OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
      ...(channelId ? { conversation: { channelId } } : {}),
    },
    include: {
      conversation: {
        include: { channel: true },
      },
    },
    orderBy: { createdAt: 'asc' },
    take: 50,
  });

  let sentCount = 0;
  let deferredCount = 0;
  let failedCount = 0;

  for (const msg of queued) {
    const channel = msg.conversation.channel;
    if (!channel.isActive) continue;
    if (channel.provider === 'WA_QR_BRIDGE' && channel.sessionStatus !== 'CONNECTED') {
      deferredCount += 1;
      continue;
    }

    try {
      const result = await dispatchChannelMessage({
        channel,
        recipientId: msg.conversation.externalThreadId,
        text: msg.body || '',
      });

      if (result.status === 'SENT') {
        await prisma.message.update({
          where: { id: msg.id },
          data: {
            externalId: result.externalId,
            status: 'SENT',
            error: null,
            nextRetryAt: null,
            rawPayload: (result.response as any) ?? undefined,
          },
        });
        sentCount += 1;
      } else {
        const nextRetry = msg.retryCount + 1;
        const backoffMs = Math.min(15 * 60_000, 30_000 * Math.pow(2, nextRetry - 1));
        await prisma.message.update({
          where: { id: msg.id },
          data: {
            retryCount: nextRetry,
            nextRetryAt: new Date(Date.now() + backoffMs),
            error: result.note || 'Oturum bekleniyor',
          },
        });
        deferredCount += 1;
      }
    } catch (error) {
      const nextRetry = msg.retryCount + 1;
      const exhausted = nextRetry >= 10;
      const backoffMs = Math.min(15 * 60_000, 30_000 * Math.pow(2, nextRetry - 1));
      await prisma.message.update({
        where: { id: msg.id },
        data: {
          status: exhausted ? 'FAILED' : 'QUEUED',
          retryCount: nextRetry,
          nextRetryAt: exhausted ? null : new Date(Date.now() + backoffMs),
          error: error instanceof Error ? error.message : String(error),
        },
      });
      if (exhausted) failedCount += 1;
      else deferredCount += 1;
    }
  }

  return { sent: sentCount, deferred: deferredCount, failed: failedCount };
}

let outboxTimer: NodeJS.Timeout | null = null;

export function startMessageOutboxWorker() {
  if (outboxTimer) return;
  outboxTimer = setInterval(() => {
    void flushQueuedMessages().catch((err) => {
      console.error('[outbox] kuyruk işleme hatası:', err);
    });
  }, 20_000);
}
