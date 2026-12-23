import { Router, Request, Response } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { nextHastaNo } from '../lib/serial';
import {
  findDuplicatePatientGroups,
  findPhoneDuplicates,
  mergeAllDuplicatePatients,
  mergePatientsIntoPrimary,
} from '../lib/dedup';
import { z } from 'zod';

const router = Router();

const patientSchema = z.object({
  hastaNo: z.string().min(1).optional(),
  name: z.string().min(2),
  surname: z.string().min(2),
  tc: z.string().min(1),
  phone: z.string().min(5),
  mobilePhone: z.string().optional(),
  wiredPhone: z.string().optional(),
  email: z.string().email().optional().or(z.literal('')),
  birthDate: z.string().optional(),
  gender: z.string().optional(),
  nationality: z.string().optional(),
  country: z.string().optional(),
  city: z.string().optional(),
  town: z.string().optional(),
  postCode: z.string().optional(),
  address: z.string().optional(),
  profession: z.string().optional(),
  bloodGroup: z.string().optional(),
  controlPeriodMonth: z.coerce.number().int().min(0).max(120).optional().nullable(),
  specialCode: z.string().optional(),
  relativeName: z.string().optional(),
  relativePhone: z.string().optional(),
  referenceName: z.string().optional(),
  referencePatientId: z.string().uuid().optional().nullable(),
  organization: z.string().optional(),
  foreignPatientType: z.string().optional(),
  balance: z.coerce.string().optional(),
  notes: z.string().optional(),
  tariffId: z.string().uuid().optional().nullable(),
  dentistId: z.string().uuid().optional().nullable(),
  allowDuplicatePhone: z.boolean().optional(),
});

const medicalSchema = z.object({
  allergies: z.string().optional(),
  chronicDiseases: z.string().optional(),
  medications: z.string().optional(),
  notes: z.string().optional(),
  dentalChart: z.any().optional(),
});

router.use(authMiddleware);

router.get(
  '/',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const { role } = req.user!;
    const search = (req.query.search as string | undefined)?.trim();

    const where = search
      ? {
          OR: [
            { name: { contains: search, mode: 'insensitive' as const } },
            { surname: { contains: search, mode: 'insensitive' as const } },
            { phone: { contains: search } },
            { tc: { contains: search } },
            { hastaNo: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    if (role === 'CALL_CENTER' || role === 'SALES') {
      const patients = await prisma.patient.findMany({
        where,
        select: { id: true, hastaNo: true, name: true, surname: true, tc: true, phone: true, email: true, createdAt: true },
        orderBy: { createdAt: 'desc' },
      });
      return res.json({ success: true, data: patients });
    }

    const patients = await prisma.patient.findMany({
      where,
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: patients });
  })
);

router.get(
  '/check-duplicate',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: Request, res: Response) => {
    const phone = String(req.query.phone || '').trim();
    const tc = String(req.query.tc || '').trim();
    if (phone.length < 5 && tc.length < 5) {
      return res.json({
        success: true,
        data: { phoneKey: '', leads: [], patients: [], tcConflict: null, hasDuplicates: false },
      });
    }
    const result = await findPhoneDuplicates(phone, tc);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/duplicates',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: Request, res: Response) => {
    const groups = await findDuplicatePatientGroups();
    res.json({
      success: true,
      data: {
        groupCount: groups.length,
        duplicateCount: groups.reduce((sum, g) => sum + (g.count - 1), 0),
        groups,
      },
    });
  })
);

router.post(
  '/merge',
  roleGuard('ADMIN'),
  asyncHandler(async (req: Request, res: Response) => {
    const body = z
      .object({
        primaryPatientId: z.string().uuid().optional(),
        mergePatientIds: z.array(z.string().uuid()).optional(),
        mergeAll: z.boolean().optional(),
      })
      .parse(req.body);

    if (body.mergeAll) {
      const result = await mergeAllDuplicatePatients();
      return res.json({ success: true, data: result });
    }

    if (!body.primaryPatientId || !body.mergePatientIds?.length) {
      return res.status(400).json({
        success: false,
        message: 'Birleştirme için ana hasta ve en az bir mükerrer hasta seçilmelidir',
      });
    }

    const result = await mergePatientsIntoPrimary(body.primaryPatientId, body.mergePatientIds);
    res.json({ success: true, data: result });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const role = req.user!.role;
    const patient = await prisma.patient.findUnique({
      where: { id: req.params.id },
      include: {
        appointments: {
          include: {
            user: { select: { id: true, name: true, role: true } },
            createdBy: { select: { id: true, name: true, role: true } },
            visit: { select: { id: true, protokolNo: true, status: true } },
          },
          orderBy: { appointmentDate: 'desc' },
        },
        visits: {
          include: {
            appointment: { select: { id: true, randevuNo: true, type: true, appointmentDate: true } },
            campaign: { select: { id: true, name: true } },
          },
          orderBy: { visitDate: 'desc' },
        },
        treatmentPlans: {
          include: {
            items: {
              include: { completedBy: { select: { id: true, name: true, role: true } } },
              orderBy: { stepOrder: 'asc' },
            },
            invoices: true,
            createdBy: { select: { id: true, name: true, role: true } },
            doctor: { select: { id: true, name: true, role: true } },
            campaign: { select: { id: true, name: true } },
          },
          orderBy: { createdAt: 'desc' },
        },
        leads: {
          include: { campaign: { select: { id: true, name: true } } },
          orderBy: { createdAt: 'desc' },
        },
        submissions: {
          include: {
            campaign: { select: { id: true, name: true } },
            form: { select: { id: true, name: true } },
            lead: { select: { id: true, name: true, status: true } },
          },
          orderBy: { submittedAt: 'desc' },
          take: 50,
        },
        medicalRecord: role === 'DENTIST' || role === 'ADMIN',
        tariff: true,
        dentist: { select: { id: true, name: true, email: true } },
        referencePatient: { select: { id: true, hastaNo: true, name: true, surname: true } },
      },
    });
    if (!patient) {
      return res.status(404).json({ success: false, message: 'Hasta bulunamadÄ±' });
    }
    res.json({ success: true, data: patient });
  })
);

