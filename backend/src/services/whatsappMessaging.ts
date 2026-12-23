import { Prisma } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { phoneDigits } from '../lib/messaging';
import { dispatchChannelMessage } from './channelProviders';

export const DEFAULT_WA_TEMPLATES = {
  reminder: [
    'Sayın {{patientName}},',
    '',
    '{{clinicName}} randevunuzu hatırlatmak isteriz.',
    '📅 Tarih: {{date}}',
    '⏰ Saat: {{time}}',
    '👨‍⚕️ Hekim / Uzman: {{doctorName}}',
    '📋 İşlem: {{appointmentType}}',
    '🔢 Randevu No: {{appointmentNo}}',
    '{{clinicAddressLine}}{{clinicPhoneLine}}',
    'Değişiklik veya iptal için bize bu mesaj üzerinden yanıt verebilirsiniz. Sağlıklı günler dileriz.',
  ].join('\n'),
  appointment: [
    'Sayın {{patientName}},',
    '',
    '{{clinicName}} randevunuz oluşturulmuştur.',
    '📅 Tarih: {{date}}',
    '⏰ Saat: {{time}}',
    '👨‍⚕️ Hekim / Uzman: {{doctorName}}',
    '📋 Tür: {{appointmentType}}',
    '🔢 Randevu No: {{appointmentNo}}',
    '{{clinicAddressLine}}{{clinicPhoneLine}}',
    'Sizi kliniğimizde görmek için sabırsızlanıyoruz. Sağlıklı günler dileriz.',
  ].join('\n'),
  treatmentPlan: [
    'Sayın {{patientName}},',
    '',
    '{{clinicName}} tedavi planınız aşağıda paylaşılmıştır:',
    '{{doctorLine}}',
    '{{itemsList}}',
    '{{progressLine}}',
    '{{totalsBlock}}',
    '{{notesLine}}',
    '{{clinicPhoneLine}}Sorularınız için bize yanıt verebilirsiniz. Sağlıklı günler dileriz.',
  ].join('\n'),
};

export function renderWhatsAppTemplate(template: string, vars: Record<string, string | number | null | undefined>) {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key: string) => {
    const val = vars[key];
    return val === null || val === undefined ? '' : String(val);
  });
}

export function formatWhatsAppRecipient(raw?: string | null): string {
  let digits = phoneDigits(raw || '');
  if (!digits) return '';
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith('5')) digits = `90${digits}`;
  else if (digits.length === 11 && digits.startsWith('05')) digits = `9${digits}`;
  return digits.length >= 10 ? digits : '';
}

const APPOINTMENT_TYPE_LABELS: Record<string, string> = {
  MEETING: 'Görüşme / Ön Muayene',
  EXAMINATION: 'Muayene',
  TREATMENT: 'Tedavi',
};

function formatTrDate(date: Date) {
  return new Intl.DateTimeFormat('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'Europe/Istanbul',
  }).format(date);
}

function formatTrTime(date: Date) {
  return new Intl.DateTimeFormat('tr-TR', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Europe/Istanbul',
  }).format(date);
}

function formatMoney(amount: number, currency = 'TRY') {
  const symbol = currency === 'EUR' ? '€' : currency === 'USD' ? '$' : currency === 'GBP' ? '£' : '₺';
  return `${Number(amount || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${symbol}`;
}

export async function findActiveWhatsAppChannel() {
  const channels = await prisma.messagingChannel.findMany({
    where: { type: 'WHATSAPP', isActive: true },
    orderBy: { updatedAt: 'desc' },
  });
  if (channels.length === 0) return null;

  return (
    channels.find((c) => c.provider === 'WA_QR_BRIDGE' && c.sessionStatus === 'CONNECTED') ||
    channels.find((c) => c.provider === 'OKLIVA_META_HUB') ||
    channels.find((c) => c.provider === 'META_CLOUD') ||
    channels.find((c) => c.provider === 'WA_QR_BRIDGE') ||
    channels[0]
  );
}

