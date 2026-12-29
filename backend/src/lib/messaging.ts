import {
  Contact,
  Conversation,
  MessagingChannel,
  MessagingChannelType,
  Message,
  MessageDirection,
  MessageStatus,
  Prisma,
} from '@prisma/client';
import { prisma } from './prisma';
import { decryptConfig } from './secrets';
import { GraphApiError, graphRequest } from './graph';
import { recordLeadCreated } from './tracking';
import { scheduleDebouncedAutoReply } from '../services/aiAgent';
import { notifyRoles, notifyUsers } from '../services/pushNotifications';

export const MESSAGING_CHANNEL_LABELS: Record<MessagingChannelType, string> = {
  WHATSAPP: 'WhatsApp',
  MESSENGER: 'Facebook Messenger',
  INSTAGRAM: 'Instagram',
  SMS: 'SMS',
  EMAIL: 'E-posta',
  WEBCHAT: 'Web Sohbet',
};

export const MESSAGING_SOURCE_BY_CHANNEL: Record<MessagingChannelType, string> = {
  WHATSAPP: 'WhatsApp',
  MESSENGER: 'Facebook',
  INSTAGRAM: 'Instagram',
  SMS: 'SMS',
  EMAIL: 'E-posta',
  WEBCHAT: 'Web',
};

