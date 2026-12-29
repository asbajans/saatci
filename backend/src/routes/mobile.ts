import { Router, Response } from 'express';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { isMessagingEnabled } from '../lib/messaging';
import { getAccessibleChannelIds } from '../lib/channelAccess';
import { getLicenseState } from '../services/oklivaLicense';
import { asteriskAmi } from '../services/pbxService';

const router = Router();

router.use(authMiddleware);

const istanbulDateStr = (date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(date);

function getDayBounds(dateParam?: string) {
  const raw = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam) ? dateParam : istanbulDateStr();
  const start = new Date(`${raw}T00:00:00+03:00`);
  const end = new Date(start.getTime() + 86400000);
  return { date: raw, start, end };
}

type NeedsYouItem = {
  id: string;
  kind: 'UNREAD_MESSAGE' | 'AI_HANDOFF' | 'MISSED_CALL' | 'NEW_LEAD' | 'CALLBACK_DUE' | 'WAITING_VISIT' | 'PENDING_HANDOVER';
  title: string;
  subtitle: string;
  preview: string;
  channel?: string | null;
  createdAt: string;
  target: {
    screen: 'chat' | 'call' | 'lead' | 'patient' | 'today' | 'payments';
    id: string;
  };
};

router.get(
  '/today',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const userId = req.user!.id;
    const role = req.user!.role;
    const { date, start, end } = getDayBounds(typeof req.query.date === 'string' ? req.query.date : undefined);

    const canSeeLeadsCalls = ['ADMIN', 'CALL_CENTER', 'SALES'].includes(role);
    const canSeeFinance = ['ADMIN', 'BANKO'].includes(role);
    const isScopedStaff = role === 'DENTIST' || role === 'SALES';
    const messagingEnabled = isMessagingEnabled();

    const appointmentWhere = {
      appointmentDate: { gte: start, lt: end },
      ...(isScopedStaff ? { userId } : {}),
    };

    const visitWhere = {
      visitDate: { gte: start, lt: end },
      ...(isScopedStaff ? { appointment: { is: { userId } } } : {}),
    };

    const last24h = new Date(Date.now() - 86400000);
    const accessibleChannelIds = messagingEnabled ? await getAccessibleChannelIds(req.user!) : null;
    const convAccessWhere =
      accessibleChannelIds === null
        ? {}
        : { channelId: { in: accessibleChannelIds } };
    const canQueryConversations =
      messagingEnabled && (accessibleChannelIds === null || accessibleChannelIds.length > 0);

    const [
      appointments,
      visits,
      unreadNotifications,
      unreadMessagesCount,
      conversationsNeedingYou,
      missedCalls,
      missedCallsCount,
      newOrDueLeads,
      pendingHandovers,
      pendingHandoversCount,
      sipAccount,
      license,
    ] = await Promise.all([
      prisma.appointment.findMany({
        where: appointmentWhere,
        include: {
          patient: { select: { id: true, hastaNo: true, name: true, surname: true, phone: true } },
          lead: { select: { id: true, name: true, phone: true, source: true, status: true } },
          user: { select: { id: true, name: true, role: true } },
          visit: { select: { id: true, protokolNo: true, status: true, visitDate: true } },
        },
        orderBy: { appointmentDate: 'asc' },
        take: 150,
      }),
      prisma.patientVisit.findMany({
        where: visitWhere,
        include: {
          patient: { select: { id: true, hastaNo: true, name: true, surname: true, phone: true } },
          lead: { select: { id: true, name: true, phone: true, source: true } },
          appointment: {
            select: {
              id: true,
              randevuNo: true,
              type: true,
              procedureType: true,
              title: true,
              appointmentDate: true,
              duration: true,
              user: { select: { id: true, name: true, role: true } },
            },
          },
        },
        orderBy: { visitDate: 'desc' },
        take: 150,
      }),
      prisma.notification.count({ where: { userId, readAt: null } }),
      canQueryConversations
        ? prisma.conversation.count({ where: { unreadCount: { gt: 0 }, ...convAccessWhere } })
        : Promise.resolve(0),
      canQueryConversations
        ? prisma.conversation.findMany({
            where: {
              ...convAccessWhere,
              OR: [{ needsHumanAttention: true }, { unreadCount: { gt: 0 } }],
            },
            include: {
              channel: { select: { type: true, name: true } },
              contact: { select: { name: true, phone: true } },
              patient: { select: { id: true, name: true, surname: true } },
            },
            orderBy: [{ needsHumanAttention: 'desc' }, { lastMessageAt: 'desc' }],
            take: 6,
          })
        : Promise.resolve([]),
      canSeeLeadsCalls
        ? prisma.callLog.findMany({
            where: { status: 'MISSED', startedAt: { gte: last24h } },
            include: {
              patient: { select: { name: true, surname: true } },
              lead: { select: { name: true } },
            },
            orderBy: { startedAt: 'desc' },
            take: 4,
          })
        : Promise.resolve([]),
      canSeeLeadsCalls
        ? prisma.callLog.count({ where: { status: 'MISSED', startedAt: { gte: last24h } } })
        : Promise.resolve(0),
      canSeeLeadsCalls
        ? prisma.lead.findMany({
            where: {
              OR: [
                { status: 'NEW' },
                { status: 'CALLBACK', callbackAt: { lte: end } },
              ],
            },
            orderBy: [{ createdAt: 'desc' }],
            take: 5,
          })
        : Promise.resolve([]),
      canSeeFinance
        ? prisma.cashHandover.findMany({
            where: { status: 'PENDING', ...(role === 'BANKO' ? { toUserId: userId } : {}) },
            include: { fromUser: { select: { name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 3,
          })
        : Promise.resolve([]),
      canSeeFinance
        ? prisma.cashHandover.count({
            where: { status: 'PENDING', ...(role === 'BANKO' ? { toUserId: userId } : {}) },
          })
        : Promise.resolve(0),
      prisma.userSipAccount.findUnique({ where: { userId }, select: { isActive: true, sipExtension: true } }),
      getLicenseState().catch(() => null),
    ]);

    const activeVisit = visits.find((v) => v.status === 'IN_PROGRESS') || null;
    const activeSession = activeVisit
      ? {
          visitId: activeVisit.id,
          protokolNo: activeVisit.protokolNo,
          patientId: activeVisit.patientId,
          patientName: activeVisit.patient
            ? `${activeVisit.patient.name} ${activeVisit.patient.surname}`.trim()
            : activeVisit.lead?.name || 'Hasta',
          hastaNo: activeVisit.patient?.hastaNo || null,
          title:
            activeVisit.appointment?.procedureType ||
            activeVisit.appointment?.title ||
            activeVisit.notes ||
            'Aktif İşlem',
          staffName: activeVisit.appointment?.user?.name || null,
          startedAt: activeVisit.visitDate.toISOString(),
          duration: activeVisit.appointment?.duration || 30,
        }
      : null;

    const needsYou: NeedsYouItem[] = [];

    for (const conv of conversationsNeedingYou) {
      const displayName = conv.patient
        ? `${conv.patient.name} ${conv.patient.surname}`.trim()
        : conv.contact.name || conv.contact.phone || 'Kişi';
      needsYou.push({
        id: `conv-${conv.id}`,
        kind: conv.needsHumanAttention ? 'AI_HANDOFF' : 'UNREAD_MESSAGE',
        title: displayName,
        subtitle: conv.needsHumanAttention
          ? `AI Devir · ${conv.channel.type}`
          : `${conv.channel.type} · ${conv.unreadCount} yeni`,
        preview: conv.aiHandoffReason || conv.lastMessagePreview || 'Yeni mesaj',
        channel: conv.channel.type,
        createdAt: (conv.lastMessageAt || conv.updatedAt).toISOString(),
        target: { screen: 'chat', id: conv.id },
      });
    }

    for (const call of missedCalls) {
      const who = call.patient
        ? `${call.patient.name} ${call.patient.surname}`.trim()
        : call.lead?.name || call.fromNumber;
      needsYou.push({
        id: `call-${call.id}`,
        kind: 'MISSED_CALL',
        title: who,
        subtitle: 'Cevapsız Çağrı',
        preview: call.aiSummary || call.fromNumber,
        channel: 'PBX',
        createdAt: call.startedAt.toISOString(),
        target: { screen: 'call', id: call.id },
      });
    }

    for (const lead of newOrDueLeads) {
      const isDue = lead.status === 'CALLBACK';
      needsYou.push({
        id: `lead-${lead.id}`,
        kind: isDue ? 'CALLBACK_DUE' : 'NEW_LEAD',
        title: lead.name,
        subtitle: isDue ? 'Geri Arama Zamanı' : `Yeni Lead · ${lead.source}`,
        preview: lead.callbackNote || lead.description || lead.phone,
        channel: lead.source,
        createdAt: (isDue && lead.callbackAt ? lead.callbackAt : lead.createdAt).toISOString(),
        target: { screen: 'lead', id: lead.id },
      });
    }

    for (const visit of visits.filter((v) => v.status === 'WAITING').slice(0, 4)) {
      const who = visit.patient
        ? `${visit.patient.name} ${visit.patient.surname}`.trim()
        : visit.lead?.name || 'Hasta';
      needsYou.push({
        id: `visit-${visit.id}`,
        kind: 'WAITING_VISIT',
        title: who,
        subtitle: `Bekliyor · ${visit.protokolNo}`,
        preview: visit.appointment?.procedureType || visit.notes || 'Koltuğa alınmayı bekliyor',
        createdAt: visit.visitDate.toISOString(),
        target: visit.patientId ? { screen: 'patient', id: visit.patientId } : { screen: 'today', id: visit.id },
      });
    }

    for (const h of pendingHandovers) {
      needsYou.push({
        id: `handover-${h.id}`,
        kind: 'PENDING_HANDOVER',
        title: h.fromUser.name,
        subtitle: 'Kasa Teslimi Onayı',
        preview: `${Number(h.amount).toLocaleString('tr-TR')} TL`,
        createdAt: h.createdAt.toISOString(),
        target: { screen: 'payments', id: h.id },
      });
    }

    const walkInVisits = visits.filter((v) => !v.appointmentId);

    const visitsSummary = {
      today: visits.length,
      waiting: visits.filter((v) => v.status === 'WAITING').length,
      inProgress: visits.filter((v) => v.status === 'IN_PROGRESS').length,
      completed: visits.filter((v) => v.status === 'COMPLETED').length,
    };

    const amiStatus = asteriskAmi.getStatus();

    res.json({
      success: true,
      data: {
        date,
        activeSession,
        needsYou: needsYou.slice(0, 15),
        schedule: {
          appointments,
          walkInVisits,
        },
        visitsSummary,
        badges: {
          unreadMessages: unreadMessagesCount,
          unreadNotifications,
          missedCalls: missedCallsCount,
          waitingVisits: visitsSummary.waiting,
          pendingHandovers: pendingHandoversCount,
        },
        modules: {
          messagingEnabled,
          pbxConfigured: Boolean(amiStatus.configured || sipAccount?.isActive),
          sipConfigured: Boolean(sipAccount?.isActive && sipAccount.sipExtension),
          clinicCode: license?.clinicCode || null,
        },
      },
    });
  })
);

export default router;
