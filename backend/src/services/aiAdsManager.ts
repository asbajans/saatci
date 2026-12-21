import { prisma } from '../lib/prisma';
import { assertFeatureAllowed, getOklivaClientCredentials, recordUsage } from './oklivaLicense';
import { getAutomationSettings, metaHubFetchAdsOverview, metaHubMutateAdEntity } from './metaHubClient';

function safeNumber(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function extractMetaLeadsFromActions(actions: unknown): number {
  if (!Array.isArray(actions)) return 0;
  let total = 0;
  for (const a of actions) {
    const type = String(a?.action_type || '').toLowerCase();
    if (type === 'lead' || type.includes('onsite_conversion.lead_grouped')) {
      total = Math.max(total, safeNumber(a?.value));
    }
  }
  return total;
}

function dateRangeFromPreset(datePreset?: string, since?: string, until?: string): { start: Date; end: Date } {
  if (since && until) {
    const s = new Date(since);
    const e = new Date(until);
    if (!Number.isNaN(s.getTime()) && !Number.isNaN(e.getTime())) {
      e.setHours(23, 59, 59, 999);
      return { start: s, end: e };
    }
  }
  const end = new Date();
  const start = new Date();
  if (datePreset === 'last_7d') start.setDate(end.getDate() - 7);
  else if (datePreset === 'this_month') start.setDate(1);
  else start.setDate(end.getDate() - 30);
  start.setHours(0, 0, 0, 0);
  return { start, end };
}

export async function getCombinedAdsPerformanceReport(opts: {
  datePreset?: string;
  since?: string;
  until?: string;
}) {
  const overview = await metaHubFetchAdsOverview(opts);
  const { start, end } = dateRangeFromPreset(opts.datePreset, opts.since, opts.until);

  const [localCampaigns, leads] = await Promise.all([
    prisma.campaign.findMany({
      select: { id: true, name: true, externalId: true, channel: true },
    }),
    prisma.lead.findMany({
      where: { createdAt: { gte: start, lte: end } },
      select: {
        id: true,
        campaignId: true,
        patientId: true,
        status: true,
        appointments: { select: { id: true, status: true } },
        visits: { select: { id: true } },
      },
    }),
  ]);

  const patientIds = Array.from(new Set(leads.map((l) => l.patientId).filter((id): id is string => Boolean(id))));
  const plans = patientIds.length
    ? await prisma.treatmentPlan.findMany({
        where: {
          patientId: { in: patientIds },
          status: { in: ['APPROVED', 'IN_PROGRESS', 'COMPLETED'] },
        },
        select: {
          patientId: true,
          grandTotal: true,
          totalPrice: true,
          invoices: { select: { paidAmount: true } },
        },
      })
    : [];

  const revenueByPatient = new Map<string, { approvedValue: number; collectedRevenue: number; count: number }>();
  for (const p of plans) {
    const prev = revenueByPatient.get(p.patientId) || { approvedValue: 0, collectedRevenue: 0, count: 0 };
    const approved = safeNumber(p.grandTotal ?? p.totalPrice);
    const paid = p.invoices.reduce((acc, inv) => acc + safeNumber(inv.paidAmount), 0);
    revenueByPatient.set(p.patientId, {
      approvedValue: prev.approvedValue + approved,
      collectedRevenue: prev.collectedRevenue + paid,
      count: prev.count + 1,
    });
  }

  const campaignByExternal = new Map<string, string>();
  const campaignByName = new Map<string, string>();
  for (const c of localCampaigns) {
    if (c.externalId) campaignByExternal.set(String(c.externalId), c.id);
    campaignByName.set(c.name.trim().toLowerCase(), c.id);
  }

  const crmStatsByCampaign = new Map<
    string,
    {
      crmLeads: number;
      appointments: number;
      clinicVisits: number;
      approvedTreatments: number;
      approvedValue: number;
      collectedRevenue: number;
    }
  >();

  for (const lead of leads) {
    if (!lead.campaignId) continue;
    const s = crmStatsByCampaign.get(lead.campaignId) || {
      crmLeads: 0,
      appointments: 0,
      clinicVisits: 0,
      approvedTreatments: 0,
      approvedValue: 0,
      collectedRevenue: 0,
    };
    s.crmLeads += 1;
    if (lead.appointments.length > 0 || ['APPOINTMENT_BOOKED', 'CLINIC_VISIT', 'TREATMENT_APPROVED', 'SOLD'].includes(lead.status)) {
      s.appointments += 1;
    }
    if (lead.visits.length > 0 || ['CLINIC_VISIT', 'TREATMENT_APPROVED', 'SOLD'].includes(lead.status)) {
      s.clinicVisits += 1;
    }
    if (lead.patientId) {
      const rev = revenueByPatient.get(lead.patientId);
      if (rev) {
        s.approvedTreatments += rev.count;
        s.approvedValue += rev.approvedValue;
        s.collectedRevenue += rev.collectedRevenue;
      }
    }
    crmStatsByCampaign.set(lead.campaignId, s);
  }

  const insightByCampaign = new Map<string, any>();
  for (const row of overview.campaignInsights || []) {
    if (row?.campaign_id) insightByCampaign.set(String(row.campaign_id), row);
  }

  const combinedCampaigns = (overview.campaigns || []).map((c: any) => {
    const extId = String(c.id);
    const ins = insightByCampaign.get(extId) || {};
    const localId =
      campaignByExternal.get(extId) || campaignByName.get(String(c.name || '').trim().toLowerCase()) || null;
    const crm = localId
      ? crmStatsByCampaign.get(localId) || {
          crmLeads: 0,
          appointments: 0,
          clinicVisits: 0,
          approvedTreatments: 0,
          approvedValue: 0,
          collectedRevenue: 0,
        }
      : {
          crmLeads: 0,
          appointments: 0,
          clinicVisits: 0,
          approvedTreatments: 0,
          approvedValue: 0,
          collectedRevenue: 0,
        };

    const spend = safeNumber(ins.spend);
    const impressions = safeNumber(ins.impressions);
    const clicks = safeNumber(ins.clicks);
    const metaLeads = extractMetaLeadsFromActions(ins.actions);
    const dailyBudget = c.daily_budget ? safeNumber(c.daily_budget) / 100 : null;
    const roasBase = crm.collectedRevenue > 0 ? crm.collectedRevenue : crm.approvedValue;

    return {
      id: extId,
      localCampaignId: localId,
      name: String(c.name || extId),
      status: String(c.effective_status || c.status || 'UNKNOWN'),
      objective: c.objective || null,
      dailyBudget,
      spend,
      impressions,
      clicks,
      ctr: safeNumber(ins.ctr),
      cpc: safeNumber(ins.cpc),
      metaLeads,
      ...crm,
      costPerLead: crm.crmLeads > 0 ? spend / crm.crmLeads : metaLeads > 0 ? spend / metaLeads : 0,
      costPerAppointment: crm.appointments > 0 ? spend / crm.appointments : 0,
      realRoas: spend > 0 ? roasBase / spend : 0,
    };
  });

  const totals = combinedCampaigns.reduce(
    (acc: any, c: any) => ({
      spend: acc.spend + c.spend,
      impressions: acc.impressions + c.impressions,
      clicks: acc.clicks + c.clicks,
      metaLeads: acc.metaLeads + c.metaLeads,
      crmLeads: acc.crmLeads + c.crmLeads,
      appointments: acc.appointments + c.appointments,
      clinicVisits: acc.clinicVisits + c.clinicVisits,
      approvedTreatments: acc.approvedTreatments + c.approvedTreatments,
      approvedValue: acc.approvedValue + c.approvedValue,
      collectedRevenue: acc.collectedRevenue + c.collectedRevenue,
    }),
    {
      spend: 0,
      impressions: 0,
      clicks: 0,
      metaLeads: 0,
      crmLeads: 0,
      appointments: 0,
      clinicVisits: 0,
      approvedTreatments: 0,
      approvedValue: 0,
      collectedRevenue: 0,
    }
  );

  const totalRoasBase = totals.collectedRevenue > 0 ? totals.collectedRevenue : totals.approvedValue;

  return {
    adAccountId: overview.adAccountId,
    adAccountName: overview.adAccountName,
    hasAdsManagement: Boolean(overview.hasAdsManagement),
    datePreset: opts.datePreset || 'last_30d',
    totals: {
      ...totals,
      costPerLead: totals.crmLeads > 0 ? totals.spend / totals.crmLeads : 0,
      costPerAppointment: totals.appointments > 0 ? totals.spend / totals.appointments : 0,
      realRoas: totals.spend > 0 ? totalRoasBase / totals.spend : 0,
    },
    campaigns: combinedCampaigns,
    adsetsCount: (overview.adsets || []).length,
    adsCount: (overview.ads || []).length,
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

export async function generateAiAdsRecommendations(opts: { datePreset?: string } = {}) {
  const gateAds = await assertFeatureAllowed('aiAdsManager');
  if (!gateAds.allowed) {
    const err = new Error(gateAds.reason || 'AI Reklam Yönetimi paketinizde aktif değil.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  const gateAi = await assertFeatureAllowed('aiAnalysis', 'AI_TOKENS');
  if (!gateAi.allowed) {
    const err = new Error(gateAi.reason || 'AI Analiz paketinizde aktif değil.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const creds = await getOklivaClientCredentials();
  if (!creds.clientKey) {
    const err = new Error('AI Reklam Yönetimi için önce Okliva lisans anahtarınızı etkinleştirin.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }

  const report = await getCombinedAdsPerformanceReport({ datePreset: opts.datePreset || 'last_30d' });
  const settings = await getAutomationSettings();

  const prompt = `Aşağıdaki diş kliniği Meta reklam + gerçek CRM (randevu, ziyaret, onaylanan tedavi, tahsilat) verisini analiz et ve SADECE geçerli JSON dön:
{
  "executiveSummary": "3-4 cümlelik net Türkçe yönetici özeti (hangi kampanya gerçek randevu ve ciro getiriyor, hangisi bütçe tüketiyor)",
  "recommendations": [
    {
      "campaignExternalId": "kampanya ID veya null",
      "entityType": "campaign",
      "entityName": "kampanya adı",
      "actionType": "PAUSE_ENTITY | ENABLE_ENTITY | INCREASE_BUDGET | DECREASE_BUDGET | NEW_CREATIVE | AUDIENCE_NOTE",
      "title": "Kısa aksiyon başlığı",
      "rationale": "Veriye dayalı gerekçe",
      "suggestedDailyBudget": 1200
    }
  ]
}

Kurallar:
- En fazla 6 öneri üret.
- Bütçe önerileri günlük en fazla ${settings.aiAdsMaxDailyBudget} TL ve tek adımda en fazla %${settings.aiAdsMaxBudgetStepPct} artış/azalış kuralına uysun.
- Yalnızca JSON üret.

Özet: ${JSON.stringify(report.totals)}
Kampanyalar: ${JSON.stringify(report.campaigns.slice(0, 20))}`;

  const res = await fetch(`${creds.apiBaseUrl.replace(/\/+$/, '')}/ai/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${creds.clientKey}`,
      'X-CRDent-Instance': creds.instanceUrl,
    },
    body: JSON.stringify({
      feature: 'aiAnalysis',
      jsonMode: true,
      maxTokens: 1200,
      referenceType: 'MetaAds',
      messages: [
        {
          role: 'system',
          content: 'Sen diş klinikleri için çalışan kıdemli bir performans pazarlama ve gerçek ROAS optimizasyon uzmanısın. Sadece JSON dön.',
        },
        { role: 'user', content: prompt },
      ],
    }),
  });
  const payload: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(payload?.message || payload?.error || `AI servisi yanıt vermedi (${res.status})`);
    (err as Error & { statusCode?: number }).statusCode = res.status;
    throw err;
  }

  const rawText = String(payload?.data?.text || '');
  const tokensUsed = Number(payload?.data?.tokensUsed || 0);
  const parsed = safeParseJson<{ executiveSummary?: string; recommendations?: any[] }>(rawText, {
    executiveSummary: 'Reklam verisi incelendi.',
    recommendations: [],
  });

  const validActions = new Set([
    'PAUSE_ENTITY',
    'ENABLE_ENTITY',
    'INCREASE_BUDGET',
    'DECREASE_BUDGET',
    'NEW_CREATIVE',
    'AUDIENCE_NOTE',
  ]);

  const saved: any[] = [];
  const rawRecs = Array.isArray(parsed.recommendations) ? parsed.recommendations.slice(0, 6) : [];
  for (const r of rawRecs) {
    const actionType = validActions.has(String(r?.actionType || '')) ? String(r.actionType) : 'AUDIENCE_NOTE';
    const campaignExternalId = r?.campaignExternalId ? String(r.campaignExternalId) : null;
    const matchedCampaign = campaignExternalId
      ? report.campaigns.find((c: any) => c.id === campaignExternalId)
      : null;

    const suggestedChanges: Record<string, unknown> = {};
    if (actionType === 'PAUSE_ENTITY') suggestedChanges.status = 'PAUSED';
    if (actionType === 'ENABLE_ENTITY') suggestedChanges.status = 'ACTIVE';
    if ((actionType === 'INCREASE_BUDGET' || actionType === 'DECREASE_BUDGET') && safeNumber(r?.suggestedDailyBudget) > 0) {
      suggestedChanges.suggestedDailyBudget = Math.min(settings.aiAdsMaxDailyBudget, safeNumber(r.suggestedDailyBudget));
    }

    const row = await prisma.adRecommendation.create({
      data: {
        campaignExternalId,
        entityType: 'campaign',
        entityName: String(r?.entityName || matchedCampaign?.name || 'Meta Kampanya'),
        actionType,
        title: String(r?.title || actionType),
        rationale: String(r?.rationale || 'Performans verisine dayalı AI önerisi.'),
        suggestedChanges: suggestedChanges as any,
        currentMetrics: (matchedCampaign || report.totals) as any,
        status: 'PENDING',
      },
    });
    saved.push(row);
  }

  await Promise.all([
    recordUsage({ metric: 'AI_ANALYSIS', quantity: 1, unit: 'ads_analysis', referenceType: 'MetaAds' }),
    recordUsage({ metric: 'AI_TOKENS', quantity: tokensUsed, unit: 'tokens', referenceType: 'MetaAds' }),
  ]).catch(() => {});

  return {
    executiveSummary: String(parsed.executiveSummary || 'AI reklam analizi tamamlandı.'),
    recommendations: saved,
    report,
  };
}

export async function applyAdRecommendation(id: string, userId?: string | null) {
  const rec = await prisma.adRecommendation.findUnique({ where: { id } });
  if (!rec) {
    const err = new Error('AI önerisi bulunamadı.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  // Informational recommendations just get marked as applied
  if (rec.actionType === 'NEW_CREATIVE' || rec.actionType === 'AUDIENCE_NOTE' || !rec.campaignExternalId) {
    return prisma.adRecommendation.update({
      where: { id: rec.id },
      data: { status: 'APPLIED', appliedById: userId || null, appliedAt: new Date(), applyError: null },
    });
  }

  const settings = await getAutomationSettings();
  const changes = (rec.suggestedChanges && typeof rec.suggestedChanges === 'object'
    ? (rec.suggestedChanges as Record<string, any>)
    : {}) as Record<string, any>;
  const current = (rec.currentMetrics && typeof rec.currentMetrics === 'object'
    ? (rec.currentMetrics as Record<string, any>)
    : {}) as Record<string, any>;

  const mutatePayload: {
    entityId: string;
    entityType: 'campaign' | 'adset' | 'ad';
    status?: 'ACTIVE' | 'PAUSED';
    dailyBudgetCents?: number;
  } = {
    entityId: rec.campaignExternalId,
    entityType: (rec.entityType === 'adset' || rec.entityType === 'ad' ? rec.entityType : 'campaign'),
  };

  if (rec.actionType === 'PAUSE_ENTITY') mutatePayload.status = 'PAUSED';
  if (rec.actionType === 'ENABLE_ENTITY') mutatePayload.status = 'ACTIVE';

  if (rec.actionType === 'INCREASE_BUDGET' || rec.actionType === 'DECREASE_BUDGET') {
    let targetDaily = safeNumber(changes.suggestedDailyBudget);
    if (targetDaily <= 0) {
      const err = new Error('Öneride geçerli günlük bütçe değeri bulunamadı.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }
    if (targetDaily > settings.aiAdsMaxDailyBudget) {
      targetDaily = settings.aiAdsMaxDailyBudget;
    }
    const prevDaily = safeNumber(current.dailyBudget);
    if (prevDaily > 0) {
      const maxDelta = prevDaily * (settings.aiAdsMaxBudgetStepPct / 100);
      if (targetDaily > prevDaily + maxDelta) targetDaily = prevDaily + maxDelta;
      if (targetDaily < prevDaily - maxDelta) targetDaily = Math.max(50, prevDaily - maxDelta);
    }
    mutatePayload.dailyBudgetCents = Math.round(targetDaily * 100);
  }

  try {
    await metaHubMutateAdEntity(mutatePayload);
    return prisma.adRecommendation.update({
      where: { id: rec.id },
      data: {
        status: 'APPLIED',
        appliedById: userId || null,
        appliedAt: new Date(),
        applyError: null,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.adRecommendation.update({
      where: { id: rec.id },
      data: {
        status: 'FAILED',
        applyError: message,
      },
    });
    const outErr = new Error(message) as Error & { statusCode?: number };
    outErr.statusCode = (err as any)?.statusCode || 400;
    throw outErr;
  }
}