router.post(
  '/',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = patientSchema.parse(req.body);
    const dups = await findPhoneDuplicates(data.phone, data.tc);
    if (dups.tcConflict) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_TC',
        message: 'Bu TC kimlik numarası ile kayıtlı bir hasta zaten var.',
        data: { patients: [dups.tcConflict], leads: dups.leads },
      });
    }
    if (!data.allowDuplicatePhone && dups.patients.length > 0) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_PHONE',
        message: 'Bu telefon numarası ile kayıtlı bir hasta zaten var. Devam etmek istiyorsanız onaylayın.',
        data: { patients: dups.patients, leads: dups.leads },
      });
    }
    const hastaNo = data.hastaNo || (await nextHastaNo());
    const patient = await prisma.patient.create({
      data: {
        hastaNo,
        name: data.name,
        surname: data.surname,
        tc: data.tc,
        phone: data.phone,
        mobilePhone: data.mobilePhone || null,
        wiredPhone: data.wiredPhone || null,
        email: data.email || null,
        birthDate: data.birthDate ? new Date(data.birthDate) : null,
        gender: data.gender || null,
        nationality: data.nationality || 'TR',
        country: data.country || 'TR',
        city: data.city || null,
        town: data.town || null,
        postCode: data.postCode || null,
        address: data.address || null,
        profession: data.profession || null,
        bloodGroup: data.bloodGroup || null,
        controlPeriodMonth: data.controlPeriodMonth ?? null,
        specialCode: data.specialCode || null,
        relativeName: data.relativeName || null,
        relativePhone: data.relativePhone || null,
        referenceName: data.referenceName || null,
        referencePatientId: data.referencePatientId || null,
        organization: data.organization || null,
        foreignPatientType: data.foreignPatientType || null,
        balance: data.balance ? parseFloat(data.balance) : 0,
        notes: data.notes || null,
        tariffId: data.tariffId || null,
        dentistId: data.dentistId || null,
      },
    });
    res.status(201).json({ success: true, data: patient });
  })
);

router.put(
  '/:id',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES', 'BANKO', 'DENTIST'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = patientSchema.partial().parse(req.body);
    const patient = await prisma.patient.update({
      where: { id: req.params.id },
      data: {
        hastaNo: data.hastaNo,
        name: data.name,
        surname: data.surname,
        tc: data.tc,
        phone: data.phone,
        mobilePhone: data.mobilePhone,
        wiredPhone: data.wiredPhone,
        email: data.email === '' ? null : data.email,
        birthDate:
          data.birthDate !== undefined ? (data.birthDate ? new Date(data.birthDate) : null) : undefined,
        gender: data.gender,
        nationality: data.nationality,
        country: data.country,
        city: data.city,
        town: data.town,
        postCode: data.postCode,
        address: data.address,
        profession: data.profession,
        bloodGroup: data.bloodGroup,
        controlPeriodMonth: data.controlPeriodMonth,
        specialCode: data.specialCode,
        relativeName: data.relativeName,
        relativePhone: data.relativePhone,
        referenceName: data.referenceName,
        referencePatientId: data.referencePatientId,
        organization: data.organization,
        foreignPatientType: data.foreignPatientType,
        balance: data.balance !== undefined ? parseFloat(data.balance) : undefined,
        notes: data.notes,
        tariffId: data.tariffId,
        dentistId: data.dentistId,
      },
    });
    res.json({ success: true, data: patient });
  })
);

router.put(
  '/:id/medical',
  roleGuard('ADMIN', 'DENTIST'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = medicalSchema.parse(req.body);
    const record = await prisma.medicalRecord.upsert({
      where: { patientId: req.params.id },
      update: {
        allergies: data.allergies,
        chronicDiseases: data.chronicDiseases,
        medications: data.medications,
        notes: data.notes,
        dentalChart: data.dentalChart,
      },
      create: {
        patientId: req.params.id,
        allergies: data.allergies,
        chronicDiseases: data.chronicDiseases,
        medications: data.medications,
        notes: data.notes,
        dentalChart: data.dentalChart,
      },
    });
    res.json({ success: true, data: record });
  })
);

export default router;

