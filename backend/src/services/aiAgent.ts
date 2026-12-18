import { prisma } from '../lib/prisma';
import { decryptConfig } from '../lib/secrets';
import { assertFeatureAllowed, recordUsage } from './oklivaLicense';
import { dispatchChannelMessage } from './channelProviders';

export type AiProviderKind = 'openai' | 'gemini' | 'anthropic';

type ResolvedAiConfig = {
  provider: AiProviderKind;
  apiKey: string;
  model: string;
  baseUrl?: string;
  whisperUrl?: string;
};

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

export async function resolveAiConfig(): Promise<ResolvedAiConfig | null> {
  const integration = await prisma.integration.findFirst({
    where: { type: 'AI_PROVIDER' as any, isActive: true },
    orderBy: { createdAt: 'desc' },
  });

  if (integration) {
    const cfg = decryptConfig(integration.config);
    const provider = String(cfg.provider || 'openai').toLowerCase() as AiProviderKind;
    const apiKey = String(cfg.apiKey || '').trim();
    if (apiKey && ['openai', 'gemini', 'anthropic'].includes(provider)) {
      return {
        provider,
        apiKey,
        model:
          String(cfg.model || '').trim() ||
          (provider === 'openai'
            ? 'gpt-4o-mini'
            : provider === 'gemini'
              ? 'gemini-2.0-flash'
              : 'claude-3-5-sonnet-latest'),
        baseUrl: cfg.baseUrl ? String(cfg.baseUrl).trim().replace(/\/+$/, '') : undefined,
        whisperUrl: cfg.whisperUrl ? String(cfg.whisperUrl).trim().replace(/\/+$/, '') : undefined,
      };
    }
  }

  if (process.env.OPENAI_API_KEY?.trim()) {
    return {
      provider: 'openai',
      apiKey: process.env.OPENAI_API_KEY.trim(),
      model: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
      whisperUrl: process.env.WHISPER_SERVER_URL?.trim() || undefined,
    };
  }

  if (process.env.GEMINI_API_KEY?.trim()) {
    return {
      provider: 'gemini',
      apiKey: process.env.GEMINI_API_KEY.trim(),
      model: process.env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash',
      whisperUrl: process.env.WHISPER_SERVER_URL?.trim() || undefined,
    };
  }

  if (process.env.ANTHROPIC_API_KEY?.trim()) {
    return {
      provider: 'anthropic',
      apiKey: process.env.ANTHROPIC_API_KEY.trim(),
      model: process.env.ANTHROPIC_MODEL?.trim() || 'claude-3-5-sonnet-latest',
      whisperUrl: process.env.WHISPER_SERVER_URL?.trim() || undefined,
    };
  }

  return null;
}

type LlmMessage = { role: 'system' | 'user' | 'assistant'; content: string };

