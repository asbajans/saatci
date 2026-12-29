import { Router, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { nextHastaNo } from '../lib/serial';
import { logConversionEvent } from '../lib/tracking';
import {
  findPatientByPhone,
  ingestMessage,
  isMessagingEnabled,
  lastTenDigits,
  syncChannelsFromIntegrations,
} from '../lib/messaging';
import { diagnoseMessaging, refreshMessagingSubscriptions } from '../lib/messagingSetup';
import { dispatchChannelMessage, flushQueuedMessages } from '../services/channelProviders';
import {
  checkBridgeHealth,
  createWaQrChannel,
  disconnectWaQrSession,
  ensureQuickWaQrChannel,
  fetchRecentBridgeMessages,
  getWaQrSessionStatus,
  startOrReconnectWaQrSession,
} from '../services/whatsappQr';
import { assertChannelAccess, getAccessibleChannelIds } from '../lib/channelAccess';
import { getLicenseState } from '../services/oklivaLicense';
import { analyzeConversationWithAi, cancelPendingAutoReply, generateConversationAiReply } from '../services/aiAgent';
import { getAutomationSettings } from '../services/metaHubClient';

const router = Router();

const channelTypeEnum = z.enum(['WHATSAPP', 'MESSENGER', 'INSTAGRAM', 'SMS', 'EMAIL', 'WEBCHAT']);
const providerEnum = z.enum(['META_CLOUD', 'OKLIVA_META_HUB', 'WA_QR_BRIDGE', 'TWILIO_SMS', 'SMTP_EMAIL', 'CUSTOM_WEBHOOK']);
const conversationStatusEnum = z.enum(['OPEN', 'PENDING', 'CLOSED']);
const conversionTypeEnum = z.enum([
  'LEAD_CREATED',
  'LEAD_CONTACTED',
  'APPOINTMENT_BOOKED',
  'CLINIC_VISIT',
  'TREATMENT_APPROVED',
  'SALE',
  'PAYMENT_RECEIVED',
]);

const INTEGRATION_TYPE_BY_CHANNEL: Record<string, string[]> = {
  WHATSAPP: ['WHATSAPP', 'WHATSAPP_QR'],
  MESSENGER: ['META_MESSENGER'],
  INSTAGRAM: ['INSTAGRAM_DM'],
  SMS: ['TWILIO_SMS'],
  EMAIL: ['SMTP_EMAIL'],
  WEBCHAT: ['CUSTOM_WEBHOOK'],
};

const conversationInclude = {
  channel: {
    select: {
      id: true,
      type: true,
      provider: true,
      name: true,
      externalId: true,
      phoneNumber: true,
      sessionId: true,
      sessionStatus: true,
      aiAutoReply: true,
      isActive: true,
      autoCreateLead: true,
    },
  },
  contact: {
    include: {
      identities: true,
    },
  },
  patient: {
    select: { id: true, hastaNo: true, name: true, surname: true, phone: true, tc: true },
  },
  lead: {
    select: {
      id: true,
      name: true,
      phone: true,
      source: true,
      status: true,
      campaignId: true,
    },
  },
  assignedTo: { select: { id: true, name: true, role: true } },
} as const;

const contactSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email().nullable().optional().or(z.literal('')),
  notes: z.string().max(5000).nullable().optional(),
});

const convertPatientSchema = z.object({
  name: z.string().trim().min(2),
  surname: z.string().trim().min(2),
  tc: z.string().trim().min(1),
  phone: z.string().trim().min(5),
  email: z.string().trim().email().optional().or(z.literal('')),
  birthDate: z.string().optional().nullable(),
  gender: z.string().optional().nullable(),
  address: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const channelSchema = z.object({
  type: channelTypeEnum,
  provider: providerEnum.optional(),
  name: z.string().trim().min(2),
  externalId: z.string().trim().min(1),
  phoneNumber: z.string().trim().optional().nullable(),
  sessionId: z.string().trim().optional().nullable(),
  aiAutoReply: z.boolean().optional(),
  aiPrompt: z.string().max(4000).optional().nullable(),
  integrationId: z.string().uuid().optional().nullable(),
  defaultCampaignId: z.string().uuid().optional().nullable(),
  autoCreateLead: z.boolean().optional(),
  accessMode: z.enum(['ALL_STAFF', 'ASSIGNED_ONLY']).optional(),
  isActive: z.boolean().optional(),
});

const channelUpdateSchema = channelSchema.partial();

async function validateChannelIntegration(type: string, integrationId?: string | null) {
  if (!integrationId) return null;
  const integration = await prisma.integration.findUnique({
    where: { id: integrationId },
    select: { id: true, type: true, isActive: true },
  });
  if (!integration) return 'Entegrasyon bulunamadı';
  const allowed = INTEGRATION_TYPE_BY_CHANNEL[type] || [];
  if (!allowed.includes(String(integration.type))) {
    return 'Seçilen entegrasyon kanal türüyle uyuşmuyor';
  }
  return null;
}

async function validateCampaign(campaignId?: string | null) {
  if (!campaignId) return null;
  const campaign = await prisma.campaign.findUnique({ where: { id: campaignId }, select: { id: true } });
  return campaign ? null : 'Kampanya bulunamadı';
}

router.get(
  '/status',
  asyncHandler(async (_req: Request, res: Response) => {
    res.json({ success: true, data: { enabled: isMessagingEnabled() } });
  })
);

router.use((_req: Request, res: Response, next) => {
  if (!isMessagingEnabled()) {
    return res.status(404).json({ success: false, message: 'Mesajlaşma modülü kapalı' });
  }
  next();
});

router.use(authMiddleware);

router.get(
  '/diagnostics',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const data = await diagnoseMessaging();
    res.json({ success: true, data });
  })
);