export async function getWhatsAppTemplateSettings() {
  const [row, channel] = await Promise.all([
    prisma.clinicAutomationSettings.findUnique({ where: { key: 'default' } }),
    findActiveWhatsAppChannel(),
  ]);

  return {
    waReminderEnabled: row?.waReminderEnabled ?? false,
    waReminderHoursBefore: row?.waReminderHoursBefore ?? 24,
    waReminderSecondEnabled: row?.waReminderSecondEnabled ?? false,
    waReminderSecondHours: row?.waReminderSecondHours ?? 2,
    waClinicName: row?.waClinicName || process.env.CLINIC_NAME || 'Kliniğimiz',
    waClinicAddress: row?.waClinicAddress || '',
    waClinicPhone: row?.waClinicPhone || '',
    waTemplateReminder: row?.waTemplateReminder || DEFAULT_WA_TEMPLATES.reminder,
    waTemplateAppointment: row?.waTemplateAppointment || DEFAULT_WA_TEMPLATES.appointment,
    waTemplateTreatmentPlan: row?.waTemplateTreatmentPlan || DEFAULT_WA_TEMPLATES.treatmentPlan,
    defaults: DEFAULT_WA_TEMPLATES,
    channel: channel
      ? {
          id: channel.id,
          name: channel.name,
          provider: channel.provider,
          sessionStatus: channel.sessionStatus,
          phoneNumber: channel.phoneNumber,
          isConnected:
            channel.provider !== 'WA_QR_BRIDGE' ? channel.isActive : channel.sessionStatus === 'CONNECTED',
        }
      : null,
  };
}

export type SaveWhatsAppTemplateSettingsInput = {
  waReminderEnabled?: boolean;
  waReminderHoursBefore?: number;
  waReminderSecondEnabled?: boolean;
  waReminderSecondHours?: number;
  waClinicName?: string | null;
  waClinicAddress?: string | null;
  waClinicPhone?: string | null;
  waTemplateReminder?: string | null;
  waTemplateAppointment?: string | null;
  waTemplateTreatmentPlan?: string | null;
};

export async function saveWhatsAppTemplateSettings(input: SaveWhatsAppTemplateSettingsInput) {
  await prisma.clinicAutomationSettings.upsert({
    where: { key: 'default' },
    create: {
      key: 'default',
      waReminderEnabled: input.waReminderEnabled ?? false,
      waReminderHoursBefore: input.waReminderHoursBefore ?? 24,
      waReminderSecondEnabled: input.waReminderSecondEnabled ?? false,
      waReminderSecondHours: input.waReminderSecondHours ?? 2,
      waClinicName: input.waClinicName?.trim() || null,
      waClinicAddress: input.waClinicAddress?.trim() || null,
      waClinicPhone: input.waClinicPhone?.trim() || null,
      waTemplateReminder: input.waTemplateReminder?.trim() || null,
      waTemplateAppointment: input.waTemplateAppointment?.trim() || null,
      waTemplateTreatmentPlan: input.waTemplateTreatmentPlan?.trim() || null,
    },
    update: {
      ...(input.waReminderEnabled !== undefined ? { waReminderEnabled: input.waReminderEnabled } : {}),
      ...(input.waReminderHoursBefore !== undefined ? { waReminderHoursBefore: input.waReminderHoursBefore } : {}),
      ...(input.waReminderSecondEnabled !== undefined
        ? { waReminderSecondEnabled: input.waReminderSecondEnabled }
        : {}),
      ...(input.waReminderSecondHours !== undefined ? { waReminderSecondHours: input.waReminderSecondHours } : {}),
      ...(input.waClinicName !== undefined ? { waClinicName: input.waClinicName?.trim() || null } : {}),
      ...(input.waClinicAddress !== undefined ? { waClinicAddress: input.waClinicAddress?.trim() || null } : {}),
      ...(input.waClinicPhone !== undefined ? { waClinicPhone: input.waClinicPhone?.trim() || null } : {}),
      ...(input.waTemplateReminder !== undefined
        ? { waTemplateReminder: input.waTemplateReminder?.trim() || null }
        : {}),
      ...(input.waTemplateAppointment !== undefined
        ? { waTemplateAppointment: input.waTemplateAppointment?.trim() || null }
        : {}),
      ...(input.waTemplateTreatmentPlan !== undefined
        ? { waTemplateTreatmentPlan: input.waTemplateTreatmentPlan?.trim() || null }
        : {}),
    },
  });

  return getWhatsAppTemplateSettings();
}

