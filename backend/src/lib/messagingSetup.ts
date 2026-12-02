import { IntegrationType } from '@prisma/client';
import { prisma } from './prisma';
import { decryptConfig } from './secrets';
import { isMessagingEnabled } from './messaging';
import {
  debugMetaToken,
  getInstagramAccountSubscription,
  getMetaAppSubscriptions,
  getMetaPageSubscription,
  getWhatsAppWabaSubscription,
  metaOAuthSettings,
  registerMessagingWebhookObjects,
  subscribeInstagramAccount,
  subscribeMetaPage,
  subscribeMetaPageFields,
  subscribeWhatsAppWaba,
} from './metaConnect';

export type MessagingSetupAction = {
  key: string;
  label: string;
  ok: boolean;
  detail?: string;
};

const MESSAGING_INTEGRATION_TYPES = [
  IntegrationType.META_MESSENGER,
  IntegrationType.INSTAGRAM_DM,
  IntegrationType.WHATSAPP,
];

function readConfig(config: unknown): Record<string, any> {
  try {
    const parsed = decryptConfig(config as any);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function text(value: unknown) {
  return String(value ?? '').trim();
}

function credential(config: Record<string, any>, keys: string[]) {
  for (const key of keys) {
    const value = text(config[key]);
    if (value) return value;
  }
  return '';
}

function fieldNames(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((row) => (typeof row === 'string' ? row : text((row as any)?.name)))
      .filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((row) => row.trim())
      .filter(Boolean);
  }
  return [];
}

function subscriptionHasApp(rows: any[], appId: string) {
  if (!appId) return false;
  return rows.some((row) => {
    const id = text(row?.app_id || row?.id);
    return id === appId;
  });
}

export async function refreshMessagingSubscriptions() {
  const settings = metaOAuthSettings();
  const actions: MessagingSetupAction[] = [];
  const warnings: string[] = [];

  const appRegistered = await registerMessagingWebhookObjects();
  for (const subscription of appRegistered.subscriptions) {
    const label =
      subscription.object === 'page'
        ? 'Page webhook (messages)'
        : subscription.object === 'instagram'
          ? 'Instagram webhook'
          : subscription.object === 'whatsapp_business_account'
            ? 'WhatsApp webhook'
            : `${subscription.object} webhook`;
    const names = fieldNames(subscription.fields);
    const hasMessages = names.includes('messages');
    const ok = subscription.ok && hasMessages;
    actions.push({
      key: `app_${subscription.object}`,
      label,
      ok,
      detail: ok
        ? subscription.fields
        : subscription.ok
          ? `Abonelik kuruldu ancak messages alanı yok: ${subscription.fields || '-'}`
          : subscription.error,
    });
    if (!ok) {
      warnings.push(
        `${label}: ${
          subscription.ok
            ? `messages alanı abone edilemedi (${subscription.fields || '-'})`
            : subscription.error || 'abonelik kurulamadı'
        }`
      );
    }
  }

  const integrations = await prisma.integration.findMany({
    where: { type: { in: MESSAGING_INTEGRATION_TYPES }, isActive: true },
    orderBy: { createdAt: 'desc' },
  });

  for (const integration of integrations) {
    const config = readConfig(integration.config);
    if (integration.type === IntegrationType.META_MESSENGER) {
      const pageId = text(config.pageId);
      const token = credential(config, ['pageAccessToken', 'accessToken']);
      const label = `${integration.name} sayfa aboneliği`;
      if (!pageId || !token) {
        actions.push({ key: `page_${integration.id}`, label, ok: false, detail: 'pageId veya token eksik' });
        warnings.push(`${label}: pageId veya token eksik`);
        continue;
      }
      try {
        await subscribeMetaPage(pageId, token);
        let rows = await getMetaPageSubscription(pageId, token);
        let pageApp = rows.find((row) => text(row?.app_id || row?.id) === settings.appId);
        let subscribedFields = fieldNames(pageApp?.subscribed_fields);
        let hasMessages = subscribedFields.includes('messages');
        let retryError = '';
        if (!hasMessages) {
          try {
            await subscribeMetaPageFields(pageId, token, 'messages,leadgen');
            rows = await getMetaPageSubscription(pageId, token);
            pageApp = rows.find((row) => text(row?.app_id || row?.id) === settings.appId);
            subscribedFields = fieldNames(pageApp?.subscribed_fields);
            hasMessages = subscribedFields.includes('messages');
          } catch (error) {
            retryError = error instanceof Error ? error.message : String(error);
          }
        }
        actions.push({
          key: `page_${integration.id}`,
          label,
          ok: hasMessages,
          detail: hasMessages
            ? `Sayfa ${pageId} · messages abone`
            : `Sayfa ${pageId} abone ancak messages alanı yok (${subscribedFields.join(', ') || '-'})${
                retryError ? ` · messages aboneliği: ${retryError}` : ''
              }`,
        });
        if (!hasMessages) {
          warnings.push(
            `${label}: sayfa aboneliğinde messages alanı yok (${subscribedFields.join(', ') || '-'})${
              retryError ? `; messages aboneliği: ${retryError}` : ''
            }`
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        actions.push({ key: `page_${integration.id}`, label, ok: false, detail: message });
        warnings.push(`${label}: ${message}`);
      }
      continue;
    }

    if (integration.type === IntegrationType.INSTAGRAM_DM) {
      const accountId = text(config.accountId);
      const token = credential(config, ['pageAccessToken', 'accessToken']);
      const label = `${integration.name} Instagram aboneliği`;
      if (!accountId || !token) {
        actions.push({ key: `instagram_${integration.id}`, label, ok: false, detail: 'accountId veya token eksik' });
        warnings.push(`${label}: accountId veya token eksik`);
        continue;
      }
      try {
        await subscribeInstagramAccount(accountId, token);
        const rows = await getInstagramAccountSubscription(accountId, token);
        const igApp = rows.find((row) => text(row?.app_id || row?.id) === settings.appId);
        const subscribedFields = fieldNames(igApp?.subscribed_fields);
        const hasMessages = subscribedFields.length === 0 || subscribedFields.includes('messages');
        const ok = Boolean(igApp) && hasMessages;
        actions.push({
          key: `instagram_${integration.id}`,
          label,
          ok,
          detail: igApp
            ? `Hesap ${accountId}${
                subscribedFields.length ? ` · ${subscribedFields.join(', ')}` : ' · app abone'
              }`
            : `Hesap ${accountId} · app aboneliği görünmüyor`,
        });
        if (!ok) {
          warnings.push(
            igApp
              ? `${label}: messages alanı abone değil (${subscribedFields.join(', ') || '-'})`
              : `${label}: app hesaba abone görünmüyor`
          );
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        actions.push({ key: `instagram_${integration.id}`, label, ok: false, detail: message });
        warnings.push(`${label}: ${message}`);
      }
      continue;
    }

    if (integration.type === IntegrationType.WHATSAPP) {
      const wabaId = text(config.wabaId);
      const token = credential(config, ['accessToken']);
      const label = `${integration.name} WhatsApp WABA aboneliği`;
      if (!wabaId || !token) {
        actions.push({ key: `whatsapp_${integration.id}`, label, ok: false, detail: 'wabaId veya token eksik' });
        warnings.push(`${label}: wabaId veya token eksik`);
        continue;
      }
      try {
        await subscribeWhatsAppWaba(wabaId, token);
        actions.push({ key: `whatsapp_${integration.id}`, label, ok: true, detail: `WABA ${wabaId}` });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        actions.push({ key: `whatsapp_${integration.id}`, label, ok: false, detail: message });
        warnings.push(`${label}: ${message}`);
      }
    }
  }

  return {
    ok: warnings.length === 0,
    app: {
      callbackUrl: appRegistered.callbackUrl,
      subscriptions: appRegistered.subscriptions,
    },
    actions,
    warnings,
  };
}

export async function diagnoseMessaging() {
  const settings = metaOAuthSettings();
  const checks: {
    key: string;
    label: string;
    ok: boolean;
    level: 'error' | 'warning' | 'info';
    detail?: string;
  }[] = [];

  const enabled = isMessagingEnabled();
  checks.push({
    key: 'module',
    label: 'Mesajlaşma modülü',
    ok: enabled,
    level: enabled ? 'info' : 'error',
    detail: enabled ? 'Açık' : 'Kapalı (MESSAGING_MODULE_ENABLED=true olmalı)',
  });

  checks.push({
    key: 'app',
    label: 'Meta uygulaması',
    ok: settings.configured,
    level: settings.configured ? 'info' : 'error',
    detail: settings.configured
      ? `App ID: ${settings.appId} · Callback: ${settings.publicUrl}/api/webhooks/meta`
      : 'META_APP_ID veya META_APP_SECRET eksik',
  });

  if (!settings.configured) {
    return {
      enabled,
      app: {
        configured: false,
        callbackUrl: `${settings.publicUrl}/api/webhooks/meta`,
      },
      checks,
      integrations: [],
      channels: [],
      appSubscriptions: [],
      inboundEvents: [],
      lastInbound: null,
    };
  }

  let appSubscriptions: any[] = [];
  try {
    appSubscriptions = await getMetaAppSubscriptions();
    const expected = ['page', 'instagram', 'whatsapp_business_account'];
    for (const object of expected) {
      const subscription = appSubscriptions.find((row) => text(row?.object) === object);
      const names = fieldNames(subscription?.fields);
      const callback = text(subscription?.callback_url);
      const callbackOk = callback === `${settings.publicUrl}/api/webhooks/meta`;
      const active = subscription?.active !== false;
      const ok = Boolean(subscription) && names.includes('messages') && callbackOk && active;
      checks.push({
        key: `app_subscription_${object}`,
        label: `App aboneliği: ${object}`,
        ok,
        level: ok ? 'info' : 'error',
        detail: subscription
          ? `Alanlar: ${names.join(', ') || '-'} · Callback: ${callback || '-'}${
              callbackOk ? '' : ' (PUBLIC_APP_URL ile eşleşmiyor)'
            }${active ? '' : ' · Abonelik pasif'}`
          : 'Abonelik yok',
      });
    }
  } catch (error) {
    checks.push({
      key: 'app_subscriptions',
      label: 'App abonelikleri okunamadı',
      ok: false,
      level: 'error',
      detail: error instanceof Error ? error.message : String(error),
    });
  }

  const integrations = await prisma.integration.findMany({
    where: { type: { in: MESSAGING_INTEGRATION_TYPES } },
    orderBy: { createdAt: 'desc' },
  });

  for (const integration of integrations) {
    const config = readConfig(integration.config);
    let missing: string[] = [];
    if (integration.type === IntegrationType.META_MESSENGER) {
      missing = ['pageId', 'pageAccessToken'].filter((key) => !text(config[key]));
    } else if (integration.type === IntegrationType.INSTAGRAM_DM) {
      missing = ['accountId', 'accessToken'].filter((key) => !text(config[key]));
    } else if (integration.type === IntegrationType.WHATSAPP) {
      missing = ['phoneNumberId', 'wabaId', 'accessToken'].filter((key) => !text(config[key]));
    }
    checks.push({
      key: `integration_${integration.id}`,
      label: `${integration.name} (${integration.type})`,
      ok: integration.isActive && missing.length === 0,
      level: integration.isActive && missing.length === 0 ? 'info' : 'error',
      detail: integration.isActive
        ? missing.length
          ? `Eksik alanlar: ${missing.join(', ')}`
          : 'Aktif ve yapılandırılmış'
        : 'Pasif',
    });
  }

  for (const type of MESSAGING_INTEGRATION_TYPES) {
    if (!integrations.some((row) => row.type === type && row.isActive)) {
      checks.push({
        key: `missing_integration_${type}`,
        label: `${type} entegrasyonu`,
        ok: false,
        level: 'error',
        detail: 'Aktif entegrasyon yok',
      });
    }
  }

  const channels = await prisma.messagingChannel.findMany({
    include: {
      integration: { select: { id: true, name: true, type: true, isActive: true } },
      _count: { select: { conversations: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  for (const channel of channels) {
    const ok = channel.isActive && (!channel.integration || channel.integration.isActive);
    checks.push({
      key: `channel_${channel.id}`,
      label: `Kanal: ${channel.name}`,
      ok,
      level: ok ? 'info' : 'warning',
      detail: `${channel.type} · ${channel.externalId} · ${channel._count.conversations} sohbet${
        channel.integration ? ` · Entegrasyon: ${channel.integration.name}` : ' · Entegrasyon bağlı değil'
      }`,
    });
  }
  if (channels.length === 0) {
    checks.push({
      key: 'channels',
      label: 'Mesaj kanalları',
      ok: false,
      level: 'warning',
      detail: 'Kanal yok; entegrasyon aktifse ilk gelen mesajda otomatik oluşturulur',
    });
  }

  for (const integration of integrations.filter((row) => row.isActive)) {
    const config = readConfig(integration.config);
    const token = credential(config, ['pageAccessToken', 'accessToken']);
    if (token) {
      const tokenInfo = await debugMetaToken(token);
      const scopes = Array.isArray(tokenInfo.scopes) ? tokenInfo.scopes : [];
      if (!tokenInfo.is_valid) {
        checks.push({
          key: `token_valid_${integration.id}`,
          label: `${integration.name} token durumu`,
          ok: false,
          level: 'error',
          detail: 'Token geçersiz veya süresi dolmuş',
        });
      } else if (scopes.length > 0) {
        const required =
          integration.type === IntegrationType.META_MESSENGER
            ? ['pages_messaging']
            : integration.type === IntegrationType.INSTAGRAM_DM
              ? ['instagram_basic', 'instagram_manage_messages']
              : [];
        const missingScopes = required.filter((scope) => !scopes.includes(scope));
        checks.push({
          key: `token_scopes_${integration.id}`,
          label: `${integration.name} token izinleri`,
          ok: missingScopes.length === 0,
          level: missingScopes.length === 0 ? 'info' : 'error',
          detail:
            missingScopes.length > 0
              ? `Eksik izinler: ${missingScopes.join(', ')}`
              : `Gerekli izinler mevcut: ${required.join(', ')}`,
        });
      }
    }
    try {
      if (integration.type === IntegrationType.META_MESSENGER) {
        const pageId = text(config.pageId);
        const token = credential(config, ['pageAccessToken', 'accessToken']);
        if (!pageId || !token) continue;
        const rows = await getMetaPageSubscription(pageId, token);
        const pageApp = rows.find((row) => text(row?.app_id || row?.id) === settings.appId);
        const subscribedFields = fieldNames(pageApp?.subscribed_fields);
        const hasMessages = subscribedFields.includes('messages');
        const ok = Boolean(pageApp) && hasMessages;
        checks.push({
          key: `live_page_${integration.id}`,
          label: `${integration.name} sayfa-app bağlantısı`,
          ok,
          level: ok ? 'info' : 'error',
          detail: pageApp
            ? hasMessages
              ? `App ${settings.appId} sayfaya bağlı · messages abone`
              : `App ${settings.appId} sayfaya bağlı ancak messages yok: ${
                  subscribedFields.join(', ') || '-'
                }`
            : `App ${settings.appId} sayfaya bağlı değil`,
        });
      } else if (integration.type === IntegrationType.INSTAGRAM_DM) {
        const accountId = text(config.accountId);
        const token = credential(config, ['pageAccessToken', 'accessToken']);
        if (!accountId || !token) continue;
        const rows = await getInstagramAccountSubscription(accountId, token);
        const igApp = rows.find((row) => text(row?.app_id || row?.id) === settings.appId);
        const subscribedFields = fieldNames(igApp?.subscribed_fields);
        const hasMessages = subscribedFields.length === 0 || subscribedFields.includes('messages');
        const ok = Boolean(igApp) && hasMessages;
        checks.push({
          key: `live_instagram_${integration.id}`,
          label: `${integration.name} Instagram-app bağlantısı`,
          ok,
          level: ok ? 'info' : 'error',
          detail: igApp
            ? subscribedFields.length
              ? `App ${settings.appId} hesaba bağlı · ${subscribedFields.join(', ')}${
                  hasMessages ? '' : ' · messages yok'
                }`
              : `App ${settings.appId} hesaba bağlı`
            : `App ${settings.appId} hesaba bağlı değil`,
        });
      } else if (integration.type === IntegrationType.WHATSAPP) {
        const wabaId = text(config.wabaId);
        const token = credential(config, ['accessToken']);
        if (!wabaId || !token) continue;
        const rows = await getWhatsAppWabaSubscription(wabaId, token);
        const ok = subscriptionHasApp(rows, settings.appId);
        checks.push({
          key: `live_whatsapp_${integration.id}`,
          label: `${integration.name} WABA-app bağlantısı`,
          ok,
          level: ok ? 'info' : 'error',
          detail: ok ? `App ${settings.appId} WABA'ya bağlı` : `App ${settings.appId} WABA'ya bağlı değil`,
        });
      }
    } catch (error) {
      checks.push({
        key: `live_subscription_${integration.id}`,
        label: `${integration.name} canlı abonelik kontrolü`,
        ok: false,
        level: 'warning',
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const inboundEvents = await prisma.inboundEvent.findMany({
    where: {
      type: { in: ['WHATSAPP', 'META_MESSENGER', 'INSTAGRAM_DM', 'META_PAGE', 'META_UNKNOWN', 'META_SIGNATURE'] },
    },
    orderBy: { createdAt: 'desc' },
    take: 10,
    select: { id: true, type: true, status: true, error: true, createdAt: true, externalId: true },
  });
  const processedEvents = inboundEvents.filter((row) => row.status === 'PROCESSED').length;
  const ignoredEvents = inboundEvents.filter((row) => row.status === 'IGNORED').length;
  const failedEvents = inboundEvents.filter((row) => row.status === 'FAILED').length;
  const latestError = inboundEvents.find((row) => row.status === 'FAILED' && row.error)?.error;
  checks.push({
    key: 'inbound_events',
    label: 'Son mesaj olayları',
    ok: processedEvents > 0,
    level: processedEvents > 0 ? 'info' : inboundEvents.length > 0 ? 'error' : 'warning',
    detail:
      inboundEvents.length > 0
        ? `${processedEvents} işlendi · ${ignoredEvents} yok sayıldı · ${failedEvents} hata${
            latestError ? ` · Son hata: ${latestError}` : ''
          }`
        : 'Hiç mesaj olayı yok; webhook Meta tarafından gönderilmiyor olabilir',
  });

  const activeTypes = new Set(integrations.filter((row) => row.isActive).map((row) => row.type));
  for (const [type, label] of [
    ['META_MESSENGER', 'Messenger'],
    ['INSTAGRAM_DM', 'Instagram'],
    ['WHATSAPP', 'WhatsApp'],
  ] as const) {
    if (!activeTypes.has(type as IntegrationType)) continue;
    const last = await prisma.inboundEvent.findFirst({
      where: { type },
      orderBy: { createdAt: 'desc' },
      select: { status: true, error: true, createdAt: true },
    });
    const ok = last?.status === 'PROCESSED';
    checks.push({
      key: `inbound_${type}`,
      label: `${label} son gelen olay`,
      ok,
      level: ok ? 'info' : last ? 'error' : 'warning',
      detail: last
        ? `${last.status} · ${last.createdAt.toISOString()}${last.error ? ` · ${last.error}` : ''}`
        : 'Hiç olay yok; Meta bu kanal için webhook göndermiyor',
    });
  }

  const lastInbound = await prisma.message.findFirst({
    where: { direction: 'INBOUND' },
    orderBy: { sentAt: 'desc' },
    select: { sentAt: true, channelType: true },
  });
  checks.push({
    key: 'last_inbound',
    label: 'Son gelen mesaj',
    ok: Boolean(lastInbound),
    level: lastInbound ? 'info' : 'warning',
    detail: lastInbound
      ? `${lastInbound.channelType} · ${lastInbound.sentAt.toISOString()}`
      : 'Henüz gelen mesaj kaydedilmedi',
  });

  return {
    enabled,
    app: {
      configured: settings.configured,
      appId: settings.appId,
      callbackUrl: `${settings.publicUrl}/api/webhooks/meta`,
      verifyTokenConfigured: Boolean(process.env.META_VERIFY_TOKEN),
      verifyTokenIsDefault: settings.verifyToken === 'saatci_verify_token_change_me',
    },
    checks,
    integrations: integrations.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      isActive: row.isActive,
      lastEventAt: row.lastEventAt,
      lastError: row.lastError,
    })),
    channels: channels.map((row) => ({
      id: row.id,
      name: row.name,
      type: row.type,
      externalId: row.externalId,
      isActive: row.isActive,
      integrationId: row.integrationId,
      integrationName: row.integration?.name || null,
      conversations: row._count.conversations,
    })),
    appSubscriptions: appSubscriptions.map((row) => ({
      object: row?.object,
      callbackUrl: row?.callback_url,
      active: row?.active,
      fields: fieldNames(row?.fields),
    })),
    inboundEvents,
    lastInbound,
  };
}