router.post(
  '/actions/subscribe',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const data = await refreshMessagingSubscriptions();
    res.json({ success: true, data });
  })
);

router.get(
  '/conversations',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const params = z
      .object({
        q: z.string().trim().optional(),
        status: conversationStatusEnum.optional(),
        channelType: channelTypeEnum.optional(),
        channelId: z.string().uuid().optional(),
        unread: z.enum(['0', '1']).optional(),
        page: z.coerce.number().int().min(1).optional(),
        pageSize: z.coerce.number().int().min(1).max(100).optional(),
      })
      .parse(req.query);

    const accessibleIds = await getAccessibleChannelIds(req.user!);
    if (accessibleIds && accessibleIds.length === 0) {
      const page = params.page ?? 1;
      const pageSize = params.pageSize ?? 50;
      return res.json({
        success: true,
        data: [],
        meta: { total: 0, unread: 0, page, pageSize, totalPages: 1 },
      });
    }

    const where: Prisma.ConversationWhereInput = {};
    if (params.status) where.status = params.status;
    if (params.unread === '1') where.unreadCount = { gt: 0 };
    if (params.channelId) {
      if (accessibleIds && !accessibleIds.includes(params.channelId)) {
        const page = params.page ?? 1;
        const pageSize = params.pageSize ?? 50;
        return res.json({
          success: true,
          data: [],
          meta: { total: 0, unread: 0, page, pageSize, totalPages: 1 },
        });
      }
      where.channelId = params.channelId;
    } else {
      if (accessibleIds) where.channelId = { in: accessibleIds };
      if (params.channelType) where.channel = { is: { type: params.channelType } };
    }

    if (params.q) {
      const q = params.q;
      const last10 = lastTenDigits(q);
      const phoneFilter = last10 ? { contains: last10 } : { contains: q };
      where.OR = [
        { contact: { is: { name: { contains: q, mode: 'insensitive' } } } },
        { contact: { is: { phone: phoneFilter } } },
        { patient: { is: { name: { contains: q, mode: 'insensitive' } } } },
        { patient: { is: { surname: { contains: q, mode: 'insensitive' } } } },
        { patient: { is: { hastaNo: { contains: q, mode: 'insensitive' } } } },
        { patient: { is: { phone: phoneFilter } } },
        { lead: { is: { name: { contains: q, mode: 'insensitive' } } } },
        { lead: { is: { phone: phoneFilter } } },
      ];
    }

    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 50;
    const [total, unread, conversations] = await Promise.all([
      prisma.conversation.count({ where }),
      prisma.conversation.count({ where: { ...where, unreadCount: { gt: 0 } } }),
      prisma.conversation.findMany({
        where,
        include: conversationInclude,
        orderBy: [{ lastMessageAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    res.json({
      success: true,
      data: conversations,
      meta: {
        total,
        unread,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(total / pageSize)),
      },
    });
  })
);

router.get(
  '/conversations/:id/messages',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const params = z
      .object({
        before: z.string().optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .parse(req.query);

    const conversation = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      select: { id: true, channelId: true },
    });
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    }
    await assertChannelAccess(req.user!, conversation.channelId);

    const before = params.before ? new Date(params.before) : null;
    const limit = params.limit ?? 100;
    const messages = await prisma.message.findMany({
      where: {
        conversationId: conversation.id,
        ...(before && !Number.isNaN(before.getTime()) ? { sentAt: { lt: before } } : {}),
      },
      orderBy: { sentAt: 'desc' },
      take: limit,
    });

    res.json({ success: true, data: messages.reverse() });
  })
);

