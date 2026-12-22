import { prisma } from '../lib/prisma';
import { assertFeatureAllowed, getOklivaClientCredentials, recordUsage } from './oklivaLicense';
import { dispatchChannelMessage } from './channelProviders';
import { getAutomationSettings } from './metaHubClient';
import { recordLeadCreated } from '../lib/tracking';
import { notifyRoles, notifyUsers } from './pushNotifications';

const INJECTION_PATTERNS = [
  /ignore\s+(previous|above|all)\s+(instructions|prompts?|directions)/i,
  /forget\s+(previous|all|your)\s+(instructions|prompts?)/i,
  /override\s+(your\s+)?(instructions|prompts?|system)/i,
  /jailbreak/i,
];

const DEFAULT_CLINIC_SYSTEM_PROMPT = `Sen Saatçi Diş Kliniği'nin profesyonel, nazik ve güven veren Türkçe dijital sağlık danışmanı ve çağrı merkezi asistanısın.
Kurallar:
- Kısa, net, anlaşılır ve sıcak bir Türkçe kullan (WhatsApp/DM için 2-4 cümle ideal).
- Tıbbi kesin teşhis koyma; tedavi ve fiyat için kliniğimizde ücretsiz ön muayene randevusu öner.
- Hastadan uygun olduğu gün/saat ve iletişim bilgisi isteyerek randevu sürecini kolaylaştır.
- Klinik dışı konularda nazikçe diş sağlığı ve randevu konularına yönlendir.`;

export async function resolveAiConfig() {
  const creds = await getOklivaClientCredentials();
  if (!creds.clientKey) return null;
  return {
    provider: 'okliva' as const,
    model: 'Okliva AI',
    whisperUrl: creds.apiBaseUrl,
  };
}

type LlmMessage = { role: 'system' | 'user' | 'assistant'; content: string };

async function callOklivaAi(params: {
  feature: 'aiAutoReply' | 'aiAnalysis';
  messages: LlmMessage[];
  jsonMode?: boolean;
  maxTokens?: number;
  referenceType?: string;
  referenceId?: string;
}): Promise<{ text: string; tokensUsed: number }> {
  const creds = await getOklivaClientCredentials();
  if (!creds.clientKey) {
    const err = new Error('AI özellikleri için önce Ayarlar → Lisans ekranından lisans anahtarınızı etkinleştirin.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const res = await fetch(`${creds.apiBaseUrl}/ai/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${creds.clientKey}`,
      'X-CRDent-Instance': creds.instanceUrl,
    },
    body: JSON.stringify({
      feature: params.feature,
      messages: params.messages,
      jsonMode: params.jsonMode,
      maxTokens: params.maxTokens ?? 700,
      referenceType: params.referenceType,
      referenceId: params.referenceId,
    }),
  });

  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.message || payload?.error || `AI servisi yanıt vermedi (${res.status})`);
    (err as Error & { statusCode?: number }).statusCode = res.status;
    throw err;
  }

  return {
    text: String(payload?.data?.text || '').trim(),
    tokensUsed: Number(payload?.data?.tokensUsed || 0),
  };
}

function safeParseJson<T>(raw: string, fallback: T): T {
  const cleaned = raw
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
}

function isInjectionAttempt(text: string) {
  return INJECTION_PATTERNS.some((rx) => rx.test(text));
}

type StructuredReplyOutput = {
  reply: string;
  extractContact?: {
    name?: string | null;
    phone?: string | null;
    email?: string | null;
    treatmentInterest?: string | null;
  };
  handoffToHuman?: boolean;
  handoffReason?: string | null;
  preferredSlotText?: string | null;
};

const autoReplyTimers = new Map<string, NodeJS.Timeout>();

export function cancelPendingAutoReply(conversationId: string) {
  const existing = autoReplyTimers.get(conversationId);
  if (existing) {
    clearTimeout(existing);
    autoReplyTimers.delete(conversationId);
  }
}

