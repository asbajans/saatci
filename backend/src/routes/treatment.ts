import { Router, Request, Response } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { changePatientLeadStatuses } from '../lib/tracking';
import { notifyRoles } from '../services/pushNotifications';
import { buildTreatmentPlanWhatsAppText, sendTreatmentPlanWhatsApp } from '../services/whatsappMessaging';
import { z } from 'zod';

const router = Router();

const planItemSchema = z.object({
  toothNo: z.string().optional(),
  serviceId: z.string().uuid().optional(),
  tariffItemId: z.string().uuid().optional(),
  code: z.string().optional(),
  treatment: z.string().min(1),
  price: z.string(),
  quantity: z.number().min(1).default(1),
  vatRate: z.coerce.number().min(0).max(100).optional(),
  discount: z.coerce.number().min(0).optional(),
  total: z.coerce.number().min(0).optional(),
  stepOrder: z.number().min(1).default(1),
});

const treatmentPlanSchema = z.object({
  patientId: z.string().uuid(),
  doctorId: z.string().optional(),
  tariffId: z.string().uuid().optional().nullable(),
  totalPrice: z.string(),
  discount: z.string().optional(),
  subtotal: z.string().optional(),
  vatAmount: z.string().optional(),
  grandTotal: z.string().optional(),
  currency: z.string().optional(),
  notes: z.string().optional(),
  paymentPlan: z.record(z.any()).optional(),
  channel: z.string().optional(),
  campaignId: z.string().uuid().optional().nullable(),
  items: z.array(planItemSchema),
});

const treatmentPlanUpdateSchema = z.object({
  doctorId: z.string().optional().nullable(),
  tariffId: z.string().uuid().optional().nullable(),
  totalPrice: z.string().optional(),
  discount: z.string().optional(),
  subtotal: z.string().optional().nullable(),
  vatAmount: z.string().optional(),
  grandTotal: z.string().optional().nullable(),
  currency: z.string().optional(),
  notes: z.string().optional().nullable(),
  paymentPlan: z.record(z.any()).optional().nullable(),
  channel: z.string().optional(),
  campaignId: z.string().uuid().optional().nullable(),
  items: z.array(planItemSchema).optional(),
});

const statusEnum = z.enum(['DRAFT', 'APPROVED', 'IN_PROGRESS', 'COMPLETED']);

const includeRelations = {
  patient: {
    select: {
      id: true,
      hastaNo: true,
      name: true,
      surname: true,
      phone: true,
      tc: true,
      email: true,
    },
  },
  createdBy: { select: { id: true, name: true, role: true } },
  doctor: { select: { id: true, name: true, role: true } },
  tariff: { select: { id: true, name: true, year: true } },
  campaign: { select: { id: true, name: true, channel: true } },
  items: {
    include: {
      completedBy: { select: { id: true, name: true, role: true } },
      service: { select: { id: true, name: true, category: true, visualType: true, isFavorite: true } },
    },
    orderBy: { stepOrder: 'asc' as const },
  },
  invoices: true,
} as const;

async function resolveChannel(patientId: string, channel?: string, campaignId?: string | null) {
  const lead = await prisma.lead.findFirst({
    where: { patientId },
    orderBy: { createdAt: 'asc' },
    select: { source: true, campaignId: true },
  });
  return {
    channel: channel || lead?.source || 'Bilinmiyor',
    campaignId: campaignId ?? lead?.campaignId ?? null,
  };
}

router.use(authMiddleware);

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const where: Record<string, unknown> = {};
    if (req.query.patientId) where.patientId = req.query.patientId as string;
    if (req.query.status) where.status = req.query.status as string;
    if (req.query.channel) where.channel = req.query.channel as string;
    if (req.query.campaignId) where.campaignId = req.query.campaignId as string;
    if (req.query.createdById) where.createdById = req.query.createdById as string;
    if (req.query.doctorId) where.doctorId = req.query.doctorId as string;

    const plans = await prisma.treatmentPlan.findMany({
      where,
      include: includeRelations,
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: plans });
  })
);