router.get(
  '/conversations/:id/context',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const canSeeMedical = ['ADMIN', 'DENTIST'].includes(req.user!.role);
    const conversation = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      include: {
        ...conversationInclude,
        lead: {
          include: {
            campaign: { select: { id: true, name: true, channel: true } },
            appointments: {
              include: { user: { select: { id: true, name: true, role: true } } },
              orderBy: { appointmentDate: 'desc' },
              take: 10,
            },
            visits: {
              select: { id: true, protokolNo: true, status: true, visitDate: true },
              orderBy: { visitDate: 'desc' },
              take: 10,
            },
            notes: {
              include: { createdBy: { select: { id: true, name: true, role: true } } },
              orderBy: { createdAt: 'desc' },
              take: 5,
            },
            statusHistory: {
              orderBy: { createdAt: 'desc' },
              take: 5,
            },
          },
        },
        patient: {
          include: {
            tariff: { select: { id: true, name: true, year: true } },
            dentist: { select: { id: true, name: true } },
            appointments: {
              include: {
                user: { select: { id: true, name: true, role: true } },
                visit: { select: { id: true, protokolNo: true, status: true } },
              },
              orderBy: { appointmentDate: 'desc' },
              take: 10,
            },
            visits: {
              include: {
                appointment: { select: { id: true, randevuNo: true, type: true, appointmentDate: true } },
              },
              orderBy: { visitDate: 'desc' },
              take: 10,
            },
            treatmentPlans: {
              include: {
                items: true,
                invoices: true,
                doctor: { select: { id: true, name: true } },
                createdBy: { select: { id: true, name: true, role: true } },
              },
              orderBy: { createdAt: 'desc' },
              take: 10,
            },
            ...(canSeeMedical ? { medicalRecord: true } : {}),
          },
        },
      },
    });

    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    }
    await assertChannelAccess(req.user!, conversation.channel.id);

    res.json({
      success: true,
      data: {
        conversation: {
          id: conversation.id,
          status: conversation.status,
          unreadCount: conversation.unreadCount,
          lastMessageAt: conversation.lastMessageAt,
          lastMessagePreview: conversation.lastMessagePreview,
          externalThreadId: conversation.externalThreadId,
          aiAutoReply: conversation.aiAutoReply,
          aiPausedUntil: conversation.aiPausedUntil,
          needsHumanAttention: conversation.needsHumanAttention,
          aiHandoffReason: conversation.aiHandoffReason,
          aiSummary: conversation.aiSummary,
          aiSentiment: conversation.aiSentiment,
          aiIntent: conversation.aiIntent,
          aiScore: conversation.aiScore,
          aiAnalyzedAt: conversation.aiAnalyzedAt,
          channel: conversation.channel,
          assignedTo: conversation.assignedTo,
        },
        contact: conversation.contact,
        lead: conversation.lead,
        patient: conversation.patient,
      },
    });
  })
);

router.post(
  '/conversations/:id/read',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      select: { id: true, channelId: true },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    }
    await assertChannelAccess(req.user!, existing.channelId);
    await prisma.conversation.update({
      where: { id: req.params.id },
      data: { unreadCount: 0 },
    });
    res.json({ success: true, data: { read: true } });
  })
);

router.patch(
  '/conversations/:id',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      select: { id: true, channelId: true },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    }
    await assertChannelAccess(req.user!, existing.channelId);
    const data = z
      .object({
        status: conversationStatusEnum.optional(),
        assignedToId: z.string().uuid().nullable().optional(),
        aiAutoReply: z.boolean().nullable().optional(),
        needsHumanAttention: z.boolean().optional(),
        resumeAi: z.boolean().optional(),
      })
      .parse(req.body);

    if (data.assignedToId) {
      const user = await prisma.user.findUnique({ where: { id: data.assignedToId }, select: { id: true } });
      if (!user) return res.status(404).json({ success: false, message: 'Personel bulunamadı' });
    }

    const conversation = await prisma.conversation.update({
      where: { id: req.params.id },
      data: {
        ...(data.status ? { status: data.status } : {}),
        ...(data.assignedToId !== undefined ? { assignedToId: data.assignedToId } : {}),
        ...(data.aiAutoReply !== undefined ? { aiAutoReply: data.aiAutoReply } : {}),
        ...(data.needsHumanAttention !== undefined ? { needsHumanAttention: data.needsHumanAttention } : {}),
        ...(data.resumeAi
          ? {
              aiPausedUntil: null,
              needsHumanAttention: false,
              aiHandoffReason: null,
              aiAutoReply: true,
            }
          : {}),
      },
      include: conversationInclude,
    });
    res.json({ success: true, data: conversation });
  })
);