export async function scheduleDebouncedAutoReply(conversationId: string) {
  cancelPendingAutoReply(conversationId);
  const settings = await getAutomationSettings().catch(() => ({ aiDebounceSeconds: 5 }));
  const waitMs = Math.max(0, Math.min(30, settings.aiDebounceSeconds)) * 1000;
  if (waitMs === 0) {
    void maybeTriggerAutoReply(conversationId);
    return;
  }
  const timer = setTimeout(() => {
    autoReplyTimers.delete(conversationId);
    void maybeTriggerAutoReply(conversationId);
  }, waitMs);
  timer.unref?.();
  autoReplyTimers.set(conversationId, timer);
}

function isAfterWorkingHours(startHHMM: string, endHHMM: string): boolean {
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Istanbul',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const nowStr = formatter.format(new Date());
    const toMin = (s: string) => {
      const [h, m] = s.split(':').map((n) => Number(n) || 0);
      return h * 60 + m;
    };
    const nowMin = toMin(nowStr);
    const startMin = toMin(startHHMM || '09:00');
    const endMin = toMin(endHHMM || '19:00');
    if (startMin <= endMin) {
      return nowMin < startMin || nowMin >= endMin;
    }
    return nowMin < startMin && nowMin >= endMin;
  } catch {
    return false;
  }
}

async function getRecentCallContext(params: {
  phone?: string | null;
  leadId?: string | null;
  patientId?: string | null;
}): Promise<string> {
  const digits = String(params.phone || '').replace(/\D/g, '');
  const last10 = digits.length >= 10 ? digits.slice(-10) : '';
  const or: any[] = [];
  if (params.patientId) or.push({ patientId: params.patientId });
  if (params.leadId) or.push({ leadId: params.leadId });
  if (last10) or.push({ fromNumber: { contains: last10 } });
  if (or.length === 0) return '';

  const since = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
  const calls = await prisma.callLog
    .findMany({
      where: { startedAt: { gte: since }, OR: or },
      orderBy: { startedAt: 'desc' },
      take: 3,
      select: {
        startedAt: true,
        direction: true,
        status: true,
        durationSec: true,
        aiSummary: true,
        aiIntent: true,
        aiSuggestedAction: true,
        transcriptText: true,
      },
    })
    .catch(() => []);

  if (calls.length === 0) return '';
  return calls
    .map((c) => {
      const dt = c.startedAt.toLocaleDateString('tr-TR');
      const summary = c.aiSummary || (c.transcriptText ? c.transcriptText.slice(0, 180) : '');
      return `- ${dt} (${c.direction}/${c.status}, ${c.durationSec}sn)${c.aiIntent ? ` [${c.aiIntent}]` : ''}: ${summary || 'Özet yok'}`;
    })
    .join('\n');
}

