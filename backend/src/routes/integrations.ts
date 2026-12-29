import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { Prisma, TrackingStatus } from '@prisma/client';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard } from '../middleware/auth';
import {
  getWhatsAppTemplateSettings,
  saveWhatsAppTemplateSettings,
  sendDirectWhatsAppMessage,
} from '../services/whatsappMessaging';
import { prisma } from '../lib/prisma';
import { decryptConfig, encryptConfig, mergeSecrets, redactConfig } from '../lib/secrets';
import { syncMetaCampaigns, syncMetaLeads } from '../lib/meta';
import {
  buildMetaOAuthUrl,
  connectMetaAssets,
  diagnoseMeta,
  exchangeMetaCode,
  metaOAuthSettings,
  signMetaOAuthState,
  verifyMetaOAuthState,
} from '../lib/metaConnect';
import { refreshMessagingSubscriptions } from '../lib/messagingSetup';

const MESSAGING_INTEGRATION_TYPES = ['META_MESSENGER', 'INSTAGRAM_DM', 'WHATSAPP'];

const router = Router();

const integrationTypeEnum = z.enum([
  'META_PIXEL',
  'META_CAPI',
  'META_LEAD_ADS',
  'META_MESSENGER',
  'INSTAGRAM_DM',
  'WHATSAPP',
  'WHATSAPP_QR',
  'TWILIO_SMS',
  'SMTP_EMAIL',
  'PBX_ASTERISK',
  'PBX_TWILIO',
  'PBX_ZADARMA',
  'AI_PROVIDER',
  'OKLIVA_LICENSE',
  'GOOGLE_ADS',
  'GA4',
  'TIKTOK_PIXEL',
  'CUSTOM_WEBHOOK',
]);

const integrationSchema = z.object({
  name: z.string().min(2),
  type: integrationTypeEnum,
  isActive: z.boolean().optional(),
  config: z.record(z.any()).optional(),
});

const REQUIRED_FIELDS: Record<string, string[]> = {
  META_CAPI: ['pixelId', 'accessToken'],
  META_PIXEL: ['pixelId'],
  META_LEAD_ADS: ['pageId', 'pageAccessToken'],
  META_MESSENGER: ['pageId', 'pageAccessToken'],
  INSTAGRAM_DM: ['accountId', 'accessToken'],
  WHATSAPP: ['phoneNumberId', 'accessToken'],
  WHATSAPP_QR: ['baseUrl'],
  TWILIO_SMS: ['accountSid', 'authToken', 'fromNumber'],
  SMTP_EMAIL: ['host', 'user', 'pass'],
  PBX_ASTERISK: ['host', 'username', 'secret'],
  PBX_TWILIO: ['accountSid', 'authToken'],
  PBX_ZADARMA: ['apiKey', 'secret'],
  AI_PROVIDER: ['provider', 'apiKey'],
  OKLIVA_LICENSE: ['clientKey'],
  GOOGLE_ADS: ['customerId', 'conversionActionId'],
  GA4: ['measurementId', 'apiSecret'],
  TIKTOK_PIXEL: ['pixelId', 'accessToken'],
  CUSTOM_WEBHOOK: ['url'],
};

function validateConfig(type: string, config: Record<string, any>) {
  const required = REQUIRED_FIELDS[type] || [];
  return required.filter((key) => !String(config[key] || '').trim());
}

function serializeIntegration(integration: {
  id: string;
  name: string;
  type: string;
  isActive: boolean;
  config: Prisma.JsonValue | null;
  lastEventAt: Date | null;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
  _count?: { deliveries: number };
}) {
  return {
    ...integration,
    config: redactConfig(decryptConfig(integration.config)),
  };
}

function adminRedirect(params: Record<string, string>) {
  const publicUrl = (process.env.PUBLIC_APP_URL || `http://localhost:${process.env.PORT || 3001}`).replace(/\/+$/, '');
  const query = new URLSearchParams(params);
  return `${publicUrl}/integrations?${query.toString()}`;
}

