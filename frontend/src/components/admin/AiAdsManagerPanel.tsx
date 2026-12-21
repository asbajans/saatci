import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Badge, Button, Card, Empty, LoadingText, Select, Table } from '../ui';
import { apiError, dateTime, money } from '../../lib/format';

const ACTION_LABEL: Record<string, string> = {
  PAUSE_ENTITY: 'Durdur',
  ENABLE_ENTITY: 'Başlat',
  INCREASE_BUDGET: 'Bütçe Artır',
  DECREASE_BUDGET: 'Bütçe Azalt',
  NEW_CREATIVE: 'Kreatif Önerisi',
  AUDIENCE_NOTE: 'Hedef Kitle Notu',
};

export const AiAdsManagerPanel: React.FC = () => {
  const queryClient = useQueryClient();
  const [datePreset, setDatePreset] = useState('last_30d');
  const [analyzing, setAnalyzing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [summaryText, setSummaryText] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const reportQuery = useQuery({
    queryKey: ['ai-ads-report', datePreset],
    queryFn: async () => (await api.get(`/meta-hub/ads/report?datePreset=${datePreset}`)).data.data as any,
    retry: false,
  });

  const recsQuery = useQuery({
    queryKey: ['ai-ads-recommendations'],
    queryFn: async () => (await api.get('/meta-hub/ads/recommendations')).data.data as any[],
  });

  const analyze = async () => {
    setAnalyzing(true);
    setNotice(null);
    try {
      const res = await api.post('/meta-hub/ads/analyze', { datePreset });
      setSummaryText(res.data?.data?.executiveSummary || null);
      setNotice({
        tone: 'green',
        text: `AI analizi tamamlandı: ${(res.data?.data?.recommendations || []).length} yeni öneri oluşturuldu.`,
      });
      queryClient.invalidateQueries({ queryKey: ['ai-ads-recommendations'] });
      queryClient.invalidateQueries({ queryKey: ['ai-ads-report', datePreset] });
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setAnalyzing(false);
    }
  };

  const applyRec = async (id: string) => {
    if (!confirm('Bu AI önerisini onaylayıp uygulamak istediğinizden emin misiniz?')) return;
    setBusyId(id);
    setNotice(null);
    try {
      await api.post(`/meta-hub/ads/recommendations/${id}/apply`);
      setNotice({ tone: 'green', text: 'Öneri başarıyla uygulandı.' });
      queryClient.invalidateQueries({ queryKey: ['ai-ads-recommendations'] });
      queryClient.invalidateQueries({ queryKey: ['ai-ads-report', datePreset] });
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
      queryClient.invalidateQueries({ queryKey: ['ai-ads-recommendations'] });
    } finally {
      setBusyId(null);
    }
  };

  const dismissRec = async (id: string) => {
    setBusyId(id);
    try {
      await api.post(`/meta-hub/ads/recommendations/${id}/dismiss`);
      queryClient.invalidateQueries({ queryKey: ['ai-ads-recommendations'] });
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusyId(null);
    }
  };

  const report = reportQuery.data;
  const totals = report?.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold text-slate-900">AI Reklam Yöneticisi (Meta + Gerçek CRM ROAS)</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Meta harcamalarını CRM'deki gerçek randevu, ziyaret ve tahsilatlarla eşleştirir. Dalga 1 (`ads_read`) ile tam
            raporlama ve öneri çalışır; uygulama için Dalga 2 (`ads_management`) gerekir.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-40">
            <Select value={datePreset} onChange={(e) => setDatePreset(e.target.value)}>
              <option value="last_7d">Son 7 Gün</option>
              <option value="last_30d">Son 30 Gün</option>
              <option value="this_month">Bu Ay</option>
            </Select>
          </div>
          <Button onClick={analyze} disabled={analyzing}>
            {analyzing ? 'Analiz Ediliyor...' : 'Reklamları AI ile Analiz Et'}
          </Button>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            notice.tone === 'green'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      {summaryText && (
        <Card className="p-5 border-blue-200 bg-blue-50/60">
          <div className="text-xs font-semibold uppercase tracking-wide text-blue-700">AI Yönetici Özeti</div>
          <p className="mt-1.5 text-sm text-slate-800">{summaryText}</p>
        </Card>
      )}

      {reportQuery.isLoading ? (
        <LoadingText text="Meta ve CRM verileri birleştiriliyor..." />
      ) : reportQuery.isError ? (
        <Card className="p-6 text-sm text-amber-800 bg-amber-50 border-amber-200">
          Reklam raporu alınamadı: {apiError(reportQuery.error)}. Önce <strong>Okliva Meta Hub</strong> sekmesinden bir
          reklam hesabı bağlayın.
        </Card>
      ) : report ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="blue">{report.adAccountName || report.adAccountId}</Badge>
            <Badge tone={report.hasAdsManagement ? 'green' : 'amber'}>
              {report.hasAdsManagement ? 'Dalga 2 Aktif (ads_management)' : 'Dalga 1 Salt Okunur (ads_read)'}
            </Badge>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
            {[
              { label: 'Meta Harcama', value: money(totals?.spend || 0) },
              { label: 'CRM Lead', value: totals?.crmLeads || 0 },
              { label: 'Gerçek Randevu', value: totals?.appointments || 0 },
              { label: 'Randevu Maliyeti', value: money(totals?.costPerAppointment || 0) },
              { label: 'Onay / Tahsilat', value: money(totals?.collectedRevenue || totals?.approvedValue || 0) },
              { label: 'Gerçek ROAS', value: `${Number(totals?.realRoas || 0).toFixed(2)}x` },
            ].map((k) => (
              <Card key={k.label} className="p-4">
                <div className="text-[11px] uppercase tracking-wide text-slate-500">{k.label}</div>
                <div className="mt-1 text-xl font-bold text-slate-900">{k.value}</div>
              </Card>
            ))}
          </div>

          <Card>
            <div className="px-6 py-4 border-b border-slate-200">
              <h4 className="font-semibold text-slate-900">Kampanya Bazlı Gerçek Performans</h4>
            </div>
            <div className="overflow-x-auto">
              <Table
                head={[
                  'Kampanya',
                  'Durum',
                  'Günlük Bütçe',
                  'Harcama',
                  'Meta / CRM Lead',
                  'Randevu',
                  'Ziyaret',
                  'Onaylanan',
                  'ROAS',
                ]}
              >
                {(report.campaigns || []).map((c: any) => (
                  <tr key={c.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">{c.name}</td>
                    <td className="px-4 py-3">
                      <Badge tone={c.status === 'ACTIVE' ? 'green' : 'slate'}>{c.status}</Badge>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{c.dailyBudget ? money(c.dailyBudget) : '-'}</td>
                    <td className="px-4 py-3 text-slate-700">{money(c.spend)}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {c.metaLeads} / <strong>{c.crmLeads}</strong>
                    </td>
                    <td className="px-4 py-3 text-slate-700">{c.appointments}</td>
                    <td className="px-4 py-3 text-slate-700">{c.clinicVisits}</td>
                    <td className="px-4 py-3 text-slate-700">{money(c.approvedValue)}</td>
                    <td className="px-4 py-3 font-semibold text-slate-900">{Number(c.realRoas || 0).toFixed(2)}x</td>
                  </tr>
                ))}
              </Table>
            </div>
            {(report.campaigns || []).length === 0 && <Empty title="Kampanya verisi bulunamadı" />}
          </Card>
        </>
      ) : null}

      <Card className="p-6 space-y-4">
        <div>
          <h4 className="font-semibold text-slate-900">AI Önerileri (Onayla & Uygula)</h4>
          <p className="text-xs text-slate-500 mt-0.5">
            Tüm bütçe ve durum değişiklikleri yönetici onayı ve güvenlik üst limitleri ile uygulanır.
          </p>
        </div>

        {(recsQuery.data || []).length === 0 ? (
          <Empty title="Henüz AI reklam önerisi yok. Yukarıdan analiz başlatın." />
        ) : (
          <div className="space-y-3">
            {(recsQuery.data || []).map((rec: any) => (
              <div key={rec.id} className="rounded-xl border border-slate-200 p-4 flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone="blue">{ACTION_LABEL[rec.actionType] || rec.actionType}</Badge>
                    <Badge
                      tone={
                        rec.status === 'APPLIED'
                          ? 'green'
                          : rec.status === 'FAILED'
                            ? 'red'
                            : rec.status === 'DISMISSED'
                              ? 'slate'
                              : 'amber'
                      }
                    >
                      {rec.status}
                    </Badge>
                    <span className="text-sm font-semibold text-slate-900">{rec.title}</span>
                    <span className="text-xs text-slate-500">· {rec.entityName}</span>
                  </div>
                  <p className="text-xs text-slate-600">{rec.rationale}</p>
                  {rec.suggestedChanges?.suggestedDailyBudget && (
                    <p className="text-xs font-medium text-blue-700">
                      Önerilen Günlük Bütçe: {money(rec.suggestedChanges.suggestedDailyBudget)}
                    </p>
                  )}
                  {rec.applyError && <p className="text-xs text-red-600">Hata: {rec.applyError}</p>}
                  <p className="text-[11px] text-slate-400">{dateTime(rec.createdAt)}</p>
                </div>
                {rec.status === 'PENDING' && (
                  <div className="flex items-center gap-2">
                    <Button size="sm" onClick={() => applyRec(rec.id)} disabled={busyId === rec.id}>
                      {busyId === rec.id ? 'Uygulanıyor...' : 'Onayla & Uygula'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => dismissRec(rec.id)} disabled={busyId === rec.id}>
                      Reddet
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
};
