import { Router, Request, Response } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { nextHastaNo, nextProtokolNo, nextRandevuNo } from '../lib/serial';
import { changeLeadStatus, recordLeadCreated } from '../lib/tracking';
import { notifyUsers } from '../services/pushNotifications';
import { z } from 'zod';

const router = Router();

const WALK_IN_SOURCE = 'Kapıdan Gelen';

const visitStatusEnum = z.enum(['WAITING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']);

const visitSchema = z
  .object({
    appointmentId: z.string().uuid().optional(),
    patientId: z.string().uuid().optional(),
    leadId: z.string().uuid().optional(),
    channel: z.string().optional(),
    campaignId: z.string().uuid().optional().nullable(),
    notes: z.string().optional(),
  })
  .refine((data) => !!data.appointmentId || !!data.patientId || !!data.leadId, {
    message: 'Randevu, hasta veya lead seçilmelidir',
  });

const visitUpdateSchema = z.object({
  status: visitStatusEnum.optional(),
  visitDate: z.string().datetime().optional(),
  channel: z.string().trim().min(1).optional(),
  campaignId: z.string().uuid().nullable().optional(),
  notes: z.string().nullable().optional(),
});

const walkInPatientSchema = z.object({
  name: z.string().trim().min(2, 'Ad en az 2 karakter olmalıdır'),
  surname: z.string().trim().min(2, 'Soyad en az 2 karakter olmalıdır'),
  tc: z.string().trim().min(1, 'TC kimlik numarası zorunludur'),
  phone: z.string().trim().min(5, 'Telefon numarası en az 5 karakter olmalıdır'),
  email: z.string().email('Geçerli bir e-posta adresi girin').optional().or(z.literal('')),
  birthDate: z.string().optional(),
  gender: z.string().optional(),
  address: z.string().optional(),
});

const walkInSchema = z
  .object({
    patientId: z.string().uuid().optional(),
    patient: walkInPatientSchema.optional(),
    createAppointment: z.boolean().optional(),
    appointmentType: z.enum(['EXAMINATION', 'MEETING', 'TREATMENT']).default('EXAMINATION'),
    userId: z.string().uuid().nullable().optional(),
    visitDate: z.string().datetime().optional(),
    notes: z.string().optional(),
  })
  .refine((data) => Boolean(data.patientId) !== Boolean(data.patient), {
    message: 'Kayıtlı hasta seçin veya yeni hasta bilgilerini girin',
  });

async function validateWalkInStaff(type: string, userId?: string | null) {
  if (!userId) return null;
  const staff = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
  if (!staff) return 'Personel bulunamadı';
  const required = type === 'MEETING' ? 'SALES' : 'DENTIST';
  if (staff.role !== required) {
    return type === 'MEETING'
      ? 'Görüşme randevuları satış personeli tarafından yapılmalıdır'
      : 'Muayene ve tedavi randevuları doktor tarafından yapılmalıdır';
  }
  return null;
}

const includeRelations = {
  appointment: {
    include: {
      user: { select: { id: true, name: true, role: true } },
      createdBy: { select: { id: true, name: true, role: true } },
    },
  },
  patient: { select: { id: true, hastaNo: true, name: true, surname: true, phone: true } },
  lead: { select: { id: true, name: true, phone: true, source: true } },
  campaign: { select: { id: true, name: true, channel: true } },
} as const;

async function resolveChannel(params: {
  appointmentId?: string;
  leadId?: string | null;
  patientId?: string | null;
  channel?: string;
  campaignId?: string | null;
}) {
  if (params.appointmentId) {
    const appt = await prisma.appointment.findUnique({ where: { id: params.appointmentId } });
    if (appt) {
      return {
        channel: params.channel || appt.channel || 'Bilinmiyor',
        campaignId: params.campaignId ?? appt.campaignId,
      };
    }
  }
  let lead: { source: string; campaignId: string | null } | null = null;
  if (params.leadId) {
    lead = await prisma.lead.findUnique({
      where: { id: params.leadId },
      select: { source: true, campaignId: true },
    });
  } else if (params.patientId) {
    lead = await prisma.lead.findFirst({
      where: { patientId: params.patientId },
      orderBy: { createdAt: 'asc' },
      select: { source: true, campaignId: true },
    });
  }
  return {
    channel: params.channel || lead?.source || 'Bilinmiyor',
    campaignId: params.campaignId ?? lead?.campaignId ?? null,
  };
}