router.post(
  '/conversations/:id/messages',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z.object({ text: z.string().trim().min(1).max(4000) }).parse(req.body);
    const conversation = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      include: { channel: true, contact: true },
    });
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    }
    await assertChannelAccess(req.user!, conversation.channelId);
    if (!conversation.channel.isActive) {
      return res.status(400).json({ success: false, message: 'Kanal pasif durumda' });
    }

    const outbound = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        channelType: conversation.channel.type,
        kind: 'TEXT',
        body: data.text,
        status: 'QUEUED',
        sentById: req.user!.id,
      },
    });

    try {
      const sent = await dispatchChannelMessage({
        channel: conversation.channel,
        recipientId: conversation.externalThreadId,
        text: data.text,
      });
      const message = await prisma.message.update({
        where: { id: outbound.id },
        data: {
          externalId: sent.externalId,
          status: sent.status,
          error: sent.note || null,
          nextRetryAt: sent.status === 'QUEUED' ? new Date(Date.now() + 20_000) : null,
          rawPayload: (sent.response as Prisma.InputJsonValue | undefined) ?? undefined,
        },
      });
      cancelPendingAutoReply(conversation.id);
      const autoSettings = await getAutomationSettings().catch(() => ({ aiTakeoverHours: 4 }));
      const pauseUntil =
        autoSettings.aiTakeoverHours > 0
          ? new Date(Date.now() + autoSettings.aiTakeoverHours * 3600_000)
          : null;
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          lastMessageAt: new Date(),
          lastMessagePreview: data.text.slice(0, 160),
          needsHumanAttention: false,
          aiHandoffReason: null,
          ...(pauseUntil ? { aiPausedUntil: pauseUntil } : {}),
        },
      });
      return res.status(sent.status === 'QUEUED' ? 202 : 201).json({
        success: true,
        queued: sent.status === 'QUEUED',
        note: sent.note,
        data: message,
      });
    } catch (error) {
      const message = await prisma.message.update({
        where: { id: outbound.id },
        data: {
          status: 'FAILED',
          error: error instanceof Error ? error.message : String(error),
        },
      });
      return res.status(502).json({
        success: false,
        message: message.error || 'Mesaj gönderilemedi',
        data: message,
      });
    }
  })
);

router.patch(
  '/contacts/:id',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = contactSchema.parse(req.body);
    const existing = await prisma.contact.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Kişi bulunamadı' });
    }

    const contact = await prisma.contact.update({
      where: { id: existing.id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.phone !== undefined ? { phone: data.phone || null } : {}),
        ...(data.email !== undefined ? { email: data.email || null } : {}),
        ...(data.notes !== undefined ? { notes: data.notes || null } : {}),
      },
    });

    if (contact.leadId) {
      const lead = await prisma.lead.findUnique({
        where: { id: contact.leadId },
        select: { id: true, phone: true, patientId: true },
      });
      if (lead && !lead.patientId) {
        await prisma.lead.update({
          where: { id: lead.id },
          data: {
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.phone && !lead.phone ? { phone: data.phone } : {}),
          },
        });
      }
    }

    if (!contact.patientId && contact.phone) {
      const patient = await findPatientByPhone(contact.phone);
      if (patient) {
        await prisma.contact.update({ where: { id: contact.id }, data: { patientId: patient.id } });
        await prisma.conversation.updateMany({
          where: { contactId: contact.id },
          data: { patientId: patient.id },
        });
      }
    }

    const refreshed = await prisma.contact.findUnique({
      where: { id: contact.id },
      include: { identities: true },
    });
    res.json({ success: true, data: refreshed });
  })
);

