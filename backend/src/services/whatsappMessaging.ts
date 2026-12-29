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

export type WaApiCategoryKey = 'UTILITY' | 'AUTHENTICATION' | 'MARKETING';

export type WaApiCategoryConfig = {
  enabled: boolean;
  dailyQuota: number;
  monthlyQuota: number;
  metaTemplateName: string;
  metaTemplateLang: string;
  allowOutside24h: boolean;
};

export type WaApiCategoriesConfig = Record<WaApiCategoryKey, WaApiCategoryConfig>;

export const WA_API_CATEGORY_LABELS: Record<WaApiCategoryKey, string> = {
  UTILITY: 'Bilgi Mesajları',
  AUTHENTICATION: 'OTP / Doğrulama Mesajları',
  MARKETING: 'Pazarlama Mesajları',
};

export const DEFAULT_WA_API_CATEGORIES: WaApiCategoriesConfig = {
  UTILITY: {
    enabled: true,
    dailyQuota: 500,
    monthlyQuota: 10000,
    metaTemplateName: '',
    metaTemplateLang: 'tr',
    allowOutside24h: true,
  },
  AUTHENTICATION: {
    enabled: true,
    dailyQuota: 200,
    monthlyQuota: 5000,
    metaTemplateName: '',
    metaTemplateLang: 'tr',
    allowOutside24h: true,
  },
  MARKETING: {
    enabled: false,
    dailyQuota: 100,
    monthlyQuota: 2000,
    metaTemplateName: '',
    metaTemplateLang: 'tr',
    allowOutside24h: false,
  },
};

function normalizeCategoriesConfig(raw: unknown): WaApiCategoriesConfig {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>;
  const build = (key: WaApiCategoryKey): WaApiCategoryConfig => {
    const def = DEFAULT_WA_API_CATEGORIES[key];
    const item = src[key] && typeof src[key] === 'object' ? src[key] : {};
    return {
      enabled: typeof item.enabled === 'boolean' ? item.enabled : def.enabled,
      dailyQuota: Math.max(0, Number.isFinite(Number(item.dailyQuota)) ? Math.floor(Number(item.dailyQuota)) : def.dailyQuota),
      monthlyQuota: Math.max(0, Number.isFinite(Number(item.monthlyQuota)) ? Math.floor(Number(item.monthlyQuota)) : def.monthlyQuota),
      metaTemplateName: typeof item.metaTemplateName === 'string' ? item.metaTemplateName.trim() : def.metaTemplateName,
      metaTemplateLang: typeof item.metaTemplateLang === 'string' && item.metaTemplateLang.trim() ? item.metaTemplateLang.trim() : def.metaTemplateLang,
      allowOutside24h: typeof item.allowOutside24h === 'boolean' ? item.allowOutside24h : def.allowOutside24h,
    };
  };
  return {
    UTILITY: build('UTILITY'),
    AUTHENTICATION: build('AUTHENTICATION'),
    MARKETING: build('MARKETING'),
  };
}

function getIstanbulDayAndMonthStart(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Istanbul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const year = parts.find((p) => p.type === 'year')?.value || String(now.getUTCFullYear());
  const month = parts.find((p) => p.type === 'month')?.value || String(now.getUTCMonth() + 1).padStart(2, '0');
  const day = parts.find((p) => p.type === 'day')?.value || String(now.getUTCDate()).padStart(2, '0');
  // Europe/Istanbul is UTC+03:00 year-round
  const dayStart = new Date(`${year}-${month}-${day}T00:00:00+03:00`);
  const monthStart = new Date(`${year}-${month}-01T00:00:00+03:00`);
  return { dayStart, monthStart };
}