export function isMessagingEnabled() {
  const raw = String(process.env.MESSAGING_MODULE_ENABLED || '')
    .trim()
    .toLowerCase();
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

function channelTypeFromIntegration(type: string): MessagingChannelType | null {
  if (type === 'WHATSAPP' || type === 'WHATSAPP_QR') return 'WHATSAPP';
  if (type === 'META_MESSENGER') return 'MESSENGER';
  if (type === 'INSTAGRAM_DM') return 'INSTAGRAM';
  if (type === 'TWILIO_SMS') return 'SMS';
  if (type === 'SMTP_EMAIL') return 'EMAIL';
  return null;
}

function integrationTypeFromChannel(type: MessagingChannelType) {
  if (type === 'WHATSAPP') return 'WHATSAPP';
  if (type === 'MESSENGER') return 'META_MESSENGER';
  if (type === 'SMS') return 'TWILIO_SMS';
  if (type === 'EMAIL') return 'SMTP_EMAIL';
  return 'INSTAGRAM_DM';
}

function configForIntegration(integration: { config: Prisma.JsonValue | null }) {
  try {
    return decryptConfig(integration.config);
  } catch {
    return {};
  }
}

function integrationExternalId(type: MessagingChannelType, config: Record<string, any>) {
  if (type === 'WHATSAPP') return String(config.phoneNumberId || '').trim();
  if (type === 'MESSENGER') return String(config.pageId || '').trim();
  return String(config.accountId || '').trim();
}

export function phoneDigits(value?: string | null) {
  return String(value || '').replace(/\D/g, '');
}

export function lastTenDigits(value?: string | null) {
  const digits = phoneDigits(value);
  return digits.length >= 10 ? digits.slice(-10) : '';
}

export function normalizePhoneForCrm(value?: string | null) {
  const digits = phoneDigits(value);
  if (!digits) return '';
  if (digits.startsWith('90') && digits.length >= 12) return `0${digits.slice(2)}`;
  if (digits.startsWith('0')) return digits;
  return digits;
}

export function messagePreview(body?: string | null, kind?: string | null) {
  const value = String(body || '').replace(/\s+/g, ' ').trim() || `[${kind || 'MESAJ'}]`;
  return value.length > 160 ? `${value.slice(0, 157)}...` : value;
}

export async function ensureMessagingChannel(
  type: MessagingChannelType,
  externalId: string
): Promise<MessagingChannel | null> {
  let normalizedExternalId = String(externalId || '').trim();
  const findExisting = (id: string) =>
    id
      ? prisma.messagingChannel.findUnique({
          where: { type_externalId: { type, externalId: id } },
        })
      : Promise.resolve(null);

  const existing = await findExisting(normalizedExternalId);
  if (existing) return existing;

  const integrationType = integrationTypeFromChannel(type);
  const integrations = await prisma.integration.findMany({
    where: { type: integrationType as any, isActive: true },
    orderBy: { createdAt: 'desc' },
  });
  if (integrations.length === 0) return null;

  let selected = null as (typeof integrations)[number] | null;
  let selectedConfig: Record<string, any> = {};
  for (const integration of integrations) {
    const config = configForIntegration(integration);
    if (integrationExternalId(type, config) === normalizedExternalId) {
      selected = integration;
      selectedConfig = config;
      break;
    }
  }
  if (!selected) {
    for (const integration of integrations) {
      const config = configForIntegration(integration);
      if (!integrationExternalId(type, config)) {
        selected = integration;
        selectedConfig = config;
        break;
      }
    }
  }
  if (!selected && integrations.length === 1) {
    const config = configForIntegration(integrations[0]);
    const configuredId = integrationExternalId(type, config);
    if (configuredId) {
      selected = integrations[0];
      selectedConfig = config;
      normalizedExternalId = configuredId;
      const configuredChannel = await findExisting(normalizedExternalId);
      if (configuredChannel) return configuredChannel;
    }
  }
  if (!selected || !normalizedExternalId) return null;

  const fallbackName = MESSAGING_CHANNEL_LABELS[type];
  return prisma.messagingChannel
    .create({
      data: {
        type,
        externalId: normalizedExternalId,
        name: String(selectedConfig.pageName || selected.name || fallbackName),
        phoneNumber:
          type === 'WHATSAPP'
            ? String(selectedConfig.displayPhoneNumber || selectedConfig.phoneNumber || '').trim() || null
            : null,
        integrationId: selected.id,
        defaultCampaignId:
          selectedConfig.campaignId && String(selectedConfig.campaignId).trim()
            ? String(selectedConfig.campaignId)
            : null,
        autoCreateLead: true,
      },
    })
    .catch(async (error) => {
      console.error('[messaging] kanal oluşturulamadı', error);
      return findExisting(normalizedExternalId);
    });
}

type ChannelCredentials = {
  accessToken: string;
  tokens: string[];
  externalId: string;
  config: Record<string, any>;
  integrationId: string | null;
};

export async function resolveChannelCredentials(channel: MessagingChannel): Promise<ChannelCredentials> {
  const integrationType = integrationTypeFromChannel(channel.type);
  const rows = await prisma.integration.findMany({
    where: { type: integrationType as any, isActive: true },
    orderBy: { createdAt: 'desc' },
    select: { id: true, config: true, name: true },
  });
  const linked = channel.integrationId ? rows.find((row) => row.id === channel.integrationId) : null;
  const ordered = linked ? [linked, ...rows.filter((row) => row.id !== linked.id)] : rows;

  const tokens: string[] = [];
  let config: Record<string, any> = {};
  let integrationId: string | null = null;
  for (const row of ordered) {
    const rowConfig = configForIntegration(row);
    const configuredId = integrationExternalId(channel.type, rowConfig);
    if (configuredId && configuredId !== channel.externalId) continue;
    if (!integrationId) {
      integrationId = row.id;
      config = rowConfig;
    }
    const token =
      channel.type === 'WHATSAPP'
        ? String(rowConfig.accessToken || process.env.WHATSAPP_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || '').trim()
        : channel.type === 'MESSENGER'
          ? String(rowConfig.pageAccessToken || rowConfig.accessToken || '').trim()
          : String(rowConfig.accessToken || rowConfig.pageAccessToken || '').trim();
    if (token && !tokens.includes(token)) tokens.push(token);
  }

  if (tokens.length === 0) {
    const envToken =
      channel.type === 'WHATSAPP'
        ? String(process.env.WHATSAPP_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || '').trim()
        : channel.type === 'MESSENGER'
          ? String(process.env.META_PAGE_ACCESS_TOKEN || '').trim()
          : '';
    if (envToken) tokens.push(envToken);
  }

  return {
    accessToken: tokens[0] || '',
    tokens,
    externalId: channel.externalId,
    config,
    integrationId,
  };
}

async function fetchMessengerProfile(
  channel: MessagingChannel,
  senderId: string
): Promise<{ profileName?: string; username?: string; avatarUrl?: string }> {
  if (channel.type === 'WHATSAPP') return {};
  const credentials = await resolveChannelCredentials(channel);
  if (credentials.tokens.length === 0) return {};
  const fields = channel.type === 'INSTAGRAM' ? 'name,username,profile_pic' : 'name,profile_pic';
  for (const accessToken of credentials.tokens) {
    try {
      const profile = await graphRequest<any>({
        path: encodeURIComponent(senderId),
        accessToken,
        params: { fields },
        timeoutMs: 8000,
      });
      if (profile?.name || profile?.username || profile?.profile_pic) {
        return {
          profileName: profile?.name ? String(profile.name) : undefined,
          username: profile?.username ? String(profile.username) : undefined,
          avatarUrl: profile?.profile_pic ? String(profile.profile_pic) : undefined,
        };
      }
    } catch (error) {
      console.warn(
        '[messaging] profil alınamadı',
        channel.type,
        senderId,
        error instanceof Error ? error.message : String(error)
      );
    }
  }
  return {};
}

export async function findPatientByPhone(phone?: string | null) {
  const last10 = lastTenDigits(phone);
  if (!last10) return null;
  return prisma.patient.findFirst({
    where: {
      OR: [
        { phone: { contains: last10 } },
        { mobilePhone: { contains: last10 } },
        { wiredPhone: { contains: last10 } },
      ],
    },
    orderBy: { createdAt: 'asc' },
  });
}

async function findLeadByPhone(phone?: string | null) {
  const last10 = lastTenDigits(phone);
  if (!last10) return null;
  return prisma.lead.findFirst({
    where: { phone: { contains: last10 } },
    orderBy: { createdAt: 'asc' },
  });
}

type ContactResult = { contact: Contact; identityId: string; created: boolean };

async function ensureContactForSender(params: {
  channel: MessagingChannel;
  senderId: string;
  profileName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
}): Promise<ContactResult> {
  const { channel, senderId } = params;
  const existingIdentity = await prisma.contactIdentity.findUnique({
    where: {
      channelType_externalUserId: { channelType: channel.type, externalUserId: senderId },
    },
    include: { contact: true },
  });

  if (existingIdentity) {
    const needsProfile =
      !existingIdentity.profileName ||
      existingIdentity.contact.name.endsWith('Kullanıcısı');
    const fetched =
      needsProfile && !params.profileName && !params.username
        ? await fetchMessengerProfile(channel, senderId)
        : {};
    const profileName = params.profileName || fetched.profileName;
    const username = params.username || fetched.username;
    const avatarUrl = params.avatarUrl || fetched.avatarUrl;
    const updates: Prisma.ContactIdentityUpdateInput = { lastSeenAt: new Date() };
    if (profileName && profileName !== existingIdentity.profileName) {
      updates.profileName = profileName;
    }
    if (username) updates.username = username;
    if (avatarUrl) updates.avatarUrl = avatarUrl;
    await prisma.contactIdentity.update({ where: { id: existingIdentity.id }, data: updates });

    if (profileName && existingIdentity.contact.name.endsWith('Kullanıcısı')) {
      await prisma.contact.update({
        where: { id: existingIdentity.contactId },
        data: { name: profileName },
      });
    }
    return {
      contact: existingIdentity.contact,
      identityId: existingIdentity.id,
      created: false,
    };
  }

  const profile =
    params.profileName || params.username
      ? { profileName: params.profileName || undefined, username: params.username || undefined, avatarUrl: params.avatarUrl || undefined }
      : await fetchMessengerProfile(channel, senderId);

  const phone = channel.type === 'WHATSAPP' ? normalizePhoneForCrm(senderId) : null;
  const patient = phone ? await findPatientByPhone(phone) : null;
  const existingContact = phone
    ? await prisma.contact.findFirst({
        where: { phone: { contains: lastTenDigits(phone) } },
        orderBy: { createdAt: 'asc' },
      })
    : null;

  if (existingContact) {
    const identity = await prisma.contactIdentity.create({
      data: {
        contactId: existingContact.id,
        channelType: channel.type,
        externalUserId: senderId,
        profileName: profile.profileName || null,
        username: profile.username || null,
        avatarUrl: profile.avatarUrl || null,
      },
    });
    if (patient && !existingContact.patientId) {
      await prisma.contact.update({
        where: { id: existingContact.id },
        data: { patientId: patient.id },
      });
    }
    return { contact: existingContact, identityId: identity.id, created: false };
  }

  const fallbackName = `${MESSAGING_CHANNEL_LABELS[channel.type]} Kullanıcısı`;
  const profileLabel = profile.profileName || (profile.username ? `@${profile.username}` : '');
  const contactName =
    profileLabel ||
    (patient ? `${patient.name} ${patient.surname}`.trim() : '') ||
    fallbackName;

  const contact = await prisma.contact.create({
    data: {
      name: contactName,
      phone: phone || null,
      patientId: patient?.id || null,
    },
  });

  const identity = await prisma.contactIdentity.create({
    data: {
      contactId: contact.id,
      channelType: channel.type,
      externalUserId: senderId,
      profileName: profile.profileName || null,
      username: profile.username || null,
      avatarUrl: profile.avatarUrl || null,
    },
  });

  return { contact, identityId: identity.id, created: true };
}

async function ensureLeadForContact(params: {
  contact: Contact;
  channel: MessagingChannel;
  senderId: string;
}): Promise<{ lead: { id: string } | null; created: boolean }> {
  const { contact, channel, senderId } = params;
  if (!channel.autoCreateLead) return { lead: null, created: false };

  if (contact.leadId) {
    const lead = await prisma.lead.findUnique({ where: { id: contact.leadId }, select: { id: true } });
    if (lead) return { lead, created: false };
  }

  if (contact.patientId) {
    const patientLead = await prisma.lead.findFirst({
      where: { patientId: contact.patientId },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    if (patientLead) {
      await prisma.contact.update({ where: { id: contact.id }, data: { leadId: patientLead.id } });
      return { lead: patientLead, created: false };
    }
  }

  const phoneLead = await findLeadByPhone(contact.phone);
  if (phoneLead) {
    await prisma.contact.update({ where: { id: contact.id }, data: { leadId: phoneLead.id } });
    return { lead: phoneLead, created: false };
  }

  const externalId = `inbox:${channel.type}:${senderId}`;
  const existingByExternal = await prisma.lead.findFirst({
    where: { externalId, source: MESSAGING_SOURCE_BY_CHANNEL[channel.type] },
    select: { id: true },
  });
  if (existingByExternal) {
    await prisma.contact.update({ where: { id: contact.id }, data: { leadId: existingByExternal.id } });
    return { lead: existingByExternal, created: false };
  }

  const patient = contact.patientId
    ? await prisma.patient.findUnique({ where: { id: contact.patientId } })
    : null;
  const lead = await prisma.lead.create({
    data: {
      name: patient ? `${patient.name} ${patient.surname}`.trim() : contact.name || 'Mesaj Lead',
      phone: contact.phone || '',
      source: MESSAGING_SOURCE_BY_CHANNEL[channel.type],
      campaignId: channel.defaultCampaignId || null,
      externalId,
      status: 'NEW',
      rawPayload: {
        messagingChannelId: channel.id,
        externalUserId: senderId,
        channelType: channel.type,
      },
    },
  });
  await prisma.contact.update({ where: { id: contact.id }, data: { leadId: lead.id } });
  await recordLeadCreated(lead);
  return { lead, created: true };
}

export type IngestMessageInput = {
  channelType: MessagingChannelType;
  channelExternalId: string;
  senderId: string;
  senderName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  externalId?: string | null;
  direction?: MessageDirection;
  kind?: string | null;
  body?: string | null;
  mediaUrl?: string | null;
  timestamp?: Date | null;
  rawPayload?: unknown;
};

export type IngestResult = {
  conversation: Conversation;
  contact: Contact;
  message: Message;
  lead: { id: string } | null;
  duplicate: boolean;
};

export async function ingestMessage(input: IngestMessageInput): Promise<IngestResult | null> {
  if (!isMessagingEnabled()) return null;

  const externalId = String(input.externalId || '').trim();
  if (externalId) {
    const existing = await prisma.message.findUnique({
      where: { externalId },
      include: { conversation: true },
    });
    if (existing) {
      const contact = await prisma.contact.findUnique({ where: { id: existing.conversation.contactId } });
      if (!contact) return null;
      return {
        conversation: existing.conversation,
        contact,
        message: existing,
        lead: existing.conversation.leadId ? { id: existing.conversation.leadId } : null,
        duplicate: true,
      };
    }
  }

  const channel = await ensureMessagingChannel(input.channelType, input.channelExternalId);
  if (!channel || !channel.isActive) return null;

  const senderId = String(input.senderId || '').trim();
  if (!senderId) return null;

  const contactResult = await ensureContactForSender({
    channel,
    senderId,
    profileName: input.senderName,
    username: input.username,
    avatarUrl: input.avatarUrl,
  });
  let contact = contactResult.contact;

  if (!contact.patientId && contact.phone) {
    const patient = await findPatientByPhone(contact.phone);
    if (patient) {
      contact = await prisma.contact.update({
        where: { id: contact.id },
        data: { patientId: patient.id },
      });
    }
  }

  const leadResult = await ensureLeadForContact({ contact, channel, senderId });
  const direction = input.direction || 'INBOUND';
  const body = String(input.body || '').trim();
  const kind = String(input.kind || 'TEXT');
  const sentAt = input.timestamp && !Number.isNaN(input.timestamp.getTime()) ? input.timestamp : new Date();
  const preview = messagePreview(body, kind);
  const unreadIncrement = direction === 'INBOUND' ? 1 : 0;

  const conversation = await prisma.conversation.upsert({
    where: {
      channelId_externalThreadId: { channelId: channel.id, externalThreadId: senderId },
    },
    create: {
      channelId: channel.id,
      contactId: contact.id,
      externalThreadId: senderId,
      leadId: leadResult.lead?.id || null,
      patientId: contact.patientId || null,
      lastMessageAt: sentAt,
      lastMessagePreview: preview,
      unreadCount: unreadIncrement,
    },
    update: {
      contactId: contact.id,
      lastMessageAt: sentAt,
      lastMessagePreview: preview,
      ...(leadResult.lead ? { leadId: leadResult.lead.id } : {}),
      ...(contact.patientId ? { patientId: contact.patientId } : {}),
      ...(direction === 'INBOUND' ? { unreadCount: { increment: 1 } } : {}),
    },
  });

  const message = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      externalId: externalId || null,
      direction,
      channelType: channel.type,
      kind,
      body: body || null,
      mediaUrl: input.mediaUrl || null,
      status: direction === 'INBOUND' ? 'RECEIVED' : 'SENT',
      sentAt,
      rawPayload: (input.rawPayload as Prisma.InputJsonValue | undefined) ?? undefined,
    },
  });

  if (direction === 'INBOUND') {
    void scheduleDebouncedAutoReply(conversation.id);
    const channelLabel = MESSAGING_CHANNEL_LABELS[channel.type] || channel.type;
    const notifData = { screen: 'chat', conversationId: conversation.id, channelType: channel.type };
    if (conversation.assignedToId) {
      void notifyUsers({
        userIds: [conversation.assignedToId],
        type: 'INBOUND_MESSAGE',
        title: `Yeni ${channelLabel} Mesajı`,
        body: `${contact.name || senderId}: ${preview}`,
        data: notifData,
      });
    } else {
      void notifyRoles({
        roles: ['ADMIN', 'CALL_CENTER', 'SALES'],
        type: 'INBOUND_MESSAGE',
        title: `Yeni ${channelLabel} Mesajı`,
        body: `${contact.name || senderId}: ${preview}`,
        data: notifData,
      });
    }
  }

  return {
    conversation,
    contact,
    message,
    lead: leadResult.lead,
    duplicate: false,
  };
}