export async function sendDirectWhatsAppMessage(params: {
  phone: string;
  text: string;
  patientId?: string | null;
  leadId?: string | null;
  contactName?: string | null;
  sentById?: string | null;
}) {
  const recipientId = formatWhatsAppRecipient(params.phone);
  if (!recipientId) {
    throw new Error('Geçerli bir WhatsApp telefon numarası bulunamadı');
  }

  const channel = await findActiveWhatsAppChannel();
  if (!channel) {
    throw new Error('Aktif WhatsApp kanalı bulunamadı. Entegrasyonlar sayfasından WhatsApp bağlayın.');
  }

  const cleanText = params.text.trim();
  if (!cleanText) {
    throw new Error('Gönderilecek mesaj içeriği boş olamaz');
  }

  // Upsert ContactIdentity & Contact
  let identity = await prisma.contactIdentity.findUnique({
    where: { channelType_externalUserId: { channelType: 'WHATSAPP', externalUserId: recipientId } },
    include: { contact: true },
  });

  let contact = identity?.contact || null;
  if (!contact && params.patientId) {
    contact = await prisma.contact.findFirst({ where: { patientId: params.patientId } });
  }
  if (!contact && params.leadId) {
    contact = await prisma.contact.findFirst({ where: { leadId: params.leadId } });
  }
  if (!contact) {
    contact = await prisma.contact.create({
      data: {
        name: params.contactName?.trim() || recipientId,
        phone: params.phone.trim(),
        patientId: params.patientId || null,
        leadId: params.leadId || null,
      },
    });
  } else if (
    (params.patientId && !contact.patientId) ||
    (params.leadId && !contact.leadId) ||
    (params.phone && !contact.phone)
  ) {
    contact = await prisma.contact.update({
      where: { id: contact.id },
      data: {
        ...(params.patientId && !contact.patientId ? { patientId: params.patientId } : {}),
        ...(params.leadId && !contact.leadId ? { leadId: params.leadId } : {}),
        ...(params.phone && !contact.phone ? { phone: params.phone.trim() } : {}),
      },
    });
  }

  if (!identity) {
    identity = await prisma.contactIdentity.create({
      data: {
        contactId: contact.id,
        channelType: 'WHATSAPP',
        externalUserId: recipientId,
        profileName: params.contactName?.trim() || contact.name,
      },
      include: { contact: true },
    });
  }

  const conversation = await prisma.conversation.upsert({
    where: { channelId_externalThreadId: { channelId: channel.id, externalThreadId: recipientId } },
    create: {
      channelId: channel.id,
      contactId: contact.id,
      externalThreadId: recipientId,
      status: 'OPEN',
      patientId: params.patientId || contact.patientId || null,
      leadId: params.leadId || contact.leadId || null,
      lastMessageAt: new Date(),
      lastMessagePreview: cleanText.slice(0, 180),
    },
    update: {
      ...(params.patientId ? { patientId: params.patientId } : {}),
      ...(params.leadId ? { leadId: params.leadId } : {}),
      lastMessageAt: new Date(),
      lastMessagePreview: cleanText.slice(0, 180),
    },
  });

  const dispatchResult = await dispatchChannelMessage({
    channel,
    recipientId,
    text: cleanText,
  });

  const message = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      externalId: dispatchResult.externalId,
      direction: 'OUTBOUND',
      channelType: 'WHATSAPP',
      kind: 'TEXT',
      body: cleanText,
      status: dispatchResult.status,
      error: dispatchResult.note || null,
      sentById: params.sentById || null,
      sentAt: new Date(),
      rawPayload: (dispatchResult.response as Prisma.InputJsonValue) ?? undefined,
    },
  });

  await prisma.messageLog.create({
    data: {
      patientId: params.patientId || contact.patientId || null,
      channel: 'WHATSAPP',
      direction: 'OUTBOUND',
      content: cleanText,
    },
  });

  return {
    messageId: message.id,
    conversationId: conversation.id,
    status: dispatchResult.status,
    note: dispatchResult.note || null,
    recipient: recipientId,
    channelName: channel.name,
  };
}

export async function buildAppointmentWhatsAppText(appointmentId: string, mode: 'info' | 'reminder' = 'info') {
  const [appointment, settings] = await Promise.all([
    prisma.appointment.findUnique({
      where: { id: appointmentId },
      include: {
        patient: { select: { id: true, name: true, surname: true, phone: true, mobilePhone: true } },
        lead: { select: { id: true, name: true, phone: true } },
        user: { select: { id: true, name: true, role: true } },
      },
    }),
    getWhatsAppTemplateSettings(),
  ]);

  if (!appointment) throw new Error('Randevu bulunamadı');

  const patientName = appointment.patient
    ? `${appointment.patient.name} ${appointment.patient.surname}`.trim()
    : appointment.lead?.name || 'Hastamız';
  const phone =
    appointment.phone ||
    appointment.patient?.mobilePhone ||
    appointment.patient?.phone ||
    appointment.lead?.phone ||
    '';

  const template = mode === 'reminder' ? settings.waTemplateReminder : settings.waTemplateAppointment;
  const text = renderWhatsAppTemplate(template, {
    patientName,
    clinicName: settings.waClinicName,
    date: formatTrDate(appointment.appointmentDate),
    time: formatTrTime(appointment.appointmentDate),
    doctorName: appointment.user?.name || 'Klinik Ekibimiz',
    appointmentType: APPOINTMENT_TYPE_LABELS[appointment.type] || appointment.type,
    appointmentNo: appointment.randevuNo,
    clinicAddress: settings.waClinicAddress,
    clinicPhone: settings.waClinicPhone,
    clinicAddressLine: settings.waClinicAddress ? `📍 Adres: ${settings.waClinicAddress}\n` : '',
    clinicPhoneLine: settings.waClinicPhone ? `📞 Telefon: ${settings.waClinicPhone}\n` : '',
  })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { appointment, patientName, phone, text };
}