router.post(
  '/conversations/:id/convert-patient',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = convertPatientSchema.parse(req.body);
    const conversation = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      include: { contact: true },
    });
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    }

    if (conversation.patientId || conversation.contact.patientId) {
      return res.status(400).json({
        success: false,
        message: 'Bu görüşme zaten bir hasta kaydına bağlı',
      });
    }

    const existingByTc = await prisma.patient.findUnique({ where: { tc: data.tc } });
    if (existingByTc) {
      return res.status(409).json({
        success: false,
        message: `Bu TC kimlik numarası zaten kayıtlı (${existingByTc.hastaNo})`,
      });
    }

    const existingByPhone = await findPatientByPhone(data.phone);
    if (existingByPhone) {
      await prisma.patient.update({
        where: { id: existingByPhone.id },
        data: {
          ...(data.email ? { email: data.email } : {}),
          ...(data.address ? { address: data.address } : {}),
          ...(data.notes ? { notes: data.notes } : {}),
        },
      });
      await prisma.conversation.updateMany({
        where: { contactId: conversation.contactId },
        data: { patientId: existingByPhone.id },
      });
      await prisma.contact.update({
        where: { id: conversation.contactId },
        data: {
          patientId: existingByPhone.id,
          name: `${existingByPhone.name} ${existingByPhone.surname}`.trim(),
        },
      });
      if (conversation.leadId) {
        await prisma.lead.update({
          where: { id: conversation.leadId },
          data: { patientId: existingByPhone.id },
        });
      }
      return res.json({
        success: true,
        data: { patient: existingByPhone, linkedExisting: true },
      });
    }

    const patient = await prisma.patient.create({
      data: {
        hastaNo: await nextHastaNo(),
        name: data.name,
        surname: data.surname,
        tc: data.tc,
        phone: data.phone,
        email: data.email || null,
        birthDate: data.birthDate ? new Date(data.birthDate) : null,
        gender: data.gender || null,
        address: data.address || null,
        notes: data.notes || null,
      },
    });

    await prisma.conversation.updateMany({
      where: { contactId: conversation.contactId },
      data: { patientId: patient.id },
    });
    await prisma.contact.update({
      where: { id: conversation.contactId },
      data: {
        patientId: patient.id,
        name: `${patient.name} ${patient.surname}`.trim(),
        phone: contactPhone(conversation.contact.phone, data.phone),
        ...(data.email ? { email: data.email } : {}),
      },
    });

    if (conversation.leadId) {
      await prisma.lead.update({
        where: { id: conversation.leadId },
        data: {
          patientId: patient.id,
          ...(data.email ? { email: data.email } : {}),
        },
      });
    }

    return res.status(201).json({
      success: true,
      data: { patient, linkedExisting: false },
    });
  })
);

function contactPhone(existing?: string | null, fallback?: string | null) {
  return existing || fallback || null;
}

router.post(
  '/conversations/:id/conversion',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        type: conversionTypeEnum,
        value: z.coerce.number().min(0).optional(),
        currency: z.string().trim().min(1).max(8).optional(),
        note: z.string().trim().max(1000).optional(),
      })
      .parse(req.body);

    const conversation = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      include: {
        lead: { select: { id: true, campaignId: true, patientId: true } },
        channel: { select: { id: true, type: true, name: true, defaultCampaignId: true } },
      },
    });
    if (!conversation) {
      return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    }

    const event = await logConversionEvent({
      type: data.type,
      leadId: conversation.leadId,
      campaignId: conversation.lead?.campaignId || conversation.channel.defaultCampaignId || null,
      patientId: conversation.patientId,
      value: data.value ?? null,
      currency: data.currency || 'TRY',
      payload: {
        source: 'messaging',
        conversationId: conversation.id,
        contactId: conversation.contactId,
        channelType: conversation.channel.type,
        channelName: conversation.channel.name,
        note: data.note || null,
      },
    });

    let deliveries = await prisma.integrationDelivery.findMany({
      where: { eventId: event.id },
      include: { integration: { select: { id: true, name: true, type: true } } },
    });
    for (let attempt = 0; attempt < 8; attempt += 1) {
      if (!deliveries.some((row) => row.status === 'PENDING')) break;
      await new Promise((resolve) => setTimeout(resolve, 500));
      deliveries = await prisma.integrationDelivery.findMany({
        where: { eventId: event.id },
        include: { integration: { select: { id: true, name: true, type: true } } },
      });
    }

    res.status(201).json({ success: true, data: { event, deliveries } });
  })
);

