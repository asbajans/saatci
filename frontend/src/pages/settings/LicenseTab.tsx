import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Badge, Button, Card, Field, Input, LoadingText, Modal } from '../../components/ui';
import { apiError, dateOnly } from '../../lib/format';
import { LicenseState } from '../../types';

const MODULE_LABELS: Record<keyof LicenseState['entitlements'], string> = {
  whatsappQr: 'WhatsApp (QR)',
  messagingApi: 'Sosyal Medya Mesajlaşma',
  metaMessaging: 'Meta Hub (WA Cloud / IG / Messenger)',
  metaLeadAdsCapi: 'Meta Lead Ads & CAPI (CRM)',
  aiAdsManager: 'AI Reklam Yönetimi',
  aiAutoReply: 'AI Otomatik Yanıt',
  aiTranscript: 'Çağrı Transkripti',
  aiAnalysis: 'AI Konuşma Yorumlama',
  pbxIntegration: 'Santral Entegrasyonu',
  voiceAiAgent: 'Sesli AI Asistan',
  mobileApp: 'Mobil Uygulama',
};

const STATUS_LABEL: Record<string, { text: string; tone: 'green' | 'amber' | 'red' | 'slate' }> = {
  ACTIVE: { text: 'Aktif', tone: 'green' },
  GRACE: { text: 'Aktif', tone: 'green' },
  PENDING: { text: 'Doğrulanıyor', tone: 'amber' },
  EXPIRED: { text: 'Süresi Doldu', tone: 'red' },
  SUSPENDED: { text: 'Askıya Alındı', tone: 'red' },
  UNCONFIGURED: { text: 'Anahtar Girilmedi', tone: 'slate' },
};

export const LicenseTab: React.FC = () => {
  const queryClient = useQueryClient();
  const [clientName, setClientName] = useState('');
  const [clientKey, setClientKey] = useState('');
  const [saving, setSaving] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const licenseQuery = useQuery({
    queryKey: ['license'],
    queryFn: async () => (await api.get('/license')).data.data as LicenseState,
  });

  useEffect(() => {
    if (licenseQuery.data?.clientName) {
      setClientName(licenseQuery.data.clientName);
    }
  }, [licenseQuery.data?.clientName]);

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setNotice(null);
    try {
      const res = await api.put('/license/config', {
        clientName: clientName.trim() || undefined,
        ...(clientKey.trim() ? { clientKey: clientKey.trim() } : {}),
      });
      const updated = res.data?.data as LicenseState | undefined;
      setClientKey('');
      await queryClient.invalidateQueries({ queryKey: ['license'] });
      if (updated?.status === 'ACTIVE') {
        setNotice({ tone: 'green', text: 'Lisansınız etkinleştirildi ve paket modülleriniz güncellendi.' });
      } else {
        setNotice({
          tone: 'red',
          text: 'Lisans anahtarı doğrulanamadı. Lütfen anahtarınızı kontrol edin.',
        });
      }
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setSaving(false);
    }
  };

  if (licenseQuery.isLoading) return <LoadingText text="Lisans bilgisi yükleniyor..." />;
  const lic = licenseQuery.data;
  if (!lic) return null;

  const badge = STATUS_LABEL[lic.status] || STATUS_LABEL.UNCONFIGURED;

  return (
    <div className="max-w-3xl space-y-6">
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

      <Card className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900">Lisans Aktivasyonu</h3>
            <p className="mt-0.5 text-xs text-slate-500">
              Size iletilen lisans anahtarını ve klinik adınızı girerek paket modüllerinizi hemen başlatabilirsiniz.
            </p>
          </div>
          <Badge tone={badge.tone}>{badge.text}</Badge>
        </div>

        <form onSubmit={handleActivate} className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Klinik Adı">
            <Input
              value={clientName}
              onChange={(e) => setClientName(e.target.value)}
              placeholder="Örn. Saatçi Diş Kliniği"
              required
            />
          </Field>
          <Field label="Lisans Anahtarı">
            <Input
              type="password"
              value={clientKey}
              onChange={(e) => setClientKey(e.target.value)}
              placeholder={lic.clientKeyHint ? `Kayıtlı: ${lic.clientKeyHint}` : 'CRDENT-XXXX-XXXX-XXXX'}
              required={!lic.configured}
            />
          </Field>
          <div className="sm:col-span-2 flex items-center justify-between gap-3 pt-1">
            <div className="text-xs text-slate-500">
              {lic.planName && (
                <span>
                  Paket: <strong className="text-slate-700">{lic.planName}</strong>
                </span>
              )}
              {lic.validUntil && <span> · Geçerlilik: {dateOnly(lic.validUntil)}</span>}
            </div>
            <Button type="submit" disabled={saving}>
              {saving ? 'Kontrol ediliyor...' : lic.configured ? 'Güncelle' : 'Etkinleştir'}
            </Button>
          </div>
        </form>
      </Card>

      {lic.configured && (
        <Card className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">Paketinizdeki Modüller</h3>
            {lic.clinicCode && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500">Mobil Klinik Kodu:</span>
                <code className="rounded bg-blue-50 px-2 py-0.5 font-mono font-semibold text-blue-700">
                  {lic.clinicCode}
                </code>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(lic.clinicCode || '')}
                  className="rounded border border-slate-200 px-2 py-0.5 text-slate-600 hover:bg-slate-50"
                >
                  Kopyala
                </button>
                <button
                  type="button"
                  onClick={() => setQrOpen(true)}
                  className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-medium text-blue-700 hover:bg-blue-100"
                >
                  QR Göster
                </button>
              </div>
            )}
          </div>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {(Object.keys(MODULE_LABELS) as Array<keyof LicenseState['entitlements']>).map((key) => (
              <div
                key={key}
                className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2 text-xs"
              >
                <span className="text-slate-700">{MODULE_LABELS[key]}</span>
                <Badge tone={lic.entitlements[key] ? 'green' : 'slate'}>
                  {lic.entitlements[key] ? 'Aktif' : 'Kapalı'}
                </Badge>
              </div>
            ))}
          </div>
        </Card>
      )}
      {lic.clinicCode && (
        <Modal
          open={qrOpen}
          onClose={() => setQrOpen(false)}
          title="Mobil Uygulama Klinik QR Kodu"
          footer={<Button onClick={() => setQrOpen(false)}>Kapat</Button>}
        >
          <div className="text-center space-y-3">
            <p className="text-xs text-slate-500">
              Okliva mobil uygulamasında &quot;QR Kod Okut&quot; seçeneğiyle bu kodu tarayarak kliniğinize hızlıca bağlanabilirsiniz.
            </p>
            <img
              src={`${lic.apiBaseUrl}/licenses/clinic-qr?code=${encodeURIComponent(lic.clinicCode)}`}
              alt={`Klinik QR ${lic.clinicCode}`}
              className="mx-auto h-60 w-60 rounded-xl border border-slate-200 bg-white p-2"
            />
            <div className="inline-block rounded-lg bg-slate-100 px-4 py-1.5 font-mono text-base font-bold tracking-widest text-slate-900">
              {lic.clinicCode}
            </div>
            <div className="text-[11px] text-slate-500 break-all">
              okliva://clinic/{lic.clinicCode}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
};