router.use(authMiddleware);

router.get(
  '/',
  asyncHandler(async (req: Request, res: Response) => {
    const where: Record<string, unknown> = {};
    if (req.query.patientId) where.patientId = req.query.patientId as string;
    if (req.query.leadId) where.leadId = req.query.leadId as string;
    if (req.query.channel) where.channel = req.query.channel as string;
    if (req.query.campaignId) where.campaignId = req.query.campaignId as string;
    if (req.query.status) where.status = req.query.status as string;

    const from = req.query.from as string | undefined;
    const to = req.query.to as string | undefined;
    if (from || to) {
      where.visitDate = {
        ...(from ? { gte: new Date(from) } : {}),
        ...(to ? { lte: new Date(to) } : {}),
      };
    }

    const visits = await prisma.patientVisit.findMany({
      where,
      include: includeRelations,
      orderBy: { visitDate: 'desc' },
      take: 500,
    });
    res.json({ success: true, data: visits });
  })
);

router.post(
  '/',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = visitSchema.parse(req.body);

    let patientId = data.patientId || null;
    let leadId = data.leadId || null;

    if (data.appointmentId) {
      const appointment = await prisma.appointment.findUnique({
        where: { id: data.appointmentId },
        include: { visit: true },
      });
      if (!appointment) {
        return res.status(404).json({ success: false, message: 'Randevu bulunamadı' });
      }
      if (appointment.visit) {
        return res.status(400).json({ success: false, message: 'Bu randevu için geliş kaydı zaten var' });
      }
      patientId = appointment.patientId;
      leadId = appointment.leadId;
    }

    if (!patientId && !leadId) {
      return res.status(400).json({ success: false, message: 'Hasta veya lead bilgisi gerekli' });
    }

    const resolved = await resolveChannel({
      appointmentId: data.appointmentId,
      patientId,
      leadId,
      channel: data.channel,
      campaignId: data.campaignId,
    });

    const protokolNo = await nextProtokolNo();
    const visit = await prisma.patientVisit.create({
      data: {
        protokolNo,
        appointmentId: data.appointmentId || null,
        patientId,
        leadId,
        channel: resolved.channel,
        campaignId: resolved.campaignId,
        notes: data.notes,
      },
      include: includeRelations,
    });

    const pendingLeads = leadId
      ? await prisma.lead.findMany({
          where: { id: leadId, status: { in: ['NEW', 'CONTACTED', 'APPOINTMENT_BOOKED'] } },
          select: { id: true },
        })
      : patientId
        ? await prisma.lead.findMany({
            where: { patientId, status: { in: ['NEW', 'CONTACTED', 'APPOINTMENT_BOOKED'] } },
            select: { id: true },
          })
        : [];

    for (const lead of pendingLeads) {
      await changeLeadStatus({
        leadId: lead.id,
        status: 'CLINIC_VISIT',
        changedById: req.user!.id,
        note: `Klinik gelişi oluşturuldu (${visit.protokolNo})`,
        appointmentId: visit.appointmentId,
        payload: { protokolNo: visit.protokolNo },
      });
    }

    const assignedUserId = visit.appointment?.user?.id;
    if (assignedUserId && assignedUserId !== req.user!.id) {
      const who = visit.patient
        ? `${visit.patient.name} ${visit.patient.surname}`.trim()
        : visit.lead?.name || 'Hasta';
      void notifyUsers({
        userIds: [assignedUserId],
        type: 'PATIENT_ARRIVED',
        title: 'Hasta Kliniğe Geldi',
        body: `${who} · Protokol: ${visit.protokolNo}`,
        data: { screen: 'today', visitId: visit.id, patientId: visit.patientId || undefined },
      });
    }

    res.status(201).json({ success: true, data: visit });
  })
);