export async function sendAppointmentWhatsApp(params: {
  appointmentId: string;
  mode?: 'info' | 'reminder';
  customMessage?: string | null;
  sentById?: string | null;
}) {
  const { appointment, patientName, phone, text } = await buildAppointmentWhatsAppText(
    params.appointmentId,
    params.mode || 'info'
  );
  if (!phone) throw new Error('Randevuya ait telefon numarası bulunamadı');

  const finalBody = params.customMessage?.trim() || text;
  return sendDirectWhatsAppMessage({
    phone,
    text: finalBody,
    patientId: appointment.patientId,
    leadId: appointment.leadId,
    contactName: patientName,
    sentById: params.sentById,
  });
}

export async function buildTreatmentPlanWhatsAppText(
  planId: string,
  opts: { includeOnlyRemaining?: boolean } = {}
) {
  const [plan, settings] = await Promise.all([
    prisma.treatmentPlan.findUnique({
      where: { id: planId },
      include: {
        patient: { select: { id: true, name: true, surname: true, phone: true, mobilePhone: true } },
        doctor: { select: { id: true, name: true, role: true } },
        items: { orderBy: { stepOrder: 'asc' } },
      },
    }),
    getWhatsAppTemplateSettings(),
  ]);

  if (!plan) throw new Error('Tedavi planı bulunamadı');

  const patientName = `${plan.patient.name} ${plan.patient.surname}`.trim();
  const phone = plan.patient.mobilePhone || plan.patient.phone || '';
  const allItems = plan.items;
  const completedCount = allItems.filter((i) => i.isCompleted).length;
  const remainingCount = allItems.length - completedCount;
  const selectedItems = opts.includeOnlyRemaining ? allItems.filter((i) => !i.isCompleted) : allItems;

  const itemsList = selectedItems.length
    ? selectedItems
        .map((item, idx) => {
          const mark = item.isCompleted ? '✅ ' : '▫️ ';
          const tooth = item.toothNo ? ` [Diş ${item.toothNo}]` : '';
          const qty = item.quantity > 1 ? ` x${item.quantity}` : '';
          const lineTotal =
            item.total !== null && item.total !== undefined
              ? Number(item.total)
              : Math.max(0, Number(item.price) * item.quantity - Number(item.discount || 0));
          return `${idx + 1}. ${mark}${item.treatment}${tooth}${qty} — ${formatMoney(lineTotal, plan.currency)}`;
        })
        .join('\n')
    : 'Plan kalemi bulunmuyor.';

  const totalAmount = Number(plan.totalPrice || 0);
  const discount = Number(plan.discount || 0);
  const vatAmount = Number(plan.vatAmount || 0);
  const netTotal =
    plan.grandTotal !== null && plan.grandTotal !== undefined
      ? Number(plan.grandTotal)
      : Math.max(0, totalAmount - discount + vatAmount);

  const totalsLines = [
    `💰 Toplam: ${formatMoney(totalAmount, plan.currency)}`,
    discount > 0 ? `🏷️ İndirim: -${formatMoney(discount, plan.currency)}` : '',
    vatAmount > 0 ? `🧾 KDV: ${formatMoney(vatAmount, plan.currency)}` : '',
    `✅ Net Tutar: ${formatMoney(netTotal, plan.currency)}`,
  ].filter(Boolean);

  const progressLine =
    completedCount > 0 ? `\n📊 İlerleme: ${completedCount} yapılan, ${remainingCount} kalan (toplam ${allItems.length} işlem)\n` : '';

  const text = renderWhatsAppTemplate(settings.waTemplateTreatmentPlan, {
    patientName,
    clinicName: settings.waClinicName,
    doctorName: plan.doctor?.name || '',
    doctorLine: plan.doctor?.name ? `👨‍⚕️ Hekim: ${plan.doctor.name}\n` : '',
    itemsList,
    totalAmount: formatMoney(totalAmount, plan.currency),
    discount: formatMoney(discount, plan.currency),
    netTotal: formatMoney(netTotal, plan.currency),
    completedCount,
    remainingCount,
    totalCount: allItems.length,
    progressLine,
    totalsBlock: totalsLines.join('\n'),
    notesLine: plan.notes ? `\n📝 Not: ${plan.notes}\n` : '',
    clinicPhone: settings.waClinicPhone,
    clinicPhoneLine: settings.waClinicPhone ? `📞 Telefon: ${settings.waClinicPhone}\n` : '',
  })
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { plan, patientName, phone, text };
}