router.get(
  '/meta/oauth/callback',
  asyncHandler(async (req: Request, res: Response) => {
    const error = String(req.query.error_description || req.query.error || '');
    if (error) {
      return res.redirect(adminRedirect({ meta: 'error', message: error }));
    }

    const state = verifyMetaOAuthState(String(req.query.state || ''));
    if (!state) {
      return res.redirect(adminRedirect({ meta: 'error', message: 'OAuth doğrulama anahtarı geçersiz' }));
    }

    const user = await prisma.user.findUnique({ where: { id: state.userId } });
    if (!user || user.role !== 'ADMIN') {
      return res.redirect(adminRedirect({ meta: 'error', message: 'Bu işlem için yönetici yetkisi gerekli' }));
    }

    const code = String(req.query.code || '');
    if (!code) {
      return res.redirect(adminRedirect({ meta: 'error', message: 'Meta yetkilendirme kodu alınamadı' }));
    }

    try {
      const accessToken = await exchangeMetaCode(code);
      const result = await connectMetaAssets({
        accessToken,
        userId: user.id,
        namePrefix: 'Meta',
      });
      const message = `${result.pages.length} sayfa ve ${result.pixels.length} pixel bağlandı`;
      return res.redirect(adminRedirect({ meta: 'connected', message }));
    } catch (err) {
      return res.redirect(
        adminRedirect({ meta: 'error', message: err instanceof Error ? err.message : String(err) })
      );
    }
  })
);

router.use(authMiddleware);

router.get(
  '/whatsapp-templates',
  asyncHandler(async (_req: Request, res: Response) => {
    const settings = await getWhatsAppTemplateSettings();
    res.json({ success: true, data: settings });
  })
);

router.use(roleGuard('ADMIN'));

const waCategoryConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    dailyQuota: z.coerce.number().int().min(0).max(1000000).optional(),
    monthlyQuota: z.coerce.number().int().min(0).max(10000000).optional(),
    metaTemplateName: z.string().max(200).optional(),
    metaTemplateLang: z.string().max(20).optional(),
    allowOutside24h: z.boolean().optional(),
  })
  .optional();

router.put(
  '/whatsapp-templates',
  asyncHandler(async (req: Request, res: Response) => {
    const body = z
      .object({
        waReminderEnabled: z.boolean().optional(),
        waReminderHoursBefore: z.coerce.number().int().min(1).max(168).optional(),
        waReminderSecondEnabled: z.boolean().optional(),
        waReminderSecondHours: z.coerce.number().int().min(1).max(72).optional(),
        waClinicName: z.string().max(150).nullable().optional(),
        waClinicAddress: z.string().max(500).nullable().optional(),
        waClinicPhone: z.string().max(60).nullable().optional(),
        waTemplateReminder: z.string().max(3000).nullable().optional(),
        waTemplateAppointment: z.string().max(3000).nullable().optional(),
        waTemplateTreatmentPlan: z.string().max(3000).nullable().optional(),
        waDefaultApiChannelId: z.string().uuid().nullable().optional(),
        waApiCategoriesConfig: z
          .object({
            UTILITY: waCategoryConfigSchema,
            AUTHENTICATION: waCategoryConfigSchema,
            MARKETING: waCategoryConfigSchema,
          })
          .optional(),
      })
      .parse(req.body || {});
    const updated = await saveWhatsAppTemplateSettings(body);
    res.json({ success: true, data: updated });
  })
);

router.post(
  '/whatsapp-templates/test',
  asyncHandler(async (req: Request, res: Response) => {
    const body = z
      .object({
        phone: z.string().min(7),
        text: z.string().min(1).max(4000),
        channelId: z.string().uuid().optional().nullable(),
        category: z.enum(['UTILITY', 'AUTHENTICATION', 'MARKETING']).optional(),
      })
      .parse(req.body || {});
    const result = await sendDirectWhatsAppMessage({
      phone: body.phone,
      text: body.text,
      contactName: 'Test Alıcısı',
      sentById: (req as Request & { user?: { id: string } }).user?.id || null,
      channelId: body.channelId || null,
      category: body.category || 'UTILITY',
    });
    res.json({ success: true, data: result });
  })
);

router.get(
  '/meta/oauth/url',
  asyncHandler(async (req: Request, res: Response) => {
    const userId = (req as Request & { user?: { id: string } }).user?.id;
    if (!userId) return res.status(401).json({ success: false, message: 'Oturum gerekli' });
    const settings = metaOAuthSettings();
    if (!settings.configured) {
      return res.status(400).json({
        success: false,
        message: 'META_APP_ID ve META_APP_SECRET tanımlanmadan otomatik bağlantı başlatılamaz',
      });
    }
    const state = signMetaOAuthState(userId);
    res.json({
      success: true,
      data: {
        url: buildMetaOAuthUrl(state),
        redirectUri: settings.redirectUri,
        scopes: settings.scopes,
      },
    });
  })
);