export async function getWaApiCategoryUsage(): Promise<Record<WaApiCategoryKey, { today: number; month: number }>> {
  const { dayStart, monthStart } = getIstanbulDayAndMonthStart();
  const baseWhere = {
    direction: 'OUTBOUND' as const,
    channelType: 'WHATSAPP' as const,
    status: { in: ['SENT' as const, 'DELIVERED' as const, 'READ' as const] },
    waCategory: { in: ['UTILITY', 'AUTHENTICATION', 'MARKETING'] },
  };
  const [todayGroups, monthGroups] = await Promise.all([
    prisma.message.groupBy({
      by: ['waCategory'],
      where: { ...baseWhere, sentAt: { gte: dayStart } },
      _count: { _all: true },
    }),
    prisma.message.groupBy({
      by: ['waCategory'],
      where: { ...baseWhere, sentAt: { gte: monthStart } },
      _count: { _all: true },
    }),
  ]);
  const result: Record<WaApiCategoryKey, { today: number; month: number }> = {
    UTILITY: { today: 0, month: 0 },
    AUTHENTICATION: { today: 0, month: 0 },
    MARKETING: { today: 0, month: 0 },
  };
  for (const row of todayGroups) {
    const k = row.waCategory as WaApiCategoryKey;
    if (k in result) result[k].today = row._count._all;
  }
  for (const row of monthGroups) {
    const k = row.waCategory as WaApiCategoryKey;
    if (k in result) result[k].month = row._count._all;
  }
  return result;
}