export async function updateMessageStatuses(params: {
  externalIds: string[];
  status: MessageStatus;
  error?: string | null;
}) {
  const ids = params.externalIds.map((id) => String(id || '').trim()).filter(Boolean);
  if (ids.length === 0) return 0;
  const result = await prisma.message.updateMany({
    where: { externalId: { in: ids }, direction: 'OUTBOUND' },
    data: { status: params.status, error: params.error || null },
  });
  return result.count;
}

export async function markConversationRead(params: {
  channelType: MessagingChannelType;
  channelExternalId: string;
  externalThreadId: string;
  before?: Date | null;
}) {
  const channel = await prisma.messagingChannel.findUnique({
    where: {
      type_externalId: { type: params.channelType, externalId: String(params.channelExternalId || '').trim() },
    },
    select: { id: true },
  });
  if (!channel) return 0;

  const conversation = await prisma.conversation.findUnique({
    where: {
      channelId_externalThreadId: {
        channelId: channel.id,
        externalThreadId: String(params.externalThreadId || '').trim(),
      },
    },
    select: { id: true },
  });
  if (!conversation) return 0;

  const result = await prisma.message.updateMany({
    where: {
      conversationId: conversation.id,
      direction: 'OUTBOUND',
      status: { not: 'READ' },
      ...(params.before && !Number.isNaN(params.before.getTime()) ? { sentAt: { lte: params.before } } : {}),
    },
    data: { status: 'READ', error: null },
  });
  return result.count;
}