router.post(
  '/meta/auto-setup',
  asyncHandler(async (req: Request, res: Response) => {
    const data = z
      .object({
        accessToken: z.string().optional(),
        pageId: z.string().optional(),
        adAccountId: z.string().optional(),
        pixelId: z.string().optional(),
        namePrefix: z.string().optional(),
      })
      .parse(req.body);

    let accessToken = data.accessToken?.trim();
    if (!accessToken) {
      const leadAds = await prisma.integration.findFirst({
        where: { type: 'META_LEAD_ADS' as any, isActive: true },
        orderBy: { createdAt: 'desc' },
      });
      const config = leadAds ? decryptConfig(leadAds.config) : {};
      accessToken = String(
        config.pageAccessToken || process.env.META_PAGE_ACCESS_TOKEN || process.env.META_ACCESS_TOKEN || ''
      );
    }

    if (!accessToken) {
      return res.status(400).json({
        success: false,
        message: 'Meta erişim tokenı gerekli (Page Access Token veya sistem kullanıcı tokenı)',
      });
    }

    const result = await connectMetaAssets({
      accessToken,
      pageId: data.pageId,
      adAccountId: data.adAccountId,
      pixelId: data.pixelId,
      userId: (req as Request & { user?: { id: string } }).user?.id,
      namePrefix: data.namePrefix,
    });

    res.json({ success: true, data: result });
  })
);

router.get(
  '/meta/diagnostics',
  asyncHandler(async (_req: Request, res: Response) => {
    const result = await diagnoseMeta();
    res.json({ success: true, data: result });
  })
);

router.get(
  '/',
  asyncHandler(async (_req: Request, res: Response) => {
    const integrations = await prisma.integration.findMany({
      include: { _count: { select: { deliveries: true } } },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });
    res.json({ success: true, data: integrations.map(serializeIntegration) });
  })
);

router.post(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const data = integrationSchema.parse(req.body);
    const config = data.config || {};
    const missing = validateConfig(data.type, config);
    if (missing.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Eksik alanlar: ${missing.join(', ')}`,
      });
    }
    const integration = await prisma.integration.create({
      data: {
        name: data.name.trim(),
        type: data.type,
        isActive: data.isActive ?? true,
        config: encryptConfig(config),
      },
    });
    let warnings: string[] = [];
    if (MESSAGING_INTEGRATION_TYPES.includes(integration.type)) {
      const setup = await refreshMessagingSubscriptions();
      warnings = setup.warnings;
    }
    res.status(201).json({ success: true, data: serializeIntegration(integration), warnings });
  })
);

router.patch(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    const data = z
      .object({
        name: z.string().min(2).optional(),
        isActive: z.boolean().optional(),
        config: z.record(z.any()).optional(),
      })
      .parse(req.body);

    const existing = await prisma.integration.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Entegrasyon bulunamadı' });
    }

    const nextConfig = data.config
      ? mergeSecrets(decryptConfig(existing.config), data.config)
      : decryptConfig(existing.config);
    const missing = validateConfig(existing.type, nextConfig);
    if (missing.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Eksik alanlar: ${missing.join(', ')}`,
      });
    }

    const integration = await prisma.integration.update({
      where: { id: existing.id },
      data: {
        name: data.name?.trim(),
        isActive: data.isActive,
        ...(data.config ? { config: encryptConfig(nextConfig) } : {}),
      },
    });
    let warnings: string[] = [];
    if (MESSAGING_INTEGRATION_TYPES.includes(integration.type)) {
      const setup = await refreshMessagingSubscriptions();
      warnings = setup.warnings;
    }
    res.json({ success: true, data: serializeIntegration(integration), warnings });
  })
);

router.delete(
  '/:id',
  asyncHandler(async (req: Request, res: Response) => {
    await prisma.integration.delete({ where: { id: req.params.id } });
    res.json({ success: true, data: { deleted: true } });
  })
);