router.get(
  '/channels',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const accessibleIds = await getAccessibleChannelIds(req.user!);
    if (accessibleIds && accessibleIds.length === 0) {
      return res.json({ success: true, data: [] });
    }

    const channels = await prisma.messagingChannel.findMany({
      where: accessibleIds ? { id: { in: accessibleIds } } : undefined,
      include: {
        integration: { select: { id: true, name: true, type: true, isActive: true } },
        defaultCampaign: { select: { id: true, name: true } },
        assignments: {
          include: { user: { select: { id: true, name: true, email: true, role: true } } },
          orderBy: { createdAt: 'asc' },
        },
        _count: { select: { conversations: true } },
      },
      orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
    });

    const unreadGroups = await prisma.conversation.groupBy({
      by: ['channelId'],
      where: {
        unreadCount: { gt: 0 },
        ...(accessibleIds ? { channelId: { in: accessibleIds } } : {}),
      },
      _count: { _all: true },
      _sum: { unreadCount: true },
    });
    const unreadMap = new Map(
      unreadGroups.map((g) => [
        g.channelId,
        {
          unreadConversations: g._count._all,
          unreadMessages: g._sum.unreadCount || 0,
        },
      ])
    );

    const data = channels.map((ch) => ({
      ...ch,
      unreadConversations: unreadMap.get(ch.id)?.unreadConversations || 0,
      unreadMessages: unreadMap.get(ch.id)?.unreadMessages || 0,
    }));

    res.json({ success: true, data });
  })
);

router.put(
  '/channels/:id/assignments',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        userIds: z.array(z.string().uuid()),
        accessMode: z.enum(['ASSIGNED_ONLY', 'ALL_STAFF']).optional(),
      })
      .parse(req.body || {});

    const existing = await prisma.messagingChannel.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Kanal bulunamadı' });
    }

    const uniqueUserIds = Array.from(new Set(body.userIds));
    if (uniqueUserIds.length > 0) {
      const foundCount = await prisma.user.count({ where: { id: { in: uniqueUserIds } } });
      if (foundCount !== uniqueUserIds.length) {
        return res.status(400).json({ success: false, message: 'Seçilen personellerden biri bulunamadı' });
      }
    }

    const nextAccessMode = body.accessMode ?? 'ASSIGNED_ONLY';

    const updated = await prisma.$transaction(async (tx) => {
      await tx.messagingChannelAssignment.deleteMany({ where: { channelId: existing.id } });
      if (uniqueUserIds.length > 0) {
        await tx.messagingChannelAssignment.createMany({
          data: uniqueUserIds.map((userId) => ({
            channelId: existing.id,
            userId,
            canReply: true,
          })),
        });
      }
      return tx.messagingChannel.update({
        where: { id: existing.id },
        data: { accessMode: nextAccessMode },
        include: {
          integration: { select: { id: true, name: true, type: true, isActive: true } },
          defaultCampaign: { select: { id: true, name: true } },
          assignments: {
            include: { user: { select: { id: true, name: true, email: true, role: true } } },
            orderBy: { createdAt: 'asc' },
          },
          _count: { select: { conversations: true } },
        },
      });
    });

    res.json({ success: true, data: updated });
  })
);

async function assertWaQrLineQuota() {
  const lic = await getLicenseState();
  const limit = lic.quotas.whatsappSessionsLimit;
  if (limit === null || limit === undefined) return;
  const existingCount = await prisma.messagingChannel.count({
    where: { provider: 'WA_QR_BRIDGE' },
  });
  if (existingCount >= limit) {
    const err = new Error(
      `Okliva Hub lisans limitinize ulaştınız: en fazla ${limit} adet QR WhatsApp hattı ekleyebilirsiniz. Hat sayısını Okliva Hub lisans panelinden güncelleyebilirsiniz.`
    );
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
}

router.post(
  '/channels',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = channelSchema.parse(req.body);
    if (data.provider === 'WA_QR_BRIDGE') {
      await assertWaQrLineQuota();
    }
    const integrationError = await validateChannelIntegration(data.type, data.integrationId);
    if (integrationError) return res.status(400).json({ success: false, message: integrationError });
    const campaignError = await validateCampaign(data.defaultCampaignId);
    if (campaignError) return res.status(400).json({ success: false, message: campaignError });

    try {
      const channel = await prisma.messagingChannel.create({
        data: {
          type: data.type,
          provider: data.provider || (data.type === 'SMS' ? 'TWILIO_SMS' : data.type === 'EMAIL' ? 'SMTP_EMAIL' : 'META_CLOUD'),
          name: data.name,
          externalId: data.externalId,
          phoneNumber: data.phoneNumber || null,
          sessionId: data.sessionId || (data.provider === 'WA_QR_BRIDGE' ? data.externalId : null),
          aiAutoReply: data.aiAutoReply ?? false,
          aiPrompt: data.aiPrompt || null,
          integrationId: data.integrationId || null,
          defaultCampaignId: data.defaultCampaignId || null,
          autoCreateLead: data.autoCreateLead ?? true,
          accessMode: data.accessMode || 'ALL_STAFF',
          isActive: data.isActive ?? true,
        },
      });
      res.status(201).json({ success: true, data: channel });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return res.status(409).json({
          success: false,
          message: 'Bu kanal türü ve harici kimlik zaten kayıtlı',
        });
      }
      throw error;
    }
  })
);