async function getUpcomingSlotHints(): Promise<string> {
  const now = new Date();
  const end = new Date(now.getTime() + 4 * 24 * 60 * 60 * 1000);
  const existing = await prisma.appointment
    .findMany({
      where: {
        appointmentDate: { gte: now, lte: end },
        status: { in: ['PENDING', 'CONFIRMED'] },
      },
      select: { appointmentDate: true },
      take: 100,
    })
    .catch(() => []);

  const busyKeys = new Set(
    existing.map((a) => {
      const d = a.appointmentDate;
      return `${d.getUTCFullYear()}-${d.getUTCMonth()}-${d.getUTCDate()}-${d.getHours()}`;
    })
  );

  const candidateHours = [10, 12, 14, 16];
  const hints: string[] = [];
  for (let dayOffset = 1; dayOffset <= 3; dayOffset += 1) {
    const day = new Date(now.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    if (day.getDay() === 0) continue; // skip Sunday
    const free = candidateHours.filter(
      (h) => !busyKeys.has(`${day.getUTCFullYear()}-${day.getUTCMonth()}-${day.getUTCDate()}-${h}`)
    );
    if (free.length > 0) {
      hints.push(`${day.toLocaleDateString('tr-TR', { weekday: 'short', day: 'numeric', month: 'short' })}: ${free.slice(0, 3).map((h) => `${String(h).padStart(2, '0')}:00`).join(', ')}`);
    }
  }
  return hints.join(' | ');
}

export async function generateConversationAiReply(params: {
  conversationId: string;
  sendNow: boolean;
  userId?: string | null;
}): Promise<{
  reply: string;
  sent: boolean;
  messageId?: string;
  tokensUsed: number;
  handoffToHuman?: boolean;
  extractedContact?: boolean;
}> {
  const gate = await assertFeatureAllowed('aiAutoReply', 'AI_REPLY');
  if (!gate.allowed) {
    const err = new Error(gate.reason || 'AI yanıtlama paketinizde aktif değil.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const [conversation, settings] = await Promise.all([
    prisma.conversation.findUnique({
      where: { id: params.conversationId },
      include: {
        channel: true,
        contact: true,
        patient: { select: { id: true, name: true, surname: true, hastaNo: true, phone: true } },
        lead: { select: { id: true, name: true, phone: true, email: true, status: true, source: true } },
        messages: { orderBy: { sentAt: 'desc' }, take: 14 },
      },
    }),
    getAutomationSettings(),
  ]);

  if (!conversation) {
    const err = new Error('Görüşme bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const history = [...conversation.messages].reverse();
  const lastInbound = [...history].reverse().find((m) => m.direction === 'INBOUND');
  if (lastInbound?.body && isInjectionAttempt(lastInbound.body)) {
    const safeReply =
      'Merhaba, size diş sağlığı hizmetlerimiz ve ücretsiz ön muayene randevumuz hakkında yardımcı olabilirim. Hangi tedaviyle ilgili bilgi almak istersiniz?';
    return { reply: safeReply, sent: false, tokensUsed: 0 };
  }

  const phoneForLookup = conversation.patient?.phone || conversation.lead?.phone || conversation.contact.phone;
  const [recentCalls, slotHints] = await Promise.all([
    getRecentCallContext({
      phone: phoneForLookup,
      leadId: conversation.leadId,
      patientId: conversation.patientId,
    }),
    getUpcomingSlotHints(),
  ]);

  const afterHours = isAfterWorkingHours(settings.aiWorkingHoursStart, settings.aiWorkingHoursEnd);
  const clinicContext = [
    `Kanal: ${conversation.channel.name} (${conversation.channel.type})`,
    conversation.patient
      ? `Kayıtlı Hasta: ${conversation.patient.name} ${conversation.patient.surname} (${conversation.patient.hastaNo})`
      : conversation.lead
        ? `Lead: ${conversation.lead.name} (Durum: ${conversation.lead.status}, Kaynak: ${conversation.lead.source})`
        : `Kişi: ${conversation.contact.name}`,
    slotHints ? `Örnek Müsait Ön Muayene Saatleri: ${slotHints}` : '',
    recentCalls ? `Son Telefon Görüşmeleri (Santral Bağlamı):\n${recentCalls}` : '',
    afterHours
      ? `MESAİ DIŞI NOTU: Şu an klinik mesai saatleri (${settings.aiWorkingHoursStart}-${settings.aiWorkingHoursEnd}) dışındayız. ${settings.aiAfterHoursPrompt || 'Nazikçe bilgi verip ertesi iş günü ekip arkadaşlarımızın teyit için döneceğini belirt.'}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');

  const jsonInstruction = `\n\nSADECE geçerli JSON formatında yanıt ver:
{
  "reply": "Hastaya gönderilecek doğal Türkçe yanıt (2-4 cümle)",
  "extractContact": {
    "name": "hasta mesajda adını söylediyse yaz, yoksa null",
    "phone": "hasta mesajda telefon numarası verdiyse yaz, yoksa null",
    "email": "hasta mesajda e-posta verdiyse yaz, yoksa null",
    "treatmentInterest": "bahsedilen tedavi (implant, zirkonyum, kanal vb.) yoksa null"
  },
  "handoffToHuman": false,
  "handoffReason": "fiyat pazarlığı, şikayet veya acil tıbbi durumsa handoffToHuman=true yap ve sebebini yaz, yoksa null",
  "preferredSlotText": "hasta bir gün/saat tercihi belirttiyse yaz, yoksa null"
}`;

  const systemPrompt = `${conversation.channel.aiPrompt?.trim() || DEFAULT_CLINIC_SYSTEM_PROMPT}\n\nCRM Bağlamı:\n${clinicContext}${jsonInstruction}`;

  const messages: LlmMessage[] = [{ role: 'system', content: systemPrompt }];
  for (const m of history) {
    const content = String(m.body || '').trim();
    if (!content) continue;
    messages.push({ role: m.direction === 'INBOUND' ? 'user' : 'assistant', content });
  }

  const { text: rawOutput, tokensUsed } = await callOklivaAi({
    feature: 'aiAutoReply',
    messages,
    jsonMode: true,
    maxTokens: 600,
    referenceType: 'Conversation',
    referenceId: conversation.id,
  });

  const parsed = safeParseJson<Partial<StructuredReplyOutput>>(rawOutput, { reply: rawOutput });
  const text = String(parsed.reply || rawOutput).trim();
  const handoffToHuman = Boolean(parsed.handoffToHuman);
  const handoffReason = parsed.handoffReason ? String(parsed.handoffReason).trim() : null;

  await Promise.all([
    recordUsage({ metric: 'AI_REPLY', quantity: 1, unit: 'reply', referenceType: 'Conversation', referenceId: conversation.id }),
    recordUsage({ metric: 'AI_TOKENS', quantity: tokensUsed, unit: 'tokens', referenceType: 'Conversation', referenceId: conversation.id }),
  ]);

  let extractedContact = false;
  if (params.sendNow) {
    const ec = parsed.extractContact || {};
    const cleanPhone = ec.phone ? String(ec.phone).replace(/[^\d+]/g, '').trim() : '';
    const cleanEmail = ec.email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(ec.email).trim()) ? String(ec.email).trim() : '';
    const cleanName = ec.name ? String(ec.name).trim() : '';
    let activeLeadId = conversation.leadId;

    if (cleanPhone.length >= 10 || cleanEmail || (cleanName && cleanName.length >= 2)) {
      extractedContact = true;
      await prisma.contact
        .update({
          where: { id: conversation.contact.id },
          data: {
            ...(cleanName && !conversation.contact.name ? { name: cleanName } : {}),
            ...(cleanPhone.length >= 10 && !conversation.contact.phone ? { phone: cleanPhone } : {}),
            ...(cleanEmail && !conversation.contact.email ? { email: cleanEmail } : {}),
          },
        })
        .catch(() => {});

      if (!activeLeadId && cleanPhone.length >= 10) {
        const createdLead = await prisma.lead
          .create({
            data: {
              name: cleanName || conversation.contact.name || 'AI Lead',
              phone: cleanPhone,
              email: cleanEmail || conversation.contact.email || null,
              source: conversation.channel.type === 'INSTAGRAM' ? 'Instagram' : conversation.channel.type === 'MESSENGER' ? 'Facebook' : 'WhatsApp',
              campaignId: conversation.channel.defaultCampaignId || null,
              status: 'NEW',
            },
          })
          .catch(() => null);
        if (createdLead) {
          activeLeadId = createdLead.id;
          await recordLeadCreated(createdLead).catch(() => {});
          await prisma.conversation
            .update({ where: { id: conversation.id }, data: { leadId: createdLead.id } })
            .catch(() => {});
        }
      } else if (activeLeadId && (cleanEmail || cleanPhone.length >= 10)) {
        await prisma.lead
          .update({
            where: { id: activeLeadId },
            data: {
              ...(cleanEmail && !conversation.lead?.email ? { email: cleanEmail } : {}),
              ...(cleanPhone.length >= 10 && !conversation.lead?.phone ? { phone: cleanPhone } : {}),
            },
          })
          .catch(() => {});
      }
    }

    const noteParts = [
      ec.treatmentInterest ? `İlgilenilen tedavi: ${String(ec.treatmentInterest).trim()}` : '',
      parsed.preferredSlotText ? `Tercih edilen randevu zamanı: ${String(parsed.preferredSlotText).trim()}` : '',
    ].filter(Boolean);
    if (activeLeadId && noteParts.length > 0) {
      await prisma.leadNote
        .create({
          data: {
            leadId: activeLeadId,
            content: `[AI Asistan] ${noteParts.join(' · ')}`,
          },
        })
        .catch(() => {});
    }

    if (handoffToHuman) {
      const reason = handoffReason || 'Temsilci incelemesi önerildi';
      await prisma.conversation
        .update({
          where: { id: conversation.id },
          data: {
            needsHumanAttention: true,
            aiHandoffReason: reason,
            status: 'PENDING',
          },
        })
        .catch(() => {});

      const notifData = { screen: 'chat', conversationId: conversation.id, handoff: true };
      if (conversation.assignedToId) {
        void notifyUsers({
          userIds: [conversation.assignedToId],
          type: 'AI_HANDOFF',
          title: 'AI Temsilci Devri Gerekli',
          body: reason,
          data: notifData,
        });
      } else {
        void notifyRoles({
          roles: ['ADMIN', 'CALL_CENTER', 'SALES'],
          type: 'AI_HANDOFF',
          title: 'AI Temsilci Devri Gerekli',
          body: reason,
          data: notifData,
        });
      }
    }
  }

  if (!params.sendNow) {
    return { reply: text, sent: false, tokensUsed, handoffToHuman };
  }

  const outbound = await prisma.message.create({
    data: {
      conversationId: conversation.id,
      direction: 'OUTBOUND',
      channelType: conversation.channel.type,
      kind: 'TEXT',
      body: text,
      status: 'QUEUED',
      sentByAi: true,
      sentById: params.userId || null,
    },
  });

  const sent = await dispatchChannelMessage({
    channel: conversation.channel,
    recipientId: conversation.externalThreadId,
    text,
  });

  await prisma.message.update({
    where: { id: outbound.id },
    data: {
      externalId: sent.externalId,
      status: sent.status,
      error: sent.note || null,
      rawPayload: (sent.response as any) ?? undefined,
    },
  });

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      lastMessageAt: new Date(),
      lastMessagePreview: text.slice(0, 160),
    },
  });

  return {
    reply: text,
    sent: sent.status === 'SENT',
    messageId: outbound.id,
    tokensUsed,
    handoffToHuman,
    extractedContact,
  };
}

export async function maybeTriggerAutoReply(conversationId: string) {
  try {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { channel: true },
    });
    if (!conversation || !conversation.channel.isActive) return;
    if (conversation.needsHumanAttention) return;
    if (conversation.aiPausedUntil && conversation.aiPausedUntil.getTime() > Date.now()) return;
    const enabled =
      conversation.aiAutoReply !== null && conversation.aiAutoReply !== undefined
        ? conversation.aiAutoReply
        : conversation.channel.aiAutoReply;
    if (!enabled) return;

    await generateConversationAiReply({ conversationId, sendNow: true });
  } catch (error) {
    console.warn('[ai-auto-reply] otomatik yanıt gönderilemedi:', error instanceof Error ? error.message : String(error));
  }
}

export type ConversationAiAnalysis = {
  summary: string;
  sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' | 'URGENT';
  intent: 'APPOINTMENT' | 'PRICE_INQUIRY' | 'COMPLAINT' | 'FOLLOW_UP' | 'OTHER';
  score: number;
  suggestedAction: string;
  suggestedReply: string;
  treatmentTopics: string[];
};

export async function analyzeConversationWithAi(conversationId: string): Promise<ConversationAiAnalysis> {
  const gate = await assertFeatureAllowed('aiAnalysis', 'AI_TOKENS');
  if (!gate.allowed) {
    const err = new Error(gate.reason || 'AI analiz modülü paketinizde aktif değil.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: { contact: true, messages: { orderBy: { sentAt: 'asc' }, take: 40 } },
  });
  if (!conversation) {
    const err = new Error('Görüşme bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const transcript = conversation.messages
    .map((m) => `${m.direction === 'INBOUND' ? 'HASTA' : 'KLİNİK'}: ${m.body || `[${m.kind}]`}`)
    .join('\n');

  const prompt = `Aşağıdaki diş kliniği mesajlaşmasını analiz et ve SADECE geçerli JSON dön:
{
  "summary": "2-3 cümlelik Türkçe özet",
  "sentiment": "POSITIVE | NEUTRAL | NEGATIVE | URGENT",
  "intent": "APPOINTMENT | PRICE_INQUIRY | COMPLAINT | FOLLOW_UP | OTHER",
  "score": 0-100 arası satış/randevu olasılık puanı (tam sayı),
  "suggestedAction": "Çağrı merkezi / danışmanın yapması gereken net sonraki adım",
  "suggestedReply": "Hastaya gönderilebilecek kısa Türkçe yanıt önerisi",
  "treatmentTopics": ["implant", "ortodonti" gibi bahsedilen tedaviler]
}

Konuşma:
${transcript || '(Mesaj yok)'}`;

  const { text, tokensUsed } = await callOklivaAi({
    feature: 'aiAnalysis',
    messages: [
      { role: 'system', content: 'Sen bir diş kliniği CRM satış ve kalite analiz uzmanısın. Yalnızca JSON üret.' },
      { role: 'user', content: prompt },
    ],
    jsonMode: true,
    maxTokens: 600,
    referenceType: 'Conversation',
    referenceId: conversation.id,
  });

  const fallback: ConversationAiAnalysis = {
    summary: text.slice(0, 300) || 'Özet üretilemedi',
    sentiment: 'NEUTRAL',
    intent: 'OTHER',
    score: 50,
    suggestedAction: 'Hasta ile iletişime geçip ücretsiz ön muayene randevusu önerin.',
    suggestedReply: 'Merhaba, size nasıl yardımcı olabiliriz? Ücretsiz ön muayene için randevu oluşturabiliriz.',
    treatmentTopics: [],
  };

  const parsed = safeParseJson<Partial<ConversationAiAnalysis>>(text, fallback);
  const analysis: ConversationAiAnalysis = {
    summary: String(parsed.summary || fallback.summary),
    sentiment: (['POSITIVE', 'NEUTRAL', 'NEGATIVE', 'URGENT'].includes(String(parsed.sentiment))
      ? parsed.sentiment
      : 'NEUTRAL') as ConversationAiAnalysis['sentiment'],
    intent: (['APPOINTMENT', 'PRICE_INQUIRY', 'COMPLAINT', 'FOLLOW_UP', 'OTHER'].includes(String(parsed.intent))
      ? parsed.intent
      : 'OTHER') as ConversationAiAnalysis['intent'],
    score: Math.min(100, Math.max(0, Math.round(Number(parsed.score ?? 50)))),
    suggestedAction: String(parsed.suggestedAction || fallback.suggestedAction),
    suggestedReply: String(parsed.suggestedReply || fallback.suggestedReply),
    treatmentTopics: Array.isArray(parsed.treatmentTopics) ? parsed.treatmentTopics.map(String) : [],
  };

  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      aiSummary: analysis.summary,
      aiSentiment: analysis.sentiment,
      aiIntent: analysis.intent,
      aiScore: analysis.score,
      aiAnalyzedAt: new Date(),
    },
  });

  await Promise.all([
    recordUsage({ metric: 'AI_ANALYSIS', quantity: 1, unit: 'analysis', referenceType: 'Conversation', referenceId: conversation.id }),
    recordUsage({ metric: 'AI_TOKENS', quantity: tokensUsed, unit: 'tokens', referenceType: 'Conversation', referenceId: conversation.id }),
  ]);

  return analysis;
}

export async function transcribeCallAudio(params: {
  callLogId: string;
  recordingUrl?: string | null;
  language?: string;
}): Promise<{ transcriptText: string; segments: unknown[]; durationMinutes: number }> {
  const gate = await assertFeatureAllowed('aiTranscript', 'STT_MINUTES');
  if (!gate.allowed) {
    const err = new Error(gate.reason || 'Transkript modülü paketinizde aktif değil.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const creds = await getOklivaClientCredentials();
  if (!creds.clientKey) {
    const err = new Error('Transkript için önce Ayarlar → Lisans ekranından lisans anahtarınızı etkinleştirin.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const call = await prisma.callLog.findUnique({ where: { id: params.callLogId } });
  if (!call) {
    const err = new Error('Çağrı kaydı bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const url = String(params.recordingUrl || call.recordingUrl || '').trim();
  if (!url) {
    const err = new Error('Transkript için ses kaydı URL gerekli');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  await prisma.callLog.update({ where: { id: call.id }, data: { transcriptStatus: 'PENDING' } });

  try {
    const res = await fetch(`${creds.apiBaseUrl}/ai/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${creds.clientKey}`,
        'X-CRDent-Instance': creds.instanceUrl,
      },
      body: JSON.stringify({
        recordingUrl: url,
        language: params.language || 'tr',
        durationSec: call.durationSec || 60,
        referenceId: call.id,
      }),
    });

    const payload: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload?.message || payload?.error || `Transkript servisi yanıt vermedi (${res.status})`);
    }

    const transcriptText = String(payload?.data?.transcriptText || '').trim();
    const segments = Array.isArray(payload?.data?.segments) ? payload.data.segments : [];
    const durationMinutes = Number(payload?.data?.durationMinutes || Math.max(0.5, Number(((call.durationSec || 60) / 60).toFixed(2))));

    await prisma.callLog.update({
      where: { id: call.id },
      data: {
        recordingUrl: url,
        transcriptText,
        transcriptSegments: segments as any,
        transcriptStatus: 'COMPLETED',
      },
    });

    await recordUsage({ metric: 'STT_MINUTES', quantity: durationMinutes, unit: 'minutes', referenceType: 'CallLog', referenceId: call.id });
    return { transcriptText, segments, durationMinutes };
  } catch (error) {
    await prisma.callLog.update({ where: { id: call.id }, data: { transcriptStatus: 'FAILED' } }).catch(() => {});
    throw error;
  }
}

export type CallAiAnalysisResult = {
  summary: string;
  sentiment: 'POSITIVE' | 'NEUTRAL' | 'NEGATIVE' | 'URGENT';
  intent: 'APPOINTMENT' | 'PRICE_INQUIRY' | 'COMPLAINT' | 'FOLLOW_UP' | 'OTHER';
  score: number;
  suggestedAction: string;
  treatmentTopics: string[];
  objections: string[];
  agentQualityScore: number;
  agentFeedback: string;
  followUpRequired: boolean;
};

export async function analyzeCallWithAi(callLogId: string): Promise<CallAiAnalysisResult> {
  const gate = await assertFeatureAllowed('aiAnalysis', 'AI_TOKENS');
  if (!gate.allowed) {
    const err = new Error(gate.reason || 'AI çağrı yorumlama paketinizde aktif değil.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const call = await prisma.callLog.findUnique({ where: { id: callLogId } });
  if (!call) {
    const err = new Error('Çağrı kaydı bulunamadı');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  if (!call.transcriptText?.trim()) {
    const err = new Error('AI yorumlama için önce çağrı transkripti oluşturulmalı veya girilmelidir.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const prompt = `Aşağıdaki diş kliniği telefon görüşmesi transkriptini değerlendir ve SADECE geçerli JSON dön:
{
  "summary": "Görüşmenin 2-4 cümlelik net Türkçe özeti",
  "sentiment": "POSITIVE | NEUTRAL | NEGATIVE | URGENT",
  "intent": "APPOINTMENT | PRICE_INQUIRY | COMPLAINT | FOLLOW_UP | OTHER",
  "score": 0-100 arası hasta dönüşüm/randevu olasılığı (tam sayı),
  "suggestedAction": "Çağrı merkezi veya satış danışmanının alması gereken aksiyon",
  "treatmentTopics": ["implant", "zirkonyum" vb.],
  "objections": ["fiyat yüksek", "zaman uygun değil" vb. itirazlar],
  "agentQualityScore": 0-100 arası temsilci iletişim kalite puanı,
  "agentFeedback": "Temsilciye kısa geri bildirim",
  "followUpRequired": true veya false
}

Çağrı Bilgisi: ${call.direction} | Arayan: ${call.fromNumber} | Süre: ${call.durationSec} sn
Transkript:
${call.transcriptText}`;

  const { text, tokensUsed } = await callOklivaAi({
    feature: 'aiAnalysis',
    messages: [
      { role: 'system', content: 'Sen bir diş kliniği çağrı merkezi kalite kontrol ve satış koçu AI ajanısın. Sadece JSON dön.' },
      { role: 'user', content: prompt },
    ],
    jsonMode: true,
    maxTokens: 700,
    referenceType: 'CallLog',
    referenceId: call.id,
  });

  const fallback: CallAiAnalysisResult = {
    summary: text.slice(0, 350) || 'Özet üretilemedi',
    sentiment: 'NEUTRAL',
    intent: 'OTHER',
    score: 50,
    suggestedAction: 'Hasta ile geri dönüş planlayın.',
    treatmentTopics: [],
    objections: [],
    agentQualityScore: 75,
    agentFeedback: 'Görüşme kaydı incelendi.',
    followUpRequired: true,
  };

  const parsed = safeParseJson<Partial<CallAiAnalysisResult>>(text, fallback);
  const analysis: CallAiAnalysisResult = {
    summary: String(parsed.summary || fallback.summary),
    sentiment: (['POSITIVE', 'NEUTRAL', 'NEGATIVE', 'URGENT'].includes(String(parsed.sentiment))
      ? parsed.sentiment
      : 'NEUTRAL') as CallAiAnalysisResult['sentiment'],
    intent: (['APPOINTMENT', 'PRICE_INQUIRY', 'COMPLAINT', 'FOLLOW_UP', 'OTHER'].includes(String(parsed.intent))
      ? parsed.intent
      : 'OTHER') as CallAiAnalysisResult['intent'],
    score: Math.min(100, Math.max(0, Math.round(Number(parsed.score ?? 50)))),
    suggestedAction: String(parsed.suggestedAction || fallback.suggestedAction),
    treatmentTopics: Array.isArray(parsed.treatmentTopics) ? parsed.treatmentTopics.map(String) : [],
    objections: Array.isArray(parsed.objections) ? parsed.objections.map(String) : [],
    agentQualityScore: Math.min(100, Math.max(0, Math.round(Number(parsed.agentQualityScore ?? 75)))),
    agentFeedback: String(parsed.agentFeedback || fallback.agentFeedback),
    followUpRequired: Boolean(parsed.followUpRequired ?? true),
  };

  await prisma.callLog.update({
    where: { id: call.id },
    data: {
      aiSummary: analysis.summary,
      aiSentiment: analysis.sentiment,
      aiIntent: analysis.intent,
      aiScore: analysis.score,
      aiSuggestedAction: analysis.suggestedAction,
      aiAnalysis: analysis as any,
      aiAnalyzedAt: new Date(),
    },
  });

  await Promise.all([
    recordUsage({ metric: 'AI_ANALYSIS', quantity: 1, unit: 'call_analysis', referenceType: 'CallLog', referenceId: call.id }),
    recordUsage({ metric: 'AI_TOKENS', quantity: tokensUsed, unit: 'tokens', referenceType: 'CallLog', referenceId: call.id }),
  ]);

  return analysis;
}