export async function assertWaApiCategoryQuota(
  category: WaApiCategoryKey,
  categories: WaApiCategoriesConfig
) {
  const cfg = categories[category];
  const label = WA_API_CATEGORY_LABELS[category];
  if (!cfg.enabled) {
    const err = new Error(`"${label}" WhatsApp API mesaj kategorisi ayarlarda devre dışı bırakılmış.`);
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  const usage = (await getWaApiCategoryUsage())[category];
  if (cfg.dailyQuota > 0 && usage.today >= cfg.dailyQuota) {
    const err = new Error(`Günlük "${label}" WhatsApp API kotası doldu (${usage.today}/${cfg.dailyQuota}).`);
    (err as Error & { statusCode?: number }).statusCode = 429;
    throw err;
  }
  if (cfg.monthlyQuota > 0 && usage.month >= cfg.monthlyQuota) {
    const err = new Error(`Aylık "${label}" WhatsApp API kotası doldu (${usage.month}/${cfg.monthlyQuota}).`);
    (err as Error & { statusCode?: number }).statusCode = 429;
    throw err;
  }
}

export async function listWhatsAppApiChannels() {
  return prisma.messagingChannel.findMany({
    where: {
      type: 'WHATSAPP',
      isActive: true,
      provider: { in: ['META_CLOUD', 'OKLIVA_META_HUB'] },
    },
    orderBy: [{ createdAt: 'asc' }],
  });
}

// Strictly returns WhatsApp Cloud API channels (META_CLOUD / OKLIVA_META_HUB). NEVER returns WA_QR_BRIDGE.
export async function findActiveWhatsAppApiChannel(channelId?: string | null) {
  if (channelId) {
    const ch = await prisma.messagingChannel.findUnique({ where: { id: channelId } });
    if (!ch || ch.type !== 'WHATSAPP') {
      const err = new Error('Seçilen WhatsApp API kanalı bulunamadı.');
      (err as Error & { statusCode?: number }).statusCode = 404;
      throw err;
    }
    if (ch.provider === 'WA_QR_BRIDGE') {
      const err = new Error(
        'Otomatik hatırlatmalar ve sunucu taraflı WhatsApp gönderimleri yalnızca WhatsApp Cloud API üzerinden yapılabilir; QR bağlantısı kullanılamaz.'
      );
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    if (!ch.isActive) {
      const err = new Error('Seçilen WhatsApp API kanalı pasif durumda.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    return ch;
  }

  const [settings, apiChannels] = await Promise.all([
    prisma.clinicAutomationSettings.findUnique({ where: { key: 'default' } }),
    listWhatsAppApiChannels(),
  ]);
  if (apiChannels.length === 0) return null;
  if (settings?.waDefaultApiChannelId) {
    const matched = apiChannels.find((c) => c.id === settings.waDefaultApiChannelId);
    if (matched) return matched;
  }
  return (
    apiChannels.find((c) => c.provider === 'OKLIVA_META_HUB') ||
    apiChannels.find((c) => c.provider === 'META_CLOUD') ||
    apiChannels[0]
  );
}

export async function getWhatsAppTemplateSettings() {
  const [row, apiChannels, waApiUsage] = await Promise.all([
    prisma.clinicAutomationSettings.findUnique({ where: { key: 'default' } }),
    listWhatsAppApiChannels(),
    getWaApiCategoryUsage(),
  ]);

  const waDefaultApiChannelId =
    row?.waDefaultApiChannelId && apiChannels.some((c) => c.id === row.waDefaultApiChannelId)
      ? row.waDefaultApiChannelId
      : apiChannels[0]?.id || null;

  const defaultChannel = apiChannels.find((c) => c.id === waDefaultApiChannelId) || null;
  const waApiCategoriesConfig = normalizeCategoriesConfig(row?.waApiCategoriesConfig);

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
    waDefaultApiChannelId,
    waApiCategoriesConfig,
    waApiUsage,
    defaults: DEFAULT_WA_TEMPLATES,
    apiChannels: apiChannels.map((c) => ({
      id: c.id,
      name: c.name,
      provider: c.provider,
      externalId: c.externalId,
      sessionStatus: c.sessionStatus,
      phoneNumber: c.phoneNumber,
      isConnected: c.isActive,
    })),
    channel: defaultChannel
      ? {
          id: defaultChannel.id,
          name: defaultChannel.name,
          provider: defaultChannel.provider,
          sessionStatus: defaultChannel.sessionStatus,
          phoneNumber: defaultChannel.phoneNumber,
          isConnected: defaultChannel.isActive,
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
  waDefaultApiChannelId?: string | null;
  waApiCategoriesConfig?: Partial<Record<WaApiCategoryKey, Partial<WaApiCategoryConfig>>>;
};

export async function saveWhatsAppTemplateSettings(input: SaveWhatsAppTemplateSettingsInput) {
  if (input.waDefaultApiChannelId) {
    await findActiveWhatsAppApiChannel(input.waDefaultApiChannelId);
  }

  let nextCategories: WaApiCategoriesConfig | undefined;
  if (input.waApiCategoriesConfig) {
    const existing = await prisma.clinicAutomationSettings.findUnique({ where: { key: 'default' } });
    const current = normalizeCategoriesConfig(existing?.waApiCategoriesConfig);
    const merged: Record<string, any> = { ...current };
    for (const key of ['UTILITY', 'AUTHENTICATION', 'MARKETING'] as WaApiCategoryKey[]) {
      if (input.waApiCategoriesConfig[key]) {
        merged[key] = { ...current[key], ...input.waApiCategoriesConfig[key] };
      }
    }
    nextCategories = normalizeCategoriesConfig(merged);
  }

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
      waDefaultApiChannelId: input.waDefaultApiChannelId || null,
      ...(nextCategories ? { waApiCategoriesConfig: nextCategories as unknown as Prisma.InputJsonValue } : {}),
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
      ...(input.waDefaultApiChannelId !== undefined
        ? { waDefaultApiChannelId: input.waDefaultApiChannelId || null }
        : {}),
      ...(nextCategories ? { waApiCategoriesConfig: nextCategories as unknown as Prisma.InputJsonValue } : {}),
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
  channelId?: string | null;
  category?: WaApiCategoryKey;
}) {
  const recipientId = formatWhatsAppRecipient(params.phone);
  if (!recipientId) {
    throw new Error('Geçerli bir WhatsApp telefon numarası bulunamadı');
  }

  const category: WaApiCategoryKey = params.category || 'UTILITY';
  const channel = await findActiveWhatsAppApiChannel(params.channelId);
  if (!channel) {
    const err = new Error(
      'Aktif WhatsApp Cloud API numarası bulunamadı. Otomatik hatırlatmalar ve sunucu gönderimleri için QR bağlantısı kullanılmaz; Entegrasyonlar → WhatsApp API bölümünden numara bağlayın.'
    );
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const settingsRow = await prisma.clinicAutomationSettings.findUnique({ where: { key: 'default' } });
  const categories = normalizeCategoriesConfig(settingsRow?.waApiCategoriesConfig);
  await assertWaApiCategoryQuota(category, categories);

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
      waCategory: category,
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
    channelId: channel.id,
    channelName: channel.name,
    phoneNumber: channel.phoneNumber,
    category,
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
  channelId?: string | null;
  category?: WaApiCategoryKey;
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
    channelId: params.channelId,
    category: params.category || 'UTILITY',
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
  channelId?: string | null;
  category?: WaApiCategoryKey;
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
    channelId: params.channelId,
    category: params.category || 'UTILITY',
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

    // Strictly use WhatsApp Cloud API (NEVER QR bridge) for automated server reminders.
    const channel = await findActiveWhatsAppApiChannel();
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
