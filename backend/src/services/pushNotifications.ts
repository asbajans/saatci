import { UserRole } from '@prisma/client';
import { prisma } from '../lib/prisma';

export type NotificationType =
  | 'INBOUND_MESSAGE'
  | 'AI_HANDOFF'
  | 'NEW_LEAD'
  | 'INCOMING_CALL'
  | 'MISSED_CALL'
  | 'PATIENT_ARRIVED'
  | 'PLAN_APPROVED'
  | 'PAYMENT_RECEIVED'
  | 'CASH_HANDOVER'
  | 'APPOINTMENT_REMINDER';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

type ExpoPushMessage = {
  to: string;
  sound?: 'default';
  title: string;
  body: string;
  data?: Record<string, unknown>;
  priority?: 'default' | 'normal' | 'high';
  channelId?: string;
};

async function sendExpoPushBatch(messages: ExpoPushMessage[]) {
  if (messages.length === 0) return;

  for (let i = 0; i < messages.length; i += 100) {
    const chunk = messages.slice(i, i + 100);
    try {
      const res = await fetch(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Accept-encoding': 'gzip, deflate',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(chunk),
      });
      if (!res.ok) {
        console.warn('[push] Expo Push API hatası:', res.status);
        continue;
      }
      const payload = (await res.json().catch(() => null)) as {
        data?: Array<{ status?: string; details?: { error?: string } }>;
      } | null;
      const tickets = Array.isArray(payload?.data) ? payload!.data : [];
      const invalidTokens: string[] = [];
      tickets.forEach((ticket, idx) => {
        if (ticket?.status === 'error' && ticket?.details?.error === 'DeviceNotRegistered') {
          const token = chunk[idx]?.to;
          if (token) invalidTokens.push(token);
        }
      });
      if (invalidTokens.length > 0) {
        await prisma.userDevice
          .updateMany({
            where: { expoPushToken: { in: invalidTokens } },
            data: { isActive: false },
          })
          .catch(() => {});
      }
    } catch (err) {
      console.warn('[push] gönderim başarısız:', err instanceof Error ? err.message : String(err));
    }
  }
}

export async function notifyUsers(params: {
  userIds: string[];
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  priority?: 'default' | 'normal' | 'high';
}) {
  const uniqueIds = Array.from(new Set(params.userIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  try {
    await prisma.notification.createMany({
      data: uniqueIds.map((userId) => ({
        userId,
        type: params.type,
        title: params.title,
        body: params.body,
        data: (params.data ?? undefined) as any,
      })),
    });

    const devices = await prisma.userDevice.findMany({
      where: {
        userId: { in: uniqueIds },
        isActive: true,
        expoPushToken: { not: null },
      },
      select: { expoPushToken: true },
    });

    const messages: ExpoPushMessage[] = devices
      .map((d) => d.expoPushToken)
      .filter((token): token is string => Boolean(token && token.startsWith('ExponentPushToken[')))
      .map((to) => ({
        to,
        sound: 'default',
        title: params.title,
        body: params.body,
        data: { type: params.type, ...(params.data || {}) },
        priority: params.priority || 'high',
        channelId: 'default',
      }));

    if (messages.length > 0) {
      void sendExpoPushBatch(messages);
    }
  } catch (err) {
    console.warn('[push] bildirim kaydedilemedi:', err instanceof Error ? err.message : String(err));
  }
}

export async function notifyRoles(params: {
  roles: UserRole[];
  excludeUserId?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  data?: Record<string, unknown>;
  priority?: 'default' | 'normal' | 'high';
}) {
  try {
    const users = await prisma.user.findMany({
      where: {
        role: { in: params.roles },
        ...(params.excludeUserId ? { id: { not: params.excludeUserId } } : {}),
      },
      select: { id: true },
    });
    if (users.length === 0) return;
    await notifyUsers({
      userIds: users.map((u) => u.id),
      type: params.type,
      title: params.title,
      body: params.body,
      data: params.data,
      priority: params.priority,
    });
  } catch (err) {
    console.warn('[push] rol bildirimi başarısız:', err instanceof Error ? err.message : String(err));
  }
}

let reminderTimer: NodeJS.Timeout | null = null;
const notifiedAppointmentIds = new Set<string>();

async function checkUpcomingAppointments() {
  try {
    const now = Date.now();
    const from = new Date(now + 10 * 60 * 1000);
    const to = new Date(now + 20 * 60 * 1000);

    const upcoming = await prisma.appointment.findMany({
      where: {
        appointmentDate: { gte: from, lte: to },
        status: { in: ['PENDING', 'CONFIRMED'] },
        userId: { not: null },
      },
      include: {
        patient: { select: { name: true, surname: true } },
        lead: { select: { name: true } },
      },
      take: 50,
    });

    for (const appt of upcoming) {
      if (!appt.userId || notifiedAppointmentIds.has(appt.id)) continue;
      notifiedAppointmentIds.add(appt.id);
      const who = appt.patient
        ? `${appt.patient.name} ${appt.patient.surname}`.trim()
        : appt.lead?.name || appt.title || 'Hasta';
      const timeStr = new Intl.DateTimeFormat('tr-TR', {
        timeZone: 'Europe/Istanbul',
        hour: '2-digit',
        minute: '2-digit',
      }).format(appt.appointmentDate);

      void notifyUsers({
        userIds: [appt.userId],
        type: 'APPOINTMENT_REMINDER',
        title: `Yaklaşan Randevu (${timeStr})`,
        body: `${who} · ${appt.randevuNo}`,
        data: { screen: 'today', appointmentId: appt.id, patientId: appt.patientId || undefined },
      });
    }

    // Prevent unbounded growth
    if (notifiedAppointmentIds.size > 2000) {
      notifiedAppointmentIds.clear();
    }
  } catch (err) {
    console.warn('[push] randevu hatırlatma kontrolü hatası:', err instanceof Error ? err.message : String(err));
  }
}

export function startAppointmentReminderJob() {
  if (reminderTimer) return;
  reminderTimer = setInterval(() => {
    void checkUpcomingAppointments();
  }, 5 * 60 * 1000);
}