export type WhatsAppTemplatePayload = {
  name: string;
  languageCode?: string;
  bodyParams?: string[];
};

async function postGraphMessage(params: {
  channel: MessagingChannel;
  recipientId: string;
  text: string;
  accessToken: string;
  externalId: string;
  template?: WhatsAppTemplatePayload;
}) {
  const path = `${encodeURIComponent(params.externalId)}/messages`;
  if (params.channel.type === 'WHATSAPP') {
    const body = params.template?.name
      ? {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: phoneDigits(params.recipientId),
          type: 'template',
          template: {
            name: params.template.name,
            language: { code: params.template.languageCode || 'tr' },
            ...(params.template.bodyParams?.length
              ? {
                  components: [
                    {
                      type: 'body',
                      parameters: params.template.bodyParams.map((t) => ({ type: 'text', text: String(t) })),
                    },
                  ],
                }
              : {}),
          },
        }
      : {
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: phoneDigits(params.recipientId),
          type: 'text',
          text: { preview_url: true, body: params.text },
        };
    const response = await graphRequest<any>({
      method: 'POST',
      path,
      accessToken: params.accessToken,
      body,
      timeoutMs: 20000,
    });
    return {
      externalId: response?.messages?.[0]?.id ? String(response.messages[0].id) : null,
      response,
    };
  }

  if (params.channel.type === 'MESSENGER') {
    const response = await graphRequest<any>({
      method: 'POST',
      path,
      accessToken: params.accessToken,
      body: {
        recipient: { id: params.recipientId },
        messaging_type: 'RESPONSE',
        message: { text: params.text },
      },
      timeoutMs: 20000,
    });
    return {
      externalId: response?.message_id ? String(response.message_id) : null,
      response,
    };
  }

  const response = await graphRequest<any>({
    method: 'POST',
    path,
    accessToken: params.accessToken,
    body: {
      recipient: { id: params.recipientId },
      message: { text: params.text },
    },
    timeoutMs: 20000,
  });
  return {
    externalId: response?.message_id ? String(response.message_id) : null,
    response,
  };
}