router.post(
  '/:id/test',
  asyncHandler(async (req: Request, res: Response) => {
    const integration = await prisma.integration.findUnique({ where: { id: req.params.id } });
    if (!integration) {
      return res.status(404).json({ success: false, message: 'Entegrasyon bulunamadı' });
    }
    const config = decryptConfig(integration.config);
    const missing = validateConfig(integration.type, config);
    if (missing.length > 0) {
      return res.status(400).json({ success: false, message: `Eksik alanlar: ${missing.join(', ')}` });
    }
    if (integration.type === 'GOOGLE_ADS' && !config.webhookUrl) {
      return res.json({
        success: true,
        data: {
          ok: true,
          message:
            'Temel alanlar dolu. Google Ads OAuth/webhook adresi tanımlanmadığı için olaylar gclid ile kaydedilir ve CSV olarak dışa aktarılabilir.',
        },
      });
    }
    if (integration.type === 'META_LEAD_ADS' || integration.type === 'META_MESSENGER') {
      const verifyToken = process.env.META_VERIFY_TOKEN;
      return res.json({
        success: true,
        data: {
          ok: true,
          message: verifyToken
            ? 'Alanlar dolu. Meta webhook doğrulama adresi hazır.'
            : 'Alanlar dolu ancak META_VERIFY_TOKEN ortam değişkeni tanımlanmalı.',
        },
      });
    }
    return res.json({ success: true, data: { ok: true, message: 'Yapılandırma alanları doğrulandı.' } });
  })
);

router.post(
  '/meta/sync-campaigns',
  roleGuard('ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = z
      .object({
        accessToken: z.string().optional(),
        adAccountId: z.string().optional(),
        pageId: z.string().optional(),
      })
      .parse(req.body);

    const leadAds = await prisma.integration.findFirst({
      where: { type: 'META_LEAD_ADS' as any, isActive: true },
      orderBy: { createdAt: 'desc' },
    });
    const config = leadAds ? decryptConfig(leadAds.config) : {};

    const accessToken =
      data.accessToken ||
      config.adsAccessToken ||
      process.env.META_ACCESS_TOKEN ||
      config.pageAccessToken ||
      process.env.META_PAGE_ACCESS_TOKEN;

    const adAccountId =
      data.adAccountId ||
      config.adAccountId ||
      process.env.META_AD_ACCOUNT_ID;

    if (!accessToken) {
      return res.status(400).json({
        success: false,
        message:
          'Meta erişim tokenı gerekli (ads_read yetkili kullanıcı/sistem tokenı veya entegrasyon kaydı)',
      });
    }

    const result = await syncMetaCampaigns({ accessToken, adAccountId });
    res.json({ success: true, data: result });
  })
);

router.post(
  '/meta/sync-leads',
  roleGuard('ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = z
      .object({
        accessToken: z.string().optional(),
        adAccountId: z.string().optional(),
        pageId: z.string().optional(),
      })
      .parse(req.body);

    const leadAds = await prisma.integration.findFirst({
      where: { type: 'META_LEAD_ADS' as any, isActive: true },
      orderBy: { createdAt: 'desc' },
    });
    const config = leadAds ? decryptConfig(leadAds.config) : {};

    const accessToken =
      data.accessToken ||
      config.pageAccessToken ||
      process.env.META_PAGE_ACCESS_TOKEN ||
      process.env.META_ACCESS_TOKEN;

    const pageId = data.pageId || config.pageId || process.env.META_PAGE_ID;
    const adAccountId = data.adAccountId || config.adAccountId || process.env.META_AD_ACCOUNT_ID;

    if (!accessToken) {
      return res.status(400).json({
        success: false,
        message: 'Meta sayfa erişim tokenı gerekli (META_PAGE_ACCESS_TOKEN veya entegrasyon kaydı)',
      });
    }

    const result = await syncMetaLeads({ accessToken, pageId, adAccountId });
    res.json({ success: true, data: result });
  })
);