router.post(
  '/walk-in',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = walkInSchema.parse(req.body);
    const now = data.visitDate ? new Date(data.visitDate) : new Date();
    const endDate = new Date(now.getTime() + 30 * 60 * 1000);
    const noteText = data.notes?.trim() || null;

    if (data.patient) {
      const staffError = await validateWalkInStaff(data.appointmentType, data.userId);
      if (staffError) {
        return res.status(400).json({ success: false, message: staffError });
      }

      const existingPatient = await prisma.patient.findUnique({
        where: { tc: data.patient.tc },
        select: { id: true },
      });
      if (existingPatient) {
        return res.status(400).json({
          success: false,
          message:
            'Bu TC kimlik numarası ile kayıtlı hasta zaten mevcut. "Kayıtlı Hasta (Randevusuz)" sekmesinden geliş açabilirsiniz.',
        });
      }

      const patientData = data.patient;
      const result = await prisma.$transaction(async (tx) => {
        const hastaNo = await nextHastaNo(tx);
        const patient = await tx.patient.create({
          data: {
            hastaNo,
            name: patientData.name,
            surname: patientData.surname,
            tc: patientData.tc,
            phone: patientData.phone,
            email: patientData.email || null,
            birthDate: patientData.birthDate ? new Date(patientData.birthDate) : null,
            gender: patientData.gender || null,
            address: patientData.address || null,
            referenceName: WALK_IN_SOURCE,
            dentistId: data.appointmentType !== 'MEETING' && data.userId ? data.userId : null,
            notes: noteText,
          },
        });

        const lead = await tx.lead.create({
          data: {
            name: `${patient.name} ${patient.surname}`.trim(),
            phone: patient.phone,
            email: patient.email,
            source: WALK_IN_SOURCE,
            status: 'CLINIC_VISIT',
            patientId: patient.id,
            description: noteText || 'Kapıdan randevusuz gelen hasta',
          },
        });

        const randevuNo = await nextRandevuNo(tx);
        const appointment = await tx.appointment.create({
          data: {
            randevuNo,
            patientId: patient.id,
            leadId: lead.id,
            userId: data.userId || null,
            createdById: req.user!.id,
            type: data.appointmentType,
            status: 'CONFIRMED',
            channel: WALK_IN_SOURCE,
            appointmentDate: now,
            endDate,
            duration: 30,
            phone: patient.phone,
            notes: noteText || 'Kapıdan gelen otomatik randevu',
          },
        });

        const protokolNo = await nextProtokolNo(tx);
        const visit = await tx.patientVisit.create({
          data: {
            protokolNo,
            appointmentId: appointment.id,
            patientId: patient.id,
            leadId: lead.id,
            channel: WALK_IN_SOURCE,
            status: 'WAITING',
            visitDate: now,
            notes: noteText,
          },
          include: includeRelations,
        });

        return { visit, lead };
      });

      await recordLeadCreated(result.lead, req.user!.id);

      if (data.userId && data.userId !== req.user!.id) {
        const who = result.visit.patient
          ? `${result.visit.patient.name} ${result.visit.patient.surname}`.trim()
          : 'Yeni Hasta';
        void notifyUsers({
          userIds: [data.userId],
          type: 'PATIENT_ARRIVED',
          title: 'Kapıdan Gelen Hasta',
          body: `${who} · Protokol: ${result.visit.protokolNo}`,
          data: { screen: 'today', visitId: result.visit.id, patientId: result.visit.patientId || undefined },
        });
      }

      return res.status(201).json({ success: true, data: result.visit });
    }

    const patient = await prisma.patient.findUnique({ where: { id: data.patientId! } });
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Hasta bulunamadı' });
    }

    const shouldCreateAppointment = Boolean(data.createAppointment);
    if (shouldCreateAppointment) {
      const staffError = await validateWalkInStaff(data.appointmentType, data.userId);
      if (staffError) {
        return res.status(400).json({ success: false, message: staffError });
      }
    }

    const existingLead = await prisma.lead.findFirst({
      where: { patientId: patient.id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, source: true, campaignId: true },
    });

    const channel = existingLead?.source || WALK_IN_SOURCE;
    const campaignId = existingLead?.campaignId ?? null;
    const leadId = existingLead?.id ?? null;

    const visit = await prisma.$transaction(async (tx) => {
      let appointmentId: string | null = null;
      if (shouldCreateAppointment) {
        const randevuNo = await nextRandevuNo(tx);
        const appointment = await tx.appointment.create({
          data: {
            randevuNo,
            patientId: patient.id,
            leadId,
            userId: data.userId || null,
            createdById: req.user!.id,
            type: data.appointmentType,
            status: 'CONFIRMED',
            channel,
            campaignId,
            appointmentDate: now,
            endDate,
            duration: 30,
            phone: patient.phone,
            notes: noteText || 'Randevusuz geliş otomatik randevusu',
          },
        });
        appointmentId = appointment.id;
      }

      const protokolNo = await nextProtokolNo(tx);
      return tx.patientVisit.create({
        data: {
          protokolNo,
          appointmentId,
          patientId: patient.id,
          leadId,
          channel,
          campaignId,
          status: 'WAITING',
          visitDate: now,
          notes: noteText,
        },
        include: includeRelations,
      });
    });

    const pendingLeads = await prisma.lead.findMany({
      where: { patientId: patient.id, status: { in: ['NEW', 'CONTACTED', 'APPOINTMENT_BOOKED'] } },
      select: { id: true },
    });

    for (const lead of pendingLeads) {
      await changeLeadStatus({
        leadId: lead.id,
        status: 'CLINIC_VISIT',
        changedById: req.user!.id,
        note: `Klinik gelişi oluşturuldu (${visit.protokolNo})`,
        appointmentId: visit.appointmentId,
        payload: { protokolNo: visit.protokolNo },
      });
    }

    const assignedUserId = visit.appointment?.user?.id;
    if (assignedUserId && assignedUserId !== req.user!.id) {
      const who = visit.patient
        ? `${visit.patient.name} ${visit.patient.surname}`.trim()
        : visit.lead?.name || 'Hasta';
      void notifyUsers({
        userIds: [assignedUserId],
        type: 'PATIENT_ARRIVED',
        title: 'Hasta Kliniğe Geldi',
        body: `${who} · Protokol: ${visit.protokolNo}`,
        data: { screen: 'today', visitId: visit.id, patientId: visit.patientId || undefined },
      });
    }

    res.status(201).json({ success: true, data: visit });
  })
);

router.patch(
  '/:id',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = visitUpdateSchema.parse(req.body);
    const existing = await prisma.patientVisit.findUnique({
      where: { id: req.params.id },
      select: { id: true },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Geliş kaydı bulunamadı' });
    }
    const visit = await prisma.patientVisit.update({
      where: { id: req.params.id },
      data: {
        ...(data.status !== undefined ? { status: data.status } : {}),
        ...(data.visitDate !== undefined ? { visitDate: new Date(data.visitDate) } : {}),
        ...(data.channel !== undefined ? { channel: data.channel } : {}),
        ...(data.campaignId !== undefined ? { campaignId: data.campaignId } : {}),
        ...(data.notes !== undefined ? { notes: data.notes?.trim() || null } : {}),
      },
      include: includeRelations,
    });
    res.json({ success: true, data: visit });
  })
);

router.patch(
  '/:id/status',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: Request, res: Response) => {
    const { status } = z.object({ status: visitStatusEnum }).parse(req.body);
    const visit = await prisma.patientVisit.update({
      where: { id: req.params.id },
      data: { status },
      include: includeRelations,
    });
    res.json({ success: true, data: visit });
  })
);

export default router;