router.get(
  '/patient/:patientId',
  asyncHandler(async (req: Request, res: Response) => {
    const plans = await prisma.treatmentPlan.findMany({
      where: { patientId: req.params.patientId },
      include: includeRelations,
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: plans });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const plan = await prisma.treatmentPlan.findUnique({
      where: { id: req.params.id },
      include: includeRelations,
    });
    if (!plan) {
      return res.status(404).json({ success: false, message: 'Tedavi planÄ± bulunamadÄ±' });
    }
    // Doctors can only access plans assigned to them (or created by them)
    if (req.user!.role === 'DENTIST') {
      const isAssigned = plan.doctorId && plan.doctorId === req.user!.id;
      const isCreator = plan.createdById === req.user!.id;
      if (!isAssigned && !isCreator) {
        return res.status(403).json({ success: false, message: 'Bu tedavi planÄ±na eriÅŸim izniniz yok' });
      }
    }
    res.json({ success: true, data: plan });
  })
);

router.post(
  '/',
  roleGuard('ADMIN', 'SALES', 'DENTIST', 'BANKO'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = treatmentPlanSchema.parse(req.body);
    const resolved = await resolveChannel(data.patientId, data.channel, data.campaignId);
    const plan = await prisma.treatmentPlan.create({
      data: {
        patientId: data.patientId,
        createdById: req.user!.id,
        doctorId: data.doctorId || null,
        totalPrice: parseFloat(data.totalPrice),
        discount: data.discount ? parseFloat(data.discount) : 0,
        subtotal: data.subtotal ? parseFloat(data.subtotal) : undefined,
        vatAmount: data.vatAmount ? parseFloat(data.vatAmount) : 0,
        grandTotal: data.grandTotal ? parseFloat(data.grandTotal) : undefined,
        currency: data.currency || 'TRY',
        notes: data.notes,
        tariffId: data.tariffId || null,
        paymentPlan: data.paymentPlan ?? undefined,
        channel: resolved.channel,
        campaignId: resolved.campaignId,
        items: {
          create: data.items.map((item) => {
            const price = parseFloat(item.price);
            const discount = item.discount ?? 0;
            return {
              toothNo: item.toothNo,
              serviceId: item.serviceId || undefined,
              tariffItemId: item.tariffItemId || undefined,
              code: item.code,
              treatment: item.treatment,
              price,
              quantity: item.quantity,
              vatRate: item.vatRate ?? 0,
              discount,
              total: item.total ?? Math.max(0, price * item.quantity - discount),
              stepOrder: item.stepOrder,
            };
          }),
        },
      },
      include: includeRelations,
    });
    res.status(201).json({ success: true, data: plan });
  })
);