async function callLlm(params: {
  config: ResolvedAiConfig;
  messages: LlmMessage[];
  jsonMode?: boolean;
  maxTokens?: number;
}): Promise<{ text: string; tokensUsed: number }> {
  const { config, messages, jsonMode, maxTokens = 700 } = params;

  if (config.provider === 'openai') {
    const baseUrl = config.baseUrl || 'https://api.openai.com/v1';
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        messages,
        max_tokens: maxTokens,
        temperature: jsonMode ? 0.2 : 0.6,
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
      }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`OpenAI hatası (${res.status}): ${data?.error?.message || 'Yanıt alınamadı'}`);
    }
    const text = String(data?.choices?.[0]?.message?.content || '').trim();
    const tokensUsed = Number(data?.usage?.total_tokens || Math.ceil(text.length / 3));
    return { text, tokensUsed };
  }

  if (config.provider === 'gemini') {
    const systemMsg = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
    const contents = messages
      .filter((m) => m.role !== 'system')
      .map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.model)}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(systemMsg ? { systemInstruction: { parts: [{ text: systemMsg }] } } : {}),
        contents: contents.length ? contents : [{ role: 'user', parts: [{ text: 'Merhaba' }] }],
        generationConfig: {
          maxOutputTokens: maxTokens,
          temperature: jsonMode ? 0.2 : 0.6,
          ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`Gemini hatası (${res.status}): ${data?.error?.message || 'Yanıt alınamadı'}`);
    }
    const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    const tokensUsed = Number(
      data?.usageMetadata?.totalTokenCount || Math.ceil((systemMsg.length + text.length) / 3)
    );
    return { text, tokensUsed };
  }

  // Anthropic
  const systemMsg = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const anthropicMessages = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: m.content }));
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: maxTokens,
      system: systemMsg,
      messages: anthropicMessages.length ? anthropicMessages : [{ role: 'user', content: 'Merhaba' }],
    }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Anthropic hatası (${res.status}): ${data?.error?.message || 'Yanıt alınamadı'}`);
  }
  const text = String(data?.content?.[0]?.text || '').trim();
  const tokensUsed = Number(
    (data?.usage?.input_tokens || 0) + (data?.usage?.output_tokens || 0) || Math.ceil(text.length / 3)
  );
  return { text, tokensUsed };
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

export async function generateConversationAiReply(params: {
  conversationId: string;
  sendNow: boolean;
  userId?: string | null;
}): Promise<{ reply: string; sent: boolean; messageId?: string; tokensUsed: number }> {
  const gate = await assertFeatureAllowed('aiAutoReply', 'AI_REPLY');
  if (!gate.allowed) {
    const err = new Error(gate.reason || 'AI yanıtlama lisans kapsamında değil');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const aiConfig = await resolveAiConfig();
  if (!aiConfig) {
    const err = new Error('AI sağlayıcısı yapılandırılmamış. Entegrasyonlar → AI Sağlayıcı veya .env ayarlayın.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id: params.conversationId },
    include: {
      channel: true,
      contact: true,
      patient: { select: { name: true, surname: true, hastaNo: true } },
      lead: { select: { name: true, status: true, source: true } },
      messages: { orderBy: { sentAt: 'desc' }, take: 12 },
    },
  });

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

  const clinicContext = [
    `Kanal: ${conversation.channel.name} (${conversation.channel.type})`,
    conversation.patient
      ? `Kayıtlı Hasta: ${conversation.patient.name} ${conversation.patient.surname} (${conversation.patient.hastaNo})`
      : conversation.lead
        ? `Lead: ${conversation.lead.name} (Durum: ${conversation.lead.status}, Kaynak: ${conversation.lead.source})`
        : `Kişi: ${conversation.contact.name}`,
  ].join('\n');

  const systemPrompt = `${conversation.channel.aiPrompt?.trim() || DEFAULT_CLINIC_SYSTEM_PROMPT}\n\nCRM Bağlamı:\n${clinicContext}`;

  const messages: LlmMessage[] = [{ role: 'system', content: systemPrompt }];
  for (const m of history) {
    const content = String(m.body || '').trim();
    if (!content) continue;
    messages.push({
      role: m.direction === 'INBOUND' ? 'user' : 'assistant',
      content,
    });
  }

  const { text, tokensUsed } = await callLlm({ config: aiConfig, messages, maxTokens: 450 });

  await Promise.all([
    recordUsage({
      metric: 'AI_REPLY',
      quantity: 1,
      unit: 'reply',
      referenceType: 'Conversation',
      referenceId: conversation.id,
      metadata: { provider: aiConfig.provider, model: aiConfig.model, sendNow: params.sendNow },
    }),
    recordUsage({
      metric: 'AI_TOKENS',
      quantity: tokensUsed,
      unit: 'tokens',
      referenceType: 'Conversation',
      referenceId: conversation.id,
    }),
  ]);

  if (!params.sendNow) {
    return { reply: text, sent: false, tokensUsed };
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

  return { reply: text, sent: sent.status === 'SENT', messageId: outbound.id, tokensUsed };
}

export async function maybeTriggerAutoReply(conversationId: string) {
  try {
    const conversation = await prisma.conversation.findUnique({
      where: { id: conversationId },
      include: { channel: true },
    });
    if (!conversation || !conversation.channel.isActive) return;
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
    const err = new Error(gate.reason || 'AI analiz modülü lisans kapsamında değil');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const aiConfig = await resolveAiConfig();
  if (!aiConfig) {
    const err = new Error('AI sağlayıcısı yapılandırılmamış.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      contact: true,
      messages: { orderBy: { sentAt: 'asc' }, take: 40 },
    },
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

  const { text, tokensUsed } = await callLlm({
    config: aiConfig,
    messages: [
      { role: 'system', content: 'Sen bir diş kliniği CRM satış ve kalite analiz uzmanısın. Yalnızca JSON üret.' },
      { role: 'user', content: prompt },
    ],
    jsonMode: true,
    maxTokens: 600,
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
    recordUsage({
      metric: 'AI_ANALYSIS',
      quantity: 1,
      unit: 'analysis',
      referenceType: 'Conversation',
      referenceId: conversation.id,
    }),
    recordUsage({
      metric: 'AI_TOKENS',
      quantity: tokensUsed,
      unit: 'tokens',
      referenceType: 'Conversation',
      referenceId: conversation.id,
    }),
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
    const err = new Error(gate.reason || 'Transkript modülü lisans kapsamında değil');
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
    const err = new Error('Transkript için ses kaydı URL (recordingUrl) gerekli');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  await prisma.callLog.update({
    where: { id: call.id },
    data: { transcriptStatus: 'PENDING' },
  });

  try {
    const audioRes = await fetch(url);
    if (!audioRes.ok) {
      throw new Error(`Ses kaydı indirilemedi (${audioRes.status})`);
    }
    const audioBuffer = await audioRes.arrayBuffer();
    const contentType = audioRes.headers.get('content-type') || 'audio/mpeg';
    const ext = contentType.includes('wav') ? 'wav' : contentType.includes('ogg') ? 'ogg' : 'mp3';

    const aiConfig = await resolveAiConfig();
    const whisperServerUrl = (aiConfig?.whisperUrl || process.env.WHISPER_SERVER_URL || '').trim().replace(/\/+$/, '');
    const lang = params.language || 'tr';

    let transcriptText = '';
    let segments: unknown[] = [];

    if (whisperServerUrl) {
      const form = new FormData();
      form.append('audio_file', new Blob([audioBuffer], { type: contentType }), `call.${ext}`);
      const sttRes = await fetch(`${whisperServerUrl}/asr?output=json&language=${encodeURIComponent(lang)}`, {
        method: 'POST',
        body: form,
      });
      const sttData: any = await sttRes.json().catch(() => ({}));
      if (!sttRes.ok) {
        throw new Error(`Whisper sunucu hatası (${sttRes.status}): ${JSON.stringify(sttData).slice(0, 200)}`);
      }
      transcriptText = String(sttData?.text || '').trim();
      segments = Array.isArray(sttData?.segments) ? sttData.segments : [];
    } else if (aiConfig?.provider === 'openai' || process.env.OPENAI_API_KEY?.trim()) {
      const openAiKey = aiConfig?.provider === 'openai' ? aiConfig.apiKey : String(process.env.OPENAI_API_KEY).trim();
      const form = new FormData();
      form.append('file', new Blob([audioBuffer], { type: contentType }), `call.${ext}`);
      form.append('model', 'whisper-1');
      form.append('language', lang);
      form.append('response_format', 'verbose_json');
      const sttRes = await fetch('https://api.openai.com/v1/audio/transcriptions', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openAiKey}` },
        body: form,
      });
      const sttData: any = await sttRes.json().catch(() => ({}));
      if (!sttRes.ok) {
        throw new Error(`OpenAI Whisper hatası (${sttRes.status}): ${sttData?.error?.message || 'Hata'}`);
      }
      transcriptText = String(sttData?.text || '').trim();
      segments = Array.isArray(sttData?.segments) ? sttData.segments : [];
    } else {
      throw new Error('Transkript için WHISPER_SERVER_URL veya OPENAI_API_KEY tanımlı olmalıdır.');
    }

    const durationMinutes = Math.max(0.5, Number(((call.durationSec || 60) / 60).toFixed(2)));

    await prisma.callLog.update({
      where: { id: call.id },
      data: {
        recordingUrl: url,
        transcriptText,
        transcriptSegments: segments as any,
        transcriptStatus: 'COMPLETED',
      },
    });

    await recordUsage({
      metric: 'STT_MINUTES',
      quantity: durationMinutes,
      unit: 'minutes',
      referenceType: 'CallLog',
      referenceId: call.id,
    });

    return { transcriptText, segments, durationMinutes };
  } catch (error) {
    await prisma.callLog
      .update({
        where: { id: call.id },
        data: { transcriptStatus: 'FAILED' },
      })
      .catch(() => {});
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
    const err = new Error(gate.reason || 'AI çağrı yorumlama lisans kapsamında değil');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const aiConfig = await resolveAiConfig();
  if (!aiConfig) {
    const err = new Error('AI sağlayıcısı yapılandırılmamış.');
    (err as Error & { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const call = await prisma.callLog.findUnique({
    where: { id: callLogId },
    include: {
      patient: { select: { name: true, surname: true, hastaNo: true } },
      lead: { select: { name: true, status: true, source: true } },
    },
  });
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

  const { text, tokensUsed } = await callLlm({
    config: aiConfig,
    messages: [
      { role: 'system', content: 'Sen bir diş kliniği çağrı merkezi kalite kontrol ve satış koçu AI ajanısın. Sadece JSON dön.' },
      { role: 'user', content: prompt },
    ],
    jsonMode: true,
    maxTokens: 700,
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
    recordUsage({
      metric: 'AI_ANALYSIS',
      quantity: 1,
      unit: 'call_analysis',
      referenceType: 'CallLog',
      referenceId: call.id,
    }),
    recordUsage({
      metric: 'AI_TOKENS',
      quantity: tokensUsed,
      unit: 'tokens',
      referenceType: 'CallLog',
      referenceId: call.id,
    }),
  ]);

  return analysis;
}
