import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Badge, Button, Card, Field, Input, LoadingText } from '../../components/ui';
import { apiError, dateTime } from '../../lib/format';
import { LicenseState } from '../../types';

const FEATURE_LABELS: Record<keyof LicenseState['entitlements'], string> = {
  whatsappQr: 'WhatsApp QR Oturum Köprüsü',
  messagingApi: 'Mesajlaşma API (Meta / SMS / Webhook)',
  aiAutoReply: 'AI Otomatik Yanıtlama',
  aiTranscript: 'Ses Transkripti (Whisper STT)',
  aiAnalysis: 'AI Konuşma & Çağrı Yorumlama',
  pbxIntegration: 'Santral (Asterisk / Twilio / Zadarma)',
  voiceAiAgent: 'Sesli AI Santral Ajanı',
};

const STATUS_TONE: Record<string, 'green' | 'amber' | 'red' | 'slate'> = {
  ACTIVE: 'green',
  GRACE: 'amber',
  PENDING: 'amber',
  EXPIRED: 'red',
  SUSPENDED: 'red',
  UNCONFIGURED: 'slate',
};

export const LicenseTab: React.FC = () => {
  const queryClient = useQueryClient();
  const [clientKey, setClientKey] = useState('');
  const [panelUrl, setPanelUrl] = useState('https://okliva.com.tr/panel');
  const [apiBaseUrl, setApiBaseUrl] = useState('https://okliva.com.tr/api/v1');
  const [clientName, setClientName] = useState('');
  const [planName, setPlanName] = useState('');
  const [saving, setSaving] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const licenseQuery = useQuery({
    queryKey: ['license'],
    queryFn: async () => (await api.get('/license')).data.data as LicenseState,
  });

  const usageQuery = useQuery({
    queryKey: ['license-usage'],
    queryFn: async () => (await api.get('/license/usage?limit=25')).data.data as any,
  });

  useEffect(() => {
    if (!licenseQuery.data) return;
    setPanelUrl(licenseQuery.data.panelUrl || 'https://okliva.com.tr/panel');
    setApiBaseUrl(licenseQuery.data.apiBaseUrl || 'https://okliva.com.tr/api/v1');
    setClientName(licenseQuery.data.clientName || '');
    setPlanName(licenseQuery.data.planName || '');
  }, [licenseQuery.data]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      await api.put('/license/config', {
        ...(clientKey.trim() ? { clientKey: clientKey.trim() } : {}),
        panelUrl: panelUrl.trim(),
        apiBaseUrl: apiBaseUrl.trim(),
        clientName: clientName.trim() || undefined,
        planName: planName.trim() || undefined,
      });
      setClientKey('');
      await queryClient.invalidateQueries({ queryKey: ['license'] });
      setNotice({ tone: 'green', text: 'CRDent / Okliva lisans ayarları kaydedildi ve doğrulama tetiklendi.' });
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setSaving(false);
    }
  };

  const handleVerify = async () => {
    setVerifying(true);
    setNotice(null);
    try {
      await api.post('/license/verify');
      await queryClient.invalidateQueries({ queryKey: ['license'] });
      setNotice({ tone: 'green', text: 'Okliva lisans doğrulaması tamamlandı.' });
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setVerifying(false);
    }
  };

  const handleSyncUsage = async () => {
    setSyncing(true);
    setNotice(null);
    try {
      const res = await api.post('/license/sync-usage');
      const d = res.data?.data;
      await queryClient.invalidateQueries({ queryKey: ['license'] });
      await queryClient.invalidateQueries({ queryKey: ['license-usage'] });
      setNotice({
        tone: d?.error ? 'red' : 'green',
        text: d?.error
          ? d.error
          : `${d?.synced ?? 0} kullanım olayı Okliva paneline aktarıldı.`,
      });
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setSyncing(false);
    }
  };

  if (licenseQuery.isLoading) return <LoadingText text="CRDent / Okliva lisans bilgisi yükleniyor..." />;

  const lic = licenseQuery.data;
  if (!lic) return null;

  const usageRows = [
    { label: 'AI Token', used: lic.localMonthlyUsage.AI_TOKENS || 0, limit: lic.quotas.aiTokensLimit, unit: 'token' },
    { label: 'AI Yanıt', used: lic.localMonthlyUsage.AI_REPLY || 0, limit: lic.quotas.aiRepliesLimit, unit: 'adet' },
    { label: 'AI Analiz / Yorum', used: lic.localMonthlyUsage.AI_ANALYSIS || 0, limit: null, unit: 'adet' },
    { label: 'Transkript (STT)', used: lic.localMonthlyUsage.STT_MINUTES || 0, limit: lic.quotas.transcriptMinutesLimit, unit: 'dk' },
    { label: 'Santral Çağrı', used: lic.localMonthlyUsage.PBX_CALL_MINUTES || 0, limit: lic.quotas.callMinutesLimit, unit: 'dk' },
    { label: 'WhatsApp QR Mesaj', used: lic.localMonthlyUsage.WHATSAPP_QR_MESSAGE || 0, limit: null, unit: 'adet' },
  ];

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm ${
            notice.tone === 'green'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="p-4">
          <div className="text-xs font-semibold uppercase text-slate-400">Lisans Durumu</div>
          <div className="mt-2 flex items-center gap-2">
            <Badge tone={STATUS_TONE[lic.status] || 'slate'}>{lic.status}</Badge>
            <span className="text-sm font-medium text-slate-700">{lic.planName || lic.planCode || 'Standart / Yapılandırılmadı'}</span>
          </div>
          <p className="mt-2 text-xs text-slate-500">
            Ürün: <strong>{lic.productCode}</strong> · Anahtar: <code>{lic.clientKeyHint || 'Girilmedi'}</code>
          </p>
          {lic.validUntil && (
            <p className="mt-1 text-xs text-slate-500">Geçerlilik: {dateTime(lic.validUntil)}</p>
          )}
          {lic.lastError && <p className="mt-2 text-xs text-amber-700">{lic.lastError}</p>}
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold uppercase text-slate-400">Okliva Kontrol Paneli</div>
          <p className="mt-2 text-sm text-slate-700">
            Client key üretimi, AI ve santral paket yükseltmeleri Okliva paneli üzerinden yönetilir.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <a
              href={lic.panelUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700"
            >
              Okliva Panelini Aç ↗
            </a>
            <Button size="sm" variant="secondary" onClick={handleVerify} disabled={verifying}>
              {verifying ? 'Doğrulanıyor...' : 'Şimdi Doğrula'}
            </Button>
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold uppercase text-slate-400">Kullanım Senkronizasyonu</div>
          <p className="mt-2 text-2xl font-bold text-slate-900">{lic.unsyncedEventCount}</p>
          <p className="text-xs text-slate-500">Okliva'ya aktarılmayı bekleyen kullanım olayı</p>
          <div className="mt-3">
            <Button size="sm" variant="secondary" onClick={handleSyncUsage} disabled={syncing}>
              {syncing ? 'Gönderiliyor...' : 'Kullanımları Gönder'}
            </Button>
          </div>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h3 className="text-base font-semibold text-slate-900">CRDent / Okliva Client Key Ayarları</h3>
          <p className="mt-1 text-xs text-slate-500">
            Her müşteri kurulumuna özel verilen anahtarı buraya girin. Anahtar AES-256-GCM ile şifrelenerek saklanır.
          </p>
          <form onSubmit={handleSave} className="mt-4 space-y-3">
            <Field label="Okliva Client Key">
              <Input
                type="password"
                placeholder={lic.clientKeyHint ? `Mevcut: ${lic.clientKeyHint} (değiştirmek için yazın)` : 'CRDENT.xxxx... veya Okliva Client Key'}
                value={clientKey}
                onChange={(e) => setClientKey(e.target.value)}
              />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Müşteri / Klinik Adı">
                <Input value={clientName} onChange={(e) => setClientName(e.target.value)} placeholder="Saatçi Diş Kliniği" />
              </Field>
              <Field label="Paket Adı">
                <Input value={planName} onChange={(e) => setPlanName(e.target.value)} placeholder="CRDent Pro AI + Santral" />
              </Field>
            </div>
            <Field label="Okliva Panel URL">
              <Input value={panelUrl} onChange={(e) => setPanelUrl(e.target.value)} />
            </Field>
            <Field label="Okliva Lisans API Base URL">
              <Input value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} />
            </Field>
            <div className="pt-2">
              <Button type="submit" disabled={saving}>
                {saving ? 'Kaydediliyor...' : 'Kaydet ve Doğrula'}
              </Button>
            </div>
          </form>
        </Card>

        <Card className="p-5">
          <h3 className="text-base font-semibold text-slate-900">Aktif Modüller ve Aylık Kotalar</h3>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {(Object.keys(FEATURE_LABELS) as Array<keyof LicenseState['entitlements']>).map((key) => (
              <div key={key} className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs">
                <span className="text-slate-700">{FEATURE_LABELS[key]}</span>
                <Badge tone={lic.entitlements[key] ? 'green' : 'red'}>
                  {lic.entitlements[key] ? 'Açık' : 'Kapalı'}
                </Badge>
              </div>
            ))}
          </div>

          <h4 className="mt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">Bu Ayki Kullanım</h4>
          <div className="mt-2 space-y-2">
            {usageRows.map((row) => {
              const pct = row.limit && row.limit > 0 ? Math.min(100, Math.round((row.used / row.limit) * 100)) : null;
              return (
                <div key={row.label} className="rounded-lg bg-slate-50 px-3 py-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-700">{row.label}</span>
                    <span className="text-slate-600">
                      {row.used} {row.limit ? `/ ${row.limit}` : ''} {row.unit}
                    </span>
                  </div>
                  {pct !== null && (
                    <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full ${pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-blue-600'}`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Card>
      </div>

      {usageQuery.data?.events?.length > 0 && (
        <Card className="p-5">
          <h3 className="text-base font-semibold text-slate-900">Son Kullanım Kayıtları</h3>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Tarih</th>
                  <th className="py-2 pr-3">Metrik</th>
                  <th className="py-2 pr-3">Miktar</th>
                  <th className="py-2 pr-3">Referans</th>
                  <th className="py-2">Okliva Sync</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usageQuery.data.events.map((ev: any) => (
                  <tr key={ev.id}>
                    <td className="py-2 pr-3 text-slate-600">{dateTime(ev.createdAt)}</td>
                    <td className="py-2 pr-3 font-medium text-slate-800">{ev.metric}</td>
                    <td className="py-2 pr-3 text-slate-700">
                      {ev.quantity} {ev.unit}
                    </td>
                    <td className="py-2 pr-3 text-slate-500">{ev.referenceType || '-'}</td>
                    <td className="py-2">
                      <Badge tone={ev.syncedToOkliva ? 'green' : 'amber'}>
                        {ev.syncedToOkliva ? 'Aktarıldı' : 'Bekliyor'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
};