router.patch(
  '/:id',
  roleGuard('ADMIN', 'SALES', 'DENTIST', 'BANKO'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = treatmentPlanUpdateSchema.parse(req.body);
    const existing = await prisma.treatmentPlan.findUnique({
      where: { id: req.params.id },
      select: { id: true, patientId: true, status: true },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Tedavi planı bulunamadı' });
    }
    if (existing.status !== 'DRAFT') {
      return res.status(400).json({ success: false, message: 'Sadece taslak planlar düzenlenebilir' });
    }

    const resolved =
      data.channel !== undefined || data.campaignId !== undefined
        ? await resolveChannel(existing.patientId, data.channel, data.campaignId)
        : null;

    const plan = await prisma.$transaction(async (tx) => {
      if (data.items) {
        await tx.treatmentItem.deleteMany({ where: { planId: existing.id } });
      }
      return tx.treatmentPlan.update({
        where: { id: existing.id },
        data: {
          ...(data.doctorId !== undefined ? { doctorId: data.doctorId || null } : {}),
          ...(data.totalPrice !== undefined ? { totalPrice: parseFloat(data.totalPrice) } : {}),
          ...(data.discount !== undefined ? { discount: parseFloat(data.discount) } : {}),
          ...(data.subtotal !== undefined
            ? { subtotal: data.subtotal ? parseFloat(data.subtotal) : null }
            : {}),
          ...(data.vatAmount !== undefined ? { vatAmount: parseFloat(data.vatAmount) } : {}),
          ...(data.grandTotal !== undefined
            ? { grandTotal: data.grandTotal ? parseFloat(data.grandTotal) : null }
            : {}),
          ...(data.currency !== undefined ? { currency: data.currency } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
          ...(data.tariffId !== undefined ? { tariffId: data.tariffId || null } : {}),
          ...(data.paymentPlan ? { paymentPlan: data.paymentPlan } : {}),
          ...(resolved ? { channel: resolved.channel, campaignId: resolved.campaignId } : {}),
          ...(data.items
            ? {
                items: {
                  create: data.items.map((item) => {
                    const price = parseFloat(item.price);
                    const discount = item.discount ?? 0;
                    return {
                      toothNo: item.toothNo,
                      serviceId: item.serviceId || undefined,
                      tariffItemId: item.tariffItemId || undefined,
                      code: item.code,
                      treatment: item.treatment,
                      price,
                      quantity: item.quantity,
                      vatRate: item.vatRate ?? 0,
                      discount,
                      total: item.total ?? Math.max(0, price * item.quantity - discount),
                      stepOrder: item.stepOrder,
                    };
                  }),
                },
              }
            : {}),
        },
        include: includeRelations,
      });
    });
    res.json({ success: true, data: plan });
  })
);

router.delete(
  '/:id',
  roleGuard('ADMIN', 'SALES', 'DENTIST', 'BANKO'),
  asyncHandler(async (req: Request, res: Response) => {
    const existing = await prisma.treatmentPlan.findUnique({
      where: { id: req.params.id },
      select: { id: true, status: true, _count: { select: { invoices: true } } },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Tedavi planı bulunamadı' });
    }
    if (existing.status !== 'DRAFT') {
      return res.status(400).json({ success: false, message: 'Sadece taslak planlar silinebilir' });
    }
    if (existing._count.invoices > 0) {
      return res.status(400).json({ success: false, message: 'Faturası olan plan silinemez' });
    }
    await prisma.treatmentPlan.delete({ where: { id: existing.id } });
    res.json({ success: true, data: { id: existing.id } });
  })
);

router.patch(
  '/:id/approve',
  roleGuard('ADMIN', 'DENTIST', 'SALES', 'BANKO'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const plan = await prisma.treatmentPlan.update({
      where: { id: req.params.id },
      data: { status: 'APPROVED', approvedAt: new Date() },
      include: includeRelations,
    });
    await changePatientLeadStatuses({
      patientId: plan.patientId,
      status: 'TREATMENT_APPROVED',
      changedById: req.user!.id,
      note: 'Tedavi planÄ± onaylandÄ±',
      planId: plan.id,
      value: Math.max(0, Number(plan.totalPrice) - Number(plan.discount)),
    });
    void notifyRoles({
      roles: ['ADMIN', 'BANKO'],
      excludeUserId: req.user!.id,
      type: 'PLAN_APPROVED',
      title: 'Tedavi Planı Onaylandı',
      body: `${plan.patient.name} ${plan.patient.surname} · ${Math.max(0, Number(plan.totalPrice) - Number(plan.discount)).toLocaleString('tr-TR')} ${plan.currency}`,
      data: { screen: 'patient', patientId: plan.patientId, planId: plan.id },
    });
    res.json({ success: true, data: plan });
  })
);

router.patch(
  '/:id/status',
  roleGuard('ADMIN', 'DENTIST', 'SALES', 'BANKO'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { status } = z.object({ status: statusEnum }).parse(req.body);
    const plan = await prisma.treatmentPlan.update({
      where: { id: req.params.id },
      data: {
        status,
        approvedAt: status === 'APPROVED' ? new Date() : undefined,
      },
      include: includeRelations,
    });
    if (status === 'APPROVED') {
      await changePatientLeadStatuses({
        patientId: plan.patientId,
        status: 'TREATMENT_APPROVED',
        changedById: req.user!.id,
        note: 'Tedavi planÄ± onaylandÄ±',
        planId: plan.id,
        value: Math.max(0, Number(plan.totalPrice) - Number(plan.discount)),
      });
      void notifyRoles({
        roles: ['ADMIN', 'BANKO'],
        excludeUserId: req.user!.id,
        type: 'PLAN_APPROVED',
        title: 'Tedavi Planı Onaylandı',
        body: `${plan.patient.name} ${plan.patient.surname} · ${Math.max(0, Number(plan.totalPrice) - Number(plan.discount)).toLocaleString('tr-TR')} ${plan.currency}`,
        data: { screen: 'patient', patientId: plan.patientId, planId: plan.id },
      });
    }
    res.json({ success: true, data: plan });
  })
);