export async function sendGraphMessage(params: {
  channel: MessagingChannel;
  recipientId: string;
  text: string;
  template?: WhatsAppTemplatePayload;
}) {
  const credentials = await resolveChannelCredentials(params.channel);
  const tokens = credentials.tokens.length
    ? credentials.tokens
    : credentials.accessToken
      ? [credentials.accessToken]
      : [];
  if (tokens.length === 0) {
    const error = new Error('Kanal için erişim tokenı tanımlı değil. Entegrasyon ayarlarını kontrol edin.');
    (error as Error & { statusCode?: number }).statusCode = 400;
    throw error;
  }

  let lastError: unknown = null;
  for (const accessToken of tokens) {
    try {
      return await postGraphMessage({
        channel: params.channel,
        recipientId: params.recipientId,
        text: params.text,
        accessToken,
        externalId: credentials.externalId,
        template: params.template,
      });
    } catch (error) {
      lastError = error;
      const retryable =
        error instanceof GraphApiError && [10, 100, 190, 200].includes(error.code ?? -1);
      if (!retryable) break;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Mesaj gönderilemedi'));
}

export async function syncChannelsFromIntegrations() {
  const integrations = await prisma.integration.findMany({
    where: { isActive: true, type: { in: ['WHATSAPP', 'META_MESSENGER', 'INSTAGRAM_DM'] as any } },
    orderBy: { createdAt: 'desc' },
  });

  const rows: { id: string; type: MessagingChannelType; externalId: string; name: string }[] = [];
  for (const integration of integrations) {
    const type = channelTypeFromIntegration(integration.type);
    if (!type) continue;
    const config = configForIntegration(integration);
    const externalId = integrationExternalId(type, config);
    if (!externalId) continue;

    const existing = await prisma.messagingChannel.findUnique({
      where: { type_externalId: { type, externalId } },
    });
    if (existing) {
      rows.push({ id: existing.id, type, externalId, name: existing.name });
      continue;
    }

    const channel = await prisma.messagingChannel.create({
      data: {
        type,
        externalId,
        name: String(config.pageName || integration.name || MESSAGING_CHANNEL_LABELS[type]),
        phoneNumber:
          type === 'WHATSAPP'
            ? String(config.displayPhoneNumber || config.phoneNumber || '').trim() || null
            : null,
        integrationId: integration.id,
        defaultCampaignId:
          config.campaignId && String(config.campaignId).trim() ? String(config.campaignId) : null,
        autoCreateLead: true,
      },
    });
    rows.push({ id: channel.id, type, externalId, name: channel.name });
  }

  return rows;
}

export function conversationDisplayName(conversation: {
  contact?: { name: string } | null;
  patient?: { name: string; surname: string } | null;
}) {
  if (conversation.patient) {
    return `${conversation.patient.name} ${conversation.patient.surname}`.trim();
  }
  return conversation.contact?.name || 'İsimsiz kişi';
}