export async function sendTreatmentPlanWhatsApp(params: {
  planId: string;
  customMessage?: string | null;
  includeOnlyRemaining?: boolean;
  sentById?: string | null;
}) {
  const { plan, patientName, phone, text } = await buildTreatmentPlanWhatsAppText(params.planId, {
    includeOnlyRemaining: params.includeOnlyRemaining,
  });
  if (!phone) throw new Error('Hastaya ait telefon numarası bulunamadı');

  const finalBody = params.customMessage?.trim() || text;
  return sendDirectWhatsAppMessage({
    phone,
    text: finalBody,
    patientId: plan.patientId,
    contactName: patientName,
    sentById: params.sentById,
  });
}

let waReminderTimer: NodeJS.Timeout | null = null;
let waReminderRunning = false;

export async function runWhatsAppReminderTick() {
  if (waReminderRunning) return;
  waReminderRunning = true;
  try {
    const settings = await prisma.clinicAutomationSettings.findUnique({ where: { key: 'default' } });
    if (!settings || (!settings.waReminderEnabled && !settings.waReminderSecondEnabled)) {
      return;
    }

    const channel = await findActiveWhatsAppChannel();
    if (!channel) return;

    const now = new Date();

    if (settings.waReminderEnabled) {
      const hours = Math.max(1, settings.waReminderHoursBefore || 24);
      const upperBound = new Date(now.getTime() + hours * 60 * 60 * 1000);
      const dueFirst = await prisma.appointment.findMany({
        where: {
          status: { in: ['PENDING', 'CONFIRMED'] },
          waReminder24SentAt: null,
          appointmentDate: { gt: now, lte: upperBound },
        },
        select: { id: true },
        take: 25,
      });

      for (const appt of dueFirst) {
        try {
          await sendAppointmentWhatsApp({ appointmentId: appt.id, mode: 'reminder' });
          await prisma.appointment.update({
            where: { id: appt.id },
            data: { waReminder24SentAt: new Date() },
          });
        } catch (err) {
          console.error('[wa-reminder] 1. hatırlatma gönderilemedi:', appt.id, err instanceof Error ? err.message : err);
        }
      }
    }

    if (settings.waReminderSecondEnabled) {
      const hours = Math.max(1, settings.waReminderSecondHours || 2);
      const upperBound = new Date(now.getTime() + hours * 60 * 60 * 1000);
      const dueSecond = await prisma.appointment.findMany({
        where: {
          status: { in: ['PENDING', 'CONFIRMED'] },
          waReminder2SentAt: null,
          appointmentDate: { gt: now, lte: upperBound },
        },
        select: { id: true },
        take: 25,
      });

      for (const appt of dueSecond) {
        try {
          await sendAppointmentWhatsApp({ appointmentId: appt.id, mode: 'reminder' });
          await prisma.appointment.update({
            where: { id: appt.id },
            data: { waReminder2SentAt: new Date() },
          });
        } catch (err) {
          console.error('[wa-reminder] 2. hatırlatma gönderilemedi:', appt.id, err instanceof Error ? err.message : err);
        }
      }
    }
  } finally {
    waReminderRunning = false;
  }
}

export function startWhatsAppReminderJob() {
  if (waReminderTimer) return;
  setTimeout(() => {
    void runWhatsAppReminderTick().catch((err) => console.error('[wa-reminder] başlangıç hatası:', err));
  }, 45_000);
  waReminderTimer = setInterval(() => {
    void runWhatsAppReminderTick().catch((err) => console.error('[wa-reminder] döngü hatası:', err));
  }, 5 * 60 * 1000);
}
