import { Prisma, LeadStatus } from '@prisma/client';
import { prisma } from './prisma';
import { recordLeadCreated, recordLeadSubmissionAttached, resolveCampaignId } from './tracking';

export function normalizePhoneKey(raw?: string | null): string {
  if (!raw) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.startsWith('90') && digits.length > 10) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length > 10) digits = digits.slice(1);
  if (digits.length > 10) digits = digits.slice(-10);
  return digits.length >= 7 ? digits : '';
}

export function phoneChunkConditions(raw?: string | null): string[] {
  const key = normalizePhoneKey(raw);
  if (!key) return [];
  if (key.length >= 10) {
    return [key.slice(0, 3), key.slice(3, 6), key.slice(6, 8), key.slice(8, 10)].filter(Boolean);
  }
  return [key.slice(0, 3), key.slice(3)].filter(Boolean);
}

export async function findPhoneDuplicates(phone?: string | null, tc?: string | null) {
  const key = normalizePhoneKey(phone);
  const cleanTc = (tc || '').trim();

  const leadCandidates = key
    ? await prisma.lead.findMany({
        where: {
          AND: phoneChunkConditions(phone).map((chunk) => ({ phone: { contains: chunk } })),
        },
        select: {
          id: true,
          name: true,
          phone: true,
          email: true,
          source: true,
          status: true,
          patientId: true,
          createdAt: true,
          campaign: { select: { id: true, name: true } },
          patient: { select: { id: true, hastaNo: true, name: true, surname: true } },
          _count: { select: { submissions: true, appointments: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 40,
      })
    : [];

  const leads = leadCandidates.filter((l) => normalizePhoneKey(l.phone) === key);

  const patientWhereOr: Prisma.PatientWhereInput[] = [];
  if (key) {
    const chunks = phoneChunkConditions(phone);
    patientWhereOr.push({ AND: chunks.map((chunk) => ({ phone: { contains: chunk } })) });
    patientWhereOr.push({ AND: chunks.map((chunk) => ({ mobilePhone: { contains: chunk } })) });
  }
  if (cleanTc && cleanTc.length >= 5) {
    patientWhereOr.push({ tc: cleanTc });
  }

  const patientCandidates = patientWhereOr.length
    ? await prisma.patient.findMany({
        where: { OR: patientWhereOr },
        select: {
          id: true,
          hastaNo: true,
          name: true,
          surname: true,
          tc: true,
          phone: true,
          mobilePhone: true,
          email: true,
          createdAt: true,
          _count: { select: { appointments: true, treatmentPlans: true, submissions: true, leads: true } },
        },
        orderBy: { createdAt: 'asc' },
        take: 40,
      })
    : [];

  const patients = patientCandidates.filter((p) => {
    const tcMatch = cleanTc && cleanTc.length >= 5 && p.tc === cleanTc;
    const phoneMatch =
      key && (normalizePhoneKey(p.phone) === key || normalizePhoneKey(p.mobilePhone) === key);
    return Boolean(tcMatch || phoneMatch);
  });

  const tcConflict = cleanTc ? patients.find((p) => p.tc === cleanTc) || null : null;

  return {
    phoneKey: key,
    leads,
    patients,
    tcConflict,
    hasDuplicates: leads.length > 0 || patients.length > 0,
  };
}

export type CreateOrAttachLeadInput = {
  name: string;
  phone: string;
  email?: string | null;
  source: string;
  campaignId?: string | null;
  formId?: string | null;
  status?: LeadStatus;
  patientId?: string | null;
  description?: string | null;
  callbackAt?: Date | null;
  callbackNote?: string | null;
  externalId?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmTerm?: string | null;
  utmContent?: string | null;
  fbclid?: string | null;
  gclid?: string | null;
  ttclid?: string | null;
  landingPage?: string | null;
  referrer?: string | null;
  rawPayload?: Prisma.InputJsonValue | null;
  changedById?: string;
  forceNewLead?: boolean;
  targetLeadId?: string | null;
};

export async function createOrAttachLeadSubmission(input: CreateOrAttachLeadInput) {
  const cleanName = input.name.trim() || 'Lead';
  const cleanPhone = input.phone.trim();
  const cleanEmail = input.email?.trim() || null;

  // Idempotency check by externalId + source (Lead or LeadSubmission)
  if (input.externalId) {
    const existingSub = await prisma.leadSubmission.findFirst({
      where: { externalId: input.externalId, source: input.source },
      include: { lead: { include: { campaign: true, form: true } } },
    });
    if (existingSub) {
      return { lead: existingSub.lead, submission: existingSub, created: false, attached: false };
    }
    const existingLead = await prisma.lead.findFirst({
      where: { externalId: input.externalId, source: input.source },
      include: { campaign: true, form: true },
    });
    if (existingLead) {
      return { lead: existingLead, submission: null, created: false, attached: false };
    }
  }

  const campaignId = await resolveCampaignId({
    campaignId: input.campaignId,
    utmCampaign: input.utmCampaign,
    utmSource: input.utmSource,
  });

  const dups = !input.forceNewLead ? await findPhoneDuplicates(cleanPhone) : null;
  const linkedPatientId = input.patientId || dups?.patients[0]?.id || null;

  // Decide whether to attach to an existing lead
  let targetLead: {
    id: string;
    name: string;
    email: string | null;
    patientId: string | null;
    campaignId: string | null;
    formId: string | null;
    description: string | null;
    status: LeadStatus;
  } | null = null;

  if (input.targetLeadId && !input.forceNewLead) {
    targetLead = await prisma.lead.findUnique({
      where: { id: input.targetLeadId },
      select: {
        id: true,
        name: true,
        email: true,
        patientId: true,
        campaignId: true,
        formId: true,
        description: true,
        status: true,
      },
    });
  } else if (!input.forceNewLead && dups && dups.leads.length > 0) {
    // Prefer a lead already linked to a patient, otherwise oldest lead
    const preferred = dups.leads.find((l) => l.patientId) || dups.leads[0];
    targetLead = await prisma.lead.findUnique({
      where: { id: preferred.id },
      select: {
        id: true,
        name: true,
        email: true,
        patientId: true,
        campaignId: true,
        formId: true,
        description: true,
        status: true,
      },
    });
  }

  if (targetLead) {
    const submittedAt = new Date();
    const result = await prisma.$transaction(async (tx) => {
      // Ensure existing lead has an initial submission snapshot if none exist yet
      const existingCount = await tx.leadSubmission.count({ where: { leadId: targetLead!.id } });
      if (existingCount === 0) {
        const orig = await tx.lead.findUnique({ where: { id: targetLead!.id } });
        if (orig) {
          await tx.leadSubmission.create({
            data: {
              leadId: orig.id,
              patientId: orig.patientId || linkedPatientId,
              name: orig.name,
              phone: orig.phone,
              email: orig.email,
              source: orig.source,
              campaignId: orig.campaignId,
              formId: orig.formId,
              externalId: orig.externalId,
              utmSource: orig.utmSource,
              utmMedium: orig.utmMedium,
              utmCampaign: orig.utmCampaign,
              description: orig.description,
              rawPayload: (orig.rawPayload as Prisma.InputJsonValue) ?? undefined,
              submittedAt: orig.createdAt,
            },
          });
        }
      }

      const submission = await tx.leadSubmission.create({
        data: {
          leadId: targetLead!.id,
          patientId: targetLead!.patientId || linkedPatientId,
          name: cleanName,
          phone: cleanPhone,
          email: cleanEmail,
          source: input.source,
          campaignId: campaignId || null,
          formId: input.formId || null,
          externalId: input.externalId || null,
          utmSource: input.utmSource || null,
          utmMedium: input.utmMedium || null,
          utmCampaign: input.utmCampaign || null,
          description: input.description?.trim() || null,
          rawPayload: input.rawPayload ?? undefined,
          submittedAt,
        },
      });

      const updatedLead = await tx.lead.update({
        where: { id: targetLead!.id },
        data: {
          lastSubmittedAt: submittedAt,
          ...(!targetLead!.email && cleanEmail ? { email: cleanEmail } : {}),
          ...(!targetLead!.patientId && linkedPatientId ? { patientId: linkedPatientId } : {}),
          ...(!targetLead!.campaignId && campaignId ? { campaignId } : {}),
          ...(!targetLead!.formId && input.formId ? { formId: input.formId } : {}),
          ...(!targetLead!.description && input.description?.trim()
            ? { description: input.description.trim() }
            : {}),
          ...(input.callbackAt ? { callbackAt: input.callbackAt } : {}),
          ...(input.callbackNote !== undefined ? { callbackNote: input.callbackNote } : {}),
        },
        include: { campaign: true, form: true },
      });

      return { lead: updatedLead, submission };
    });

    await recordLeadSubmissionAttached(result.lead, result.submission, input.changedById);
    return { lead: result.lead, submission: result.submission, created: false, attached: true };
  }

  // Otherwise create a brand new Lead + initial LeadSubmission
  const now = new Date();
  const created = await prisma.$transaction(async (tx) => {
    const lead = await tx.lead.create({
      data: {
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        source: input.source,
        campaignId: campaignId || null,
        formId: input.formId || null,
        status: input.status ?? 'NEW',
        patientId: linkedPatientId,
        description: input.description?.trim() || null,
        callbackAt: input.callbackAt ?? null,
        callbackNote: input.callbackNote ?? null,
        externalId: input.externalId || null,
        utmSource: input.utmSource || null,
        utmMedium: input.utmMedium || null,
        utmCampaign: input.utmCampaign || null,
        utmTerm: input.utmTerm || null,
        utmContent: input.utmContent || null,
        fbclid: input.fbclid || null,
        gclid: input.gclid || null,
        ttclid: input.ttclid || null,
        landingPage: input.landingPage || null,
        referrer: input.referrer || null,
        rawPayload: input.rawPayload ?? undefined,
        createdAt: now,
        lastSubmittedAt: now,
      },
      include: { campaign: true, form: true },
    });

    const submission = await tx.leadSubmission.create({
      data: {
        leadId: lead.id,
        patientId: linkedPatientId,
        name: cleanName,
        phone: cleanPhone,
        email: cleanEmail,
        source: input.source,
        campaignId: campaignId || null,
        formId: input.formId || null,
        externalId: input.externalId || null,
        utmSource: input.utmSource || null,
        utmMedium: input.utmMedium || null,
        utmCampaign: input.utmCampaign || null,
        description: input.description?.trim() || null,
        rawPayload: input.rawPayload ?? undefined,
        submittedAt: now,
      },
    });

    return { lead, submission };
  });

  await recordLeadCreated(created.lead, input.changedById);
  return { lead: created.lead, submission: created.submission, created: true, attached: false };
}

export async function findDuplicateLeadGroups() {
  const leads = await prisma.lead.findMany({
    select: {
      id: true,
      name: true,
      phone: true,
      email: true,
      source: true,
      status: true,
      patientId: true,
      createdAt: true,
      campaign: { select: { id: true, name: true } },
      patient: { select: { id: true, hastaNo: true, name: true, surname: true } },
      _count: {
        select: {
          submissions: true,
          appointments: true,
          visits: true,
          notes: true,
          conversations: true,
          callLogs: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const groups = new Map<string, typeof leads>();
  for (const lead of leads) {
    const key = normalizePhoneKey(lead.phone);
    if (!key) continue;
    const list = groups.get(key) || [];
    list.push(lead);
    groups.set(key, list);
  }

  return Array.from(groups.entries())
    .filter(([, items]) => items.length > 1)
    .map(([phoneKey, items]) => {
      // Suggest primary: prefer linked patient, then most appointments/visits, then oldest
      const sorted = [...items].sort((a, b) => {
        if (Boolean(a.patientId) !== Boolean(b.patientId)) return a.patientId ? -1 : 1;
        const aScore = a._count.appointments * 3 + a._count.visits * 2 + a._count.notes + a._count.conversations;
        const bScore = b._count.appointments * 3 + b._count.visits * 2 + b._count.notes + b._count.conversations;
        if (aScore !== bScore) return bScore - aScore;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
      return {
        phoneKey,
        count: items.length,
        suggestedPrimaryId: sorted[0].id,
        leads: sorted,
      };
    })
    .sort((a, b) => b.count - a.count);
}

export async function mergeLeadsIntoPrimary(primaryLeadId: string, mergeLeadIds: string[]) {
  const uniqueMergeIds = Array.from(new Set(mergeLeadIds)).filter((id) => id && id !== primaryLeadId);
  if (uniqueMergeIds.length === 0) {
    return { primaryLeadId, mergedCount: 0, submissionsCreated: 0 };
  }

  return prisma.$transaction(async (tx) => {
    const primary = await tx.lead.findUnique({ where: { id: primaryLeadId } });
    if (!primary) throw new Error('Ana lead kaydı bulunamadı');

    const duplicates = await tx.lead.findMany({
      where: { id: { in: uniqueMergeIds } },
      orderBy: { createdAt: 'asc' },
    });
    if (duplicates.length === 0) {
      return { primaryLeadId, mergedCount: 0, submissionsCreated: 0 };
    }

    let submissionsCreated = 0;

    // Ensure primary has its own initial submission snapshot
    const primarySubCount = await tx.leadSubmission.count({ where: { leadId: primary.id } });
    if (primarySubCount === 0) {
      await tx.leadSubmission.create({
        data: {
          leadId: primary.id,
          patientId: primary.patientId,
          name: primary.name,
          phone: primary.phone,
          email: primary.email,
          source: primary.source,
          campaignId: primary.campaignId,
          formId: primary.formId,
          externalId: primary.externalId,
          utmSource: primary.utmSource,
          utmMedium: primary.utmMedium,
          utmCampaign: primary.utmCampaign,
          description: primary.description,
          rawPayload: (primary.rawPayload as Prisma.InputJsonValue) ?? undefined,
          submittedAt: primary.createdAt,
        },
      });
      submissionsCreated += 1;
    }

    const backfill: Prisma.LeadUpdateInput = {};
    let resolvedPatientId = primary.patientId;
    let latestActivity =
      primary.lastSubmittedAt > primary.createdAt ? primary.lastSubmittedAt : primary.createdAt;

    for (const dup of duplicates) {
      if (dup.lastSubmittedAt > latestActivity) latestActivity = dup.lastSubmittedAt;
      if (dup.createdAt > latestActivity) latestActivity = dup.createdAt;

      // Preserve duplicate lead as a LeadSubmission if it has no submissions of its own
      const dupSubCount = await tx.leadSubmission.count({ where: { leadId: dup.id } });
      if (dupSubCount === 0) {
        await tx.leadSubmission.create({
          data: {
            leadId: primary.id,
            patientId: dup.patientId || resolvedPatientId,
            name: dup.name,
            phone: dup.phone,
            email: dup.email,
            source: dup.source,
            campaignId: dup.campaignId,
            formId: dup.formId,
            externalId: dup.externalId,
            utmSource: dup.utmSource,
            utmMedium: dup.utmMedium,
            utmCampaign: dup.utmCampaign,
            description: dup.description,
            rawPayload: (dup.rawPayload as Prisma.InputJsonValue) ?? undefined,
            submittedAt: dup.createdAt,
          },
        });
        submissionsCreated += 1;
      }

      if (!primary.email && !backfill.email && dup.email) backfill.email = dup.email;
      if (!resolvedPatientId && dup.patientId) {
        resolvedPatientId = dup.patientId;
        backfill.patient = { connect: { id: dup.patientId } };
      }
      if (!primary.campaignId && !backfill.campaign && dup.campaignId) {
        backfill.campaign = { connect: { id: dup.campaignId } };
      }
      if (!primary.description && !backfill.description && dup.description) {
        backfill.description = dup.description;
      }
      if (!primary.utmSource && !backfill.utmSource && dup.utmSource) backfill.utmSource = dup.utmSource;
      if (!primary.utmMedium && !backfill.utmMedium && dup.utmMedium) backfill.utmMedium = dup.utmMedium;
      if (!primary.utmCampaign && !backfill.utmCampaign && dup.utmCampaign) backfill.utmCampaign = dup.utmCampaign;
    }

    const dupIds = duplicates.map((d) => d.id);

    await tx.leadSubmission.updateMany({
      where: { leadId: { in: dupIds } },
      data: { leadId: primary.id, ...(resolvedPatientId ? { patientId: resolvedPatientId } : {}) },
    });
    await tx.leadNote.updateMany({ where: { leadId: { in: dupIds } }, data: { leadId: primary.id } });
    await tx.leadStatusHistory.updateMany({ where: { leadId: { in: dupIds } }, data: { leadId: primary.id } });
    await tx.appointment.updateMany({ where: { leadId: { in: dupIds } }, data: { leadId: primary.id } });
    await tx.patientVisit.updateMany({ where: { leadId: { in: dupIds } }, data: { leadId: primary.id } });
    await tx.commission.updateMany({ where: { callcenterLeadId: { in: dupIds } }, data: { callcenterLeadId: primary.id } });
    await tx.conversionEvent.updateMany({ where: { leadId: { in: dupIds } }, data: { leadId: primary.id } });
    await tx.contact.updateMany({ where: { leadId: { in: dupIds } }, data: { leadId: primary.id } });
    await tx.conversation.updateMany({ where: { leadId: { in: dupIds } }, data: { leadId: primary.id } });
    await tx.callLog.updateMany({ where: { leadId: { in: dupIds } }, data: { leadId: primary.id } });

    if (latestActivity > primary.lastSubmittedAt) {
      backfill.lastSubmittedAt = latestActivity;
    }

    if (Object.keys(backfill).length > 0) {
      await tx.lead.update({ where: { id: primary.id }, data: backfill });
    }

    await tx.lead.deleteMany({ where: { id: { in: dupIds } } });

    return { primaryLeadId: primary.id, mergedCount: dupIds.length, submissionsCreated };
  });
}

export async function mergeAllDuplicateLeads() {
  const groups = await findDuplicateLeadGroups();
  let mergedGroups = 0;
  let mergedLeads = 0;
  let submissionsCreated = 0;

  for (const group of groups) {
    const mergeIds = group.leads.filter((l) => l.id !== group.suggestedPrimaryId).map((l) => l.id);
    if (mergeIds.length === 0) continue;
    const res = await mergeLeadsIntoPrimary(group.suggestedPrimaryId, mergeIds);
    mergedGroups += 1;
    mergedLeads += res.mergedCount;
    submissionsCreated += res.submissionsCreated;
  }

  return { mergedGroups, mergedLeads, submissionsCreated };
}

export async function findDuplicatePatientGroups() {
  const patients = await prisma.patient.findMany({
    select: {
      id: true,
      hastaNo: true,
      name: true,
      surname: true,
      tc: true,
      phone: true,
      mobilePhone: true,
      email: true,
      balance: true,
      createdAt: true,
      _count: {
        select: {
          appointments: true,
          visits: true,
          treatmentPlans: true,
          collections: true,
          leads: true,
          submissions: true,
        },
      },
    },
    orderBy: { createdAt: 'asc' },
  });

  const groups = new Map<string, typeof patients>();
  for (const patient of patients) {
    const key = normalizePhoneKey(patient.phone) || normalizePhoneKey(patient.mobilePhone);
    if (!key) continue;
    const list = groups.get(key) || [];
    list.push(patient);
    groups.set(key, list);
  }

  return Array.from(groups.entries())
    .filter(([, items]) => items.length > 1)
    .map(([phoneKey, items]) => {
      const sorted = [...items].sort((a, b) => {
        const aScore =
          a._count.treatmentPlans * 5 +
          a._count.collections * 4 +
          a._count.appointments * 3 +
          a._count.visits * 2;
        const bScore =
          b._count.treatmentPlans * 5 +
          b._count.collections * 4 +
          b._count.appointments * 3 +
          b._count.visits * 2;
        if (aScore !== bScore) return bScore - aScore;
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      });
      return {
        phoneKey,
        count: items.length,
        suggestedPrimaryId: sorted[0].id,
        patients: sorted,
      };
    })
    .sort((a, b) => b.count - a.count);
}

export async function mergePatientsIntoPrimary(primaryPatientId: string, mergePatientIds: string[]) {
  const uniqueMergeIds = Array.from(new Set(mergePatientIds)).filter((id) => id && id !== primaryPatientId);
  if (uniqueMergeIds.length === 0) {
    return { primaryPatientId, mergedCount: 0 };
  }

  return prisma.$transaction(async (tx) => {
    const primary = await tx.patient.findUnique({
      where: { id: primaryPatientId },
      include: { medicalRecord: true },
    });
    if (!primary) throw new Error('Ana hasta kaydı bulunamadı');

    const duplicates = await tx.patient.findMany({
      where: { id: { in: uniqueMergeIds } },
      include: { medicalRecord: true, toothFindings: true },
      orderBy: { createdAt: 'asc' },
    });
    if (duplicates.length === 0) {
      return { primaryPatientId, mergedCount: 0 };
    }

    const dupIds = duplicates.map((d) => d.id);

    // Re-point standard relations
    await tx.appointment.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.patientVisit.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.treatmentPlan.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.lead.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.leadSubmission.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.collection.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.diagnosis.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.treatmentRecord.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.prescription.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.clinicalNote.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.contact.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.conversation.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.callLog.updateMany({ where: { patientId: { in: dupIds } }, data: { patientId: primary.id } });
    await tx.commission.updateMany({
      where: { doctorPatientId: { in: dupIds } },
      data: { doctorPatientId: primary.id },
    });
    await tx.commission.updateMany({
      where: { salesPatientId: { in: dupIds } },
      data: { salesPatientId: primary.id },
    });
    await tx.patient.updateMany({
      where: { referencePatientId: { in: dupIds } },
      data: { referencePatientId: primary.id },
    });

    // Merge toothFindings (respect unique [patientId, toothNo])
    const existingFindings = await tx.toothFinding.findMany({
      where: { patientId: primary.id },
      select: { toothNo: true },
    });
    const existingTeeth = new Set(existingFindings.map((f) => f.toothNo));
    for (const dup of duplicates) {
      for (const finding of dup.toothFindings) {
        if (!existingTeeth.has(finding.toothNo)) {
          await tx.toothFinding.update({
            where: { id: finding.id },
            data: { patientId: primary.id },
          });
          existingTeeth.add(finding.toothNo);
        } else {
          await tx.toothFinding.delete({ where: { id: finding.id } });
        }
      }
    }

    // Merge medical records without losing text
    const combineField = (a?: string | null, b?: string | null) => {
      const aa = (a || '').trim();
      const bb = (b || '').trim();
      if (!aa) return bb || null;
      if (!bb || aa.includes(bb)) return aa;
      return `${aa}\n---\n${bb}`;
    };

    let mergedMed = primary.medicalRecord
      ? {
          allergies: primary.medicalRecord.allergies,
          chronicDiseases: primary.medicalRecord.chronicDiseases,
          medications: primary.medicalRecord.medications,
          notes: primary.medicalRecord.notes,
          dentalChart: primary.medicalRecord.dentalChart,
        }
      : null;

    for (const dup of duplicates) {
      if (dup.medicalRecord) {
        if (!mergedMed) {
          mergedMed = {
            allergies: dup.medicalRecord.allergies,
            chronicDiseases: dup.medicalRecord.chronicDiseases,
            medications: dup.medicalRecord.medications,
            notes: dup.medicalRecord.notes,
            dentalChart: dup.medicalRecord.dentalChart,
          };
        } else {
          mergedMed = {
            allergies: combineField(mergedMed.allergies, dup.medicalRecord.allergies),
            chronicDiseases: combineField(mergedMed.chronicDiseases, dup.medicalRecord.chronicDiseases),
            medications: combineField(mergedMed.medications, dup.medicalRecord.medications),
            notes: combineField(mergedMed.notes, dup.medicalRecord.notes),
            dentalChart: mergedMed.dentalChart ?? dup.medicalRecord.dentalChart,
          };
        }
        await tx.medicalRecord.delete({ where: { id: dup.medicalRecord.id } });
      }
    }

    if (mergedMed) {
      await tx.medicalRecord.upsert({
        where: { patientId: primary.id },
        update: {
          allergies: mergedMed.allergies,
          chronicDiseases: mergedMed.chronicDiseases,
          medications: mergedMed.medications,
          notes: mergedMed.notes,
          dentalChart: (mergedMed.dentalChart as Prisma.InputJsonValue) ?? undefined,
        },
        create: {
          patientId: primary.id,
          allergies: mergedMed.allergies,
          chronicDiseases: mergedMed.chronicDiseases,
          medications: mergedMed.medications,
          notes: mergedMed.notes,
          dentalChart: (mergedMed.dentalChart as Prisma.InputJsonValue) ?? undefined,
        },
      });
    }

    // Backfill demographics & sum balance
    let totalBalance = Number(primary.balance || 0);
    const backfill: Prisma.PatientUpdateInput = {};
    for (const dup of duplicates) {
      totalBalance += Number(dup.balance || 0);
      if (!primary.email && !backfill.email && dup.email) backfill.email = dup.email;
      if (!primary.mobilePhone && !backfill.mobilePhone && dup.mobilePhone) backfill.mobilePhone = dup.mobilePhone;
      if (!primary.wiredPhone && !backfill.wiredPhone && dup.wiredPhone) backfill.wiredPhone = dup.wiredPhone;
      if (!primary.birthDate && !backfill.birthDate && dup.birthDate) backfill.birthDate = dup.birthDate;
      if (!primary.gender && !backfill.gender && dup.gender) backfill.gender = dup.gender;
      if (!primary.address && !backfill.address && dup.address) backfill.address = dup.address;
      if (!primary.city && !backfill.city && dup.city) backfill.city = dup.city;
      if (!primary.town && !backfill.town && dup.town) backfill.town = dup.town;
      if (!primary.notes && !backfill.notes && dup.notes) backfill.notes = dup.notes;
    }

    await tx.patient.update({
      where: { id: primary.id },
      data: { ...backfill, balance: totalBalance },
    });

    await tx.patient.deleteMany({ where: { id: { in: dupIds } } });

    return { primaryPatientId: primary.id, mergedCount: dupIds.length };
  });
}

export async function mergeAllDuplicatePatients() {
  const groups = await findDuplicatePatientGroups();
  let mergedGroups = 0;
  let mergedPatients = 0;

  for (const group of groups) {
    const mergeIds = group.patients.filter((p) => p.id !== group.suggestedPrimaryId).map((p) => p.id);
    if (mergeIds.length === 0) continue;
    const res = await mergePatientsIntoPrimary(group.suggestedPrimaryId, mergeIds);
    mergedGroups += 1;
    mergedPatients += res.mergedCount;
  }

  return { mergedGroups, mergedPatients };
}