router.get(
  '/events',
  asyncHandler(async (req: Request, res: Response) => {
    const where: Prisma.ConversionEventWhereInput = {};
    if (req.query.type) where.type = String(req.query.type) as any;
    if (req.query.leadId) where.leadId = String(req.query.leadId);
    if (req.query.campaignId) where.campaignId = String(req.query.campaignId);
    if (req.query.from || req.query.to) {
      where.createdAt = {
        ...(req.query.from ? { gte: new Date(String(req.query.from)) } : {}),
        ...(req.query.to ? { lte: new Date(String(req.query.to)) } : {}),
      };
    }
    if (req.query.deliveryStatus) {
      where.deliveries = { some: { status: String(req.query.deliveryStatus) as TrackingStatus } };
    }

    const events = await prisma.conversionEvent.findMany({
      where,
      include: {
        lead: { select: { id: true, name: true, phone: true, source: true } },
        campaign: { select: { id: true, name: true, channel: true, platform: true } },
        deliveries: {
          include: {
            integration: { select: { id: true, name: true, type: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(req.query.limit) || 200, 1000),
    });
    res.json({ success: true, data: events });
  })
);

router.get(
  '/conversion-summary',
  asyncHandler(async (req: Request, res: Response) => {
    const from = req.query.from ? new Date(String(req.query.from)) : new Date(Date.now() - 30 * 86400000);
    const to = req.query.to ? new Date(String(req.query.to)) : new Date();

    const [campaigns, histories, events, integrations] = await Promise.all([
      prisma.campaign.findMany({
        include: { _count: { select: { leads: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.leadStatusHistory.findMany({
        where: { createdAt: { gte: from, lte: to } },
        select: { campaignId: true, toStatus: true, createdAt: true },
      }),
      prisma.conversionEvent.findMany({
        where: { createdAt: { gte: from, lte: to } },
        select: {
          id: true,
          type: true,
          campaignId: true,
          createdAt: true,
          deliveries: { select: { status: true } },
        },
      }),
      prisma.integration.findMany({
        select: {
          id: true,
          name: true,
          type: true,
          isActive: true,
          lastEventAt: true,
          lastError: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);

    const byCampaign = campaigns.map((campaign) => {
      const campaignHistories = histories.filter((row) => row.campaignId === campaign.id);
      const stages: Record<string, number> = {};
      for (const row of campaignHistories) {
        stages[row.toStatus] = (stages[row.toStatus] || 0) + 1;
      }
      const campaignEvents = events.filter((row) => row.campaignId === campaign.id);
      return {
        id: campaign.id,
        name: campaign.name,
        channel: campaign.channel,
        platform: campaign.platform,
        isActive: campaign.isActive,
        leads: campaign._count.leads,
        stages,
        conversions: campaignEvents.length,
        sent: campaignEvents.reduce(
          (sum, event) => sum + event.deliveries.filter((d) => d.status === 'SENT').length,
          0
        ),
        failed: campaignEvents.reduce(
          (sum, event) => sum + event.deliveries.filter((d) => d.status === 'FAILED').length,
          0
        ),
      };
    });

    const byType: Record<string, number> = {};
    for (const event of events) {
      byType[event.type] = (byType[event.type] || 0) + 1;
    }

    const deliveryCounts = { PENDING: 0, SENT: 0, FAILED: 0, SKIPPED: 0 };
    for (const event of events) {
      for (const delivery of event.deliveries) {
        deliveryCounts[delivery.status] += 1;
      }
    }

    res.json({
      success: true,
      data: {
        range: { from: from.toISOString(), to: to.toISOString() },
        totals: {
          events: events.length,
          integrations: integrations.length,
          activeIntegrations: integrations.filter((i) => i.isActive).length,
          deliveries: deliveryCounts,
        },
        byType,
        byCampaign,
        integrations,
      },
    });
  })
);

router.get(
  '/inbound-events',
  asyncHandler(async (req: Request, res: Response) => {
    const where: Prisma.InboundEventWhereInput = {};
    if (req.query.type) where.type = String(req.query.type);
    if (req.query.status) where.status = String(req.query.status);
    const events = await prisma.inboundEvent.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(req.query.limit) || 200, 1000),
    });
    res.json({ success: true, data: events });
  })
);

router.get(
  '/google-ads.csv',
  asyncHandler(async (req: Request, res: Response) => {
    const from = req.query.from ? new Date(String(req.query.from)) : undefined;
    const to = req.query.to ? new Date(String(req.query.to)) : undefined;
    const events = await prisma.conversionEvent.findMany({
      where: {
        lead: { gclid: { not: null } },
        ...(from || to
          ? { createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } }
          : {}),
      },
      include: {
        lead: { select: { gclid: true } },
        campaign: { select: { name: true, externalId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 5000,
    });

    const rows = [
      ['Event Time', 'Google Click ID', 'Conversion Name', 'Value', 'Currency', 'Campaign'],
      ...events.map((event) => [
        event.createdAt.toISOString(),
        event.lead?.gclid || '',
        event.type,
        String(event.value ?? ''),
        event.currency,
        event.campaign?.name || '',
      ]),
    ];
    const csv = rows
      .map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="google-ads-donusumler.csv"');
    res.send(`\uFEFF${csv}`);
  })
);

export default router;