router.patch(
  '/:planId/items/:itemId/toggle',
  roleGuard('ADMIN', 'DENTIST', 'SALES', 'BANKO'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        isCompleted: z.boolean().optional(),
      })
      .parse(req.body || {});

    const existingItem = await prisma.treatmentItem.findFirst({
      where: { id: req.params.itemId, planId: req.params.planId },
      include: { plan: { select: { id: true, status: true } } },
    });
    if (!existingItem) {
      return res.status(404).json({ success: false, message: 'Tedavi kalemi bulunamadı' });
    }

    const nextCompleted = body.isCompleted !== undefined ? body.isCompleted : !existingItem.isCompleted;

    const updatedPlan = await prisma.$transaction(async (tx) => {
      await tx.treatmentItem.update({
        where: { id: existingItem.id },
        data: {
          isCompleted: nextCompleted,
          completedAt: nextCompleted ? new Date() : null,
          completedById: nextCompleted ? req.user!.id : null,
        },
      });

      const allItems = await tx.treatmentItem.findMany({
        where: { planId: req.params.planId },
        select: { isCompleted: true },
      });
      const totalCount = allItems.length;
      const completedCount = allItems.filter((i) => i.isCompleted).length;

      let nextStatus = existingItem.plan.status;
      if (totalCount > 0 && completedCount === totalCount && existingItem.plan.status !== 'COMPLETED') {
        nextStatus = 'COMPLETED';
      } else if (completedCount > 0 && completedCount < totalCount) {
        if (existingItem.plan.status === 'APPROVED' || existingItem.plan.status === 'COMPLETED') {
          nextStatus = 'IN_PROGRESS';
        }
      } else if (completedCount === 0 && existingItem.plan.status === 'COMPLETED') {
        nextStatus = 'IN_PROGRESS';
      }

      if (nextStatus !== existingItem.plan.status) {
        await tx.treatmentPlan.update({
          where: { id: req.params.planId },
          data: { status: nextStatus },
        });
      }

      return tx.treatmentPlan.findUnique({
        where: { id: req.params.planId },
        include: includeRelations,
      });
    });

    res.json({ success: true, data: updatedPlan });
  })
);

router.get(
  '/:id/whatsapp-preview',
  roleGuard('ADMIN', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: Request, res: Response) => {
    const includeOnlyRemaining = String(req.query.includeOnlyRemaining || '') === 'true';
    const preview = await buildTreatmentPlanWhatsAppText(req.params.id, { includeOnlyRemaining });
    res.json({
      success: true,
      data: {
        phone: preview.phone,
        patientName: preview.patientName,
        text: preview.text,
      },
    });
  })
);

router.post(
  '/:id/send-whatsapp',
  roleGuard('ADMIN', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        customMessage: z.string().max(4000).optional(),
        includeOnlyRemaining: z.boolean().optional(),
        channelId: z.string().uuid().optional().nullable(),
      })
      .parse(req.body || {});

    const result = await sendTreatmentPlanWhatsApp({
      planId: req.params.id,
      customMessage: body.customMessage,
      includeOnlyRemaining: body.includeOnlyRemaining,
      sentById: req.user!.id,
      channelId: body.channelId || null,
    });
    res.json({ success: true, data: result });
  })
);

export default router;