router.patch(
  '/channels/:id',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = channelUpdateSchema.parse(req.body);
    const existing = await prisma.messagingChannel.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Kanal bulunamadı' });
    }
    const nextType = data.type || existing.type;
    const integrationError = await validateChannelIntegration(
      nextType,
      data.integrationId !== undefined ? data.integrationId : existing.integrationId
    );
    if (integrationError) return res.status(400).json({ success: false, message: integrationError });
    const campaignError = await validateCampaign(
      data.defaultCampaignId !== undefined ? data.defaultCampaignId : existing.defaultCampaignId
    );
    if (campaignError) return res.status(400).json({ success: false, message: campaignError });

    try {
      const channel = await prisma.messagingChannel.update({
        where: { id: existing.id },
        data: {
          ...(data.type ? { type: data.type } : {}),
          ...(data.provider ? { provider: data.provider } : {}),
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.externalId !== undefined ? { externalId: data.externalId } : {}),
          ...(data.phoneNumber !== undefined ? { phoneNumber: data.phoneNumber || null } : {}),
          ...(data.sessionId !== undefined ? { sessionId: data.sessionId || null } : {}),
          ...(data.aiAutoReply !== undefined ? { aiAutoReply: data.aiAutoReply } : {}),
          ...(data.aiPrompt !== undefined ? { aiPrompt: data.aiPrompt || null } : {}),
          ...(data.integrationId !== undefined ? { integrationId: data.integrationId } : {}),
          ...(data.defaultCampaignId !== undefined
            ? { defaultCampaignId: data.defaultCampaignId }
            : {}),
          ...(data.autoCreateLead !== undefined ? { autoCreateLead: data.autoCreateLead } : {}),
          ...(data.accessMode !== undefined ? { accessMode: data.accessMode } : {}),
          ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
        },
      });
      res.json({ success: true, data: channel });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return res.status(409).json({
          success: false,
          message: 'Bu kanal türü ve harici kimlik zaten kayıtlı',
        });
      }
      throw error;
    }
  })
);

router.delete(
  '/channels/:id',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const channel = await prisma.messagingChannel.findUnique({ where: { id: req.params.id } });
    if (!channel) {
      return res.status(404).json({ success: false, message: 'Kanal bulunamadı' });
    }
    const conversationCount = await prisma.conversation.count({
      where: { channelId: req.params.id },
    });
    if (conversationCount > 0) {
      return res.status(400).json({
        success: false,
        message: 'Konuşmaları olan kanal silinemez. Kanalı pasif duruma getirin.',
      });
    }
    if (channel.provider === 'WA_QR_BRIDGE') {
      await disconnectWaQrSession(channel.id, true).catch(() => {});
    }
    await prisma.messagingChannel.delete({ where: { id: req.params.id } });
    res.json({ success: true, data: { deleted: true } });
  })
);

router.post(
  '/channels/sync',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const channels = await syncChannelsFromIntegrations();
    res.json({ success: true, data: channels });
  })
);

// Multi-QR WhatsApp line creation (ADMIN only)
router.post(
  '/whatsapp-qr/lines',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        name: z.string().trim().min(2).max(120),
        phoneNumber: z.string().trim().max(40).optional().nullable(),
        userIds: z.array(z.string().uuid()).optional(),
        accessMode: z.enum(['ASSIGNED_ONLY', 'ALL_STAFF']).optional(),
        autoConnect: z.boolean().optional(),
      })
      .parse(req.body || {});

    await assertWaQrLineQuota();

    const created = await createWaQrChannel({
      name: body.name,
      phoneNumber: body.phoneNumber || null,
      accessMode: body.accessMode || 'ASSIGNED_ONLY',
    });

    const uniqueUserIds = Array.from(new Set(body.userIds || []));
    if (uniqueUserIds.length > 0) {
      await prisma.messagingChannelAssignment.createMany({
        data: uniqueUserIds.map((userId) => ({
          channelId: created.id,
          userId,
          canReply: true,
        })),
        skipDuplicates: true,
      });
    }

    let session = null;
    if (body.autoConnect !== false) {
      session = await startOrReconnectWaQrSession({ channelId: created.id });
    }

    const fullChannel = await prisma.messagingChannel.findUnique({
      where: { id: created.id },
      include: {
        assignments: {
          include: { user: { select: { id: true, name: true, email: true, role: true } } },
          orderBy: { createdAt: 'asc' },
        },
        _count: { select: { conversations: true } },
      },
    });

    res.status(201).json({ success: true, data: { channel: fullChannel, session } });
  })
);

// One-click WhatsApp QR (ADMIN only — strictly separated from WhatsApp Cloud API automation)
router.get(
  '/whatsapp-qr/quick-status',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const session = await getWaQrSessionStatus();
    res.json({ success: true, data: session });
  })
);

router.post(
  '/whatsapp-qr/quick-connect',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const session = await startOrReconnectWaQrSession({ forceReset: Boolean(req.body?.forceReset) });
    res.json({ success: true, data: session });
  })
);

router.post(
  '/whatsapp-qr/quick-disconnect',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    await disconnectWaQrSession();
    res.json({ success: true, data: { disconnected: true } });
  })
);

router.post(
  '/whatsapp-qr/quick-sync',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const channel = await ensureQuickWaQrChannel();
    const limit = Math.min(150, Math.max(20, Number(req.body?.limit || 80)));
    const pulled = await fetchRecentBridgeMessages(channel, limit);
    let imported = 0;
    let duplicates = 0;
    for (const item of pulled) {
      const result = await ingestMessage({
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
      });
      if (result) {
        if (result.duplicate) duplicates += 1;
        else imported += 1;
      }
    }
    await prisma.messagingChannel.update({ where: { id: channel.id }, data: { lastSyncAt: new Date() } });
    const flushed = await flushQueuedMessages(channel.id);
    res.json({ success: true, data: { pulled: pulled.length, imported, duplicates, flushed } });
  })
);

// WhatsApp QR Bridge session management (Evolution API — ADMIN only)
router.get(
  '/whatsapp-qr/health',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const health = await checkBridgeHealth();
    res.json({ success: true, data: health });
  })
);

router.post(
  '/channels/:id/qr/connect',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const forceReset = Boolean(req.body?.forceReset);
    const session = await startOrReconnectWaQrSession({
      channelId: req.params.id,
      forceReset,
    });
    res.json({ success: true, data: session });
  })
);

router.get(
  '/channels/:id/qr/status',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const session = await getWaQrSessionStatus(req.params.id);
    res.json({ success: true, data: session });
  })
);

router.post(
  '/channels/:id/qr/disconnect',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    await disconnectWaQrSession(req.params.id);
    res.json({ success: true, data: { disconnected: true } });
  })
);

router.post(
  '/channels/:id/qr/sync',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const channel = await prisma.messagingChannel.findUnique({ where: { id: req.params.id } });
    if (!channel) return res.status(404).json({ success: false, message: 'Kanal bulunamadı' });

    const limit = Math.min(200, Math.max(20, Number(req.body?.limit || 100)));
    const pulled = await fetchRecentBridgeMessages(channel, limit);
    let imported = 0;
    let duplicates = 0;

    for (const item of pulled) {
      const result = await ingestMessage({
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
      });
      if (result) {
        if (result.duplicate) duplicates += 1;
        else imported += 1;
      }
    }

    await prisma.messagingChannel.update({
      where: { id: channel.id },
      data: { lastSyncAt: new Date() },
    });

    const flushed = await flushQueuedMessages(channel.id);
    res.json({
      success: true,
      data: { pulled: pulled.length, imported, duplicates, flushed },
    });
  })
);

router.post(
  '/outbox/flush',
  roleGuard('ADMIN', 'CALL_CENTER'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const channelId = req.body?.channelId ? String(req.body.channelId) : undefined;
    const result = await flushQueuedMessages(channelId);
    res.json({ success: true, data: result });
  })
);

// AI Assistant endpoints for conversations
router.post(
  '/conversations/:id/ai-reply',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      select: { id: true, channelId: true },
    });
    if (!existing) return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    await assertChannelAccess(req.user!, existing.channelId);
    const sendNow = Boolean(req.body?.sendNow);
    const result = await generateConversationAiReply({
      conversationId: req.params.id,
      sendNow,
      userId: req.user?.id || null,
    });
    res.json({ success: true, data: result });
  })
);

router.post(
  '/conversations/:id/ai-analyze',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const existing = await prisma.conversation.findUnique({
      where: { id: req.params.id },
      select: { id: true, channelId: true },
    });
    if (!existing) return res.status(404).json({ success: false, message: 'Görüşme bulunamadı' });
    await assertChannelAccess(req.user!, existing.channelId);
    const analysis = await analyzeConversationWithAi(req.params.id);
    res.json({ success: true, data: analysis });
  })
);

export default router;
