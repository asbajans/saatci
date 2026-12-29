import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { apiError } from '../../lib/format';
import { Badge, Button, Card, Field, Input, LoadingText, Select, Textarea } from '../ui';

type WaApiCategoryKey = 'UTILITY' | 'AUTHENTICATION' | 'MARKETING';

type WaApiCategoryConfig = {
  enabled: boolean;
  dailyQuota: number;
  monthlyQuota: number;
  metaTemplateName: string;
  metaTemplateLang: string;
  allowOutside24h: boolean;
};

type WaApiChannelOption = {
  id: string;
  name: string;
  provider: string;
  externalId: string;
  sessionStatus: string;
  phoneNumber?: string | null;
  isConnected: boolean;
};

type WaTemplateData = {
  waReminderEnabled: boolean;
  waReminderHoursBefore: number;
  waReminderSecondEnabled: boolean;
  waReminderSecondHours: number;
  waClinicName: string;
  waClinicAddress: string;
  waClinicPhone: string;
  waTemplateReminder: string;
  waTemplateAppointment: string;
  waTemplateTreatmentPlan: string;
  waDefaultApiChannelId: string | null;
  waApiCategoriesConfig: Record<WaApiCategoryKey, WaApiCategoryConfig>;
  waApiUsage: Record<WaApiCategoryKey, { today: number; month: number }>;
  apiChannels: WaApiChannelOption[];
  defaults: {
    reminder: string;
    appointment: string;
    treatmentPlan: string;
  };
  channel: WaApiChannelOption | null;
};

const CATEGORY_META: Array<{
  key: WaApiCategoryKey;
  title: string;
  desc: string;
  badgeTone: 'blue' | 'amber' | 'green';
}> = [
  {
    key: 'UTILITY',
    title: 'Bilgi Mesajları (Utility)',
    desc: 'Randevu bilgilendirme, otomatik hatırlatmalar ve tedavi planı özetleri.',
    badgeTone: 'blue',
  },
  {
    key: 'AUTHENTICATION',
    title: 'OTP / Doğrulama Mesajları (Authentication)',
    desc: 'Tek kullanımlık şifre (OTP), giriş doğrulama ve güvenlik kodları.',
    badgeTone: 'amber',
  },
  {
    key: 'MARKETING',
    title: 'Pazarlama Mesajları (Marketing)',
    desc: 'Kampanya duyuruları, promosyonlar ve geri kazanım mesajları.',
    badgeTone: 'green',
  },
];

const APPOINTMENT_VARS = [
  '{{patientName}}',
  '{{clinicName}}',
  '{{date}}',
  '{{time}}',
  '{{doctorName}}',
  '{{appointmentType}}',
  '{{appointmentNo}}',
  '{{clinicAddress}}',
  '{{clinicPhone}}',
];

const PLAN_VARS = [
  '{{patientName}}',
  '{{clinicName}}',
  '{{doctorName}}',
  '{{itemsList}}',
  '{{totalAmount}}',
  '{{discount}}',
  '{{netTotal}}',
  '{{completedCount}}',
  '{{remainingCount}}',
  '{{totalCount}}',
  '{{clinicPhone}}',
];

function previewSample(template: string, clinicName: string, clinicAddress: string, clinicPhone: string) {
  const sample: Record<string, string> = {
    patientName: 'Ayşe Yılmaz',
    clinicName: clinicName || 'Okliva Diş Kliniği',
    date: '25.12.2026',
    time: '14:30',
    doctorName: 'Dt. Mehmet Kaya',
    appointmentType: 'Tedavi',
    appointmentNo: 'RND-2026-0042',
    clinicAddress: clinicAddress || 'Atatürk Cad. No:12 Kadıköy',
    clinicPhone: clinicPhone || '0216 000 00 00',
    clinicAddressLine: clinicAddress ? `📍 Adres: ${clinicAddress}\n` : '',
    clinicPhoneLine: clinicPhone ? `📞 Telefon: ${clinicPhone}\n` : '',
    doctorLine: '👨‍⚕️ Hekim: Dt. Mehmet Kaya\n',
    itemsList: '1. ✅ Muayene [Genel] — 750,00 ₺\n2. ▫️ İmplant [Diş 36] — 18.000,00 ₺',
    progressLine: '\n📊 İlerleme: 1 yapılan, 1 kalan (toplam 2 işlem)\n',
    totalsBlock: '💰 Toplam: 18.750,00 ₺\n🏷️ İndirim: -750,00 ₺\n✅ Net Tutar: 18.000,00 ₺',
    notesLine: '\n📝 Not: Kontrol randevusu 1 hafta sonradır.\n',
    totalAmount: '18.750,00 ₺',
    discount: '750,00 ₺',
    netTotal: '18.000,00 ₺',
    completedCount: '1',
    remainingCount: '1',
    totalCount: '2',
  };
  return template
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => sample[key] ?? '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function pctBar(used: number, quota: number) {
  if (quota <= 0) return 0;
  return Math.min(100, Math.round((used / quota) * 100));
}

export const WhatsAppTemplatesPanel: React.FC = () => {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<WaTemplateData | null>(null);
  const [testPhone, setTestPhone] = useState('');
  const [testTarget, setTestTarget] = useState<'reminder' | 'appointment' | 'treatmentPlan'>('reminder');
  const [testCategory, setTestCategory] = useState<WaApiCategoryKey>('UTILITY');
  const [testChannelId, setTestChannelId] = useState('');
  const [notice, setNotice] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(null);

  const query = useQuery({
    queryKey: ['wa-templates'],
    queryFn: async () => (await api.get('/integrations/whatsapp-templates')).data.data as WaTemplateData,
  });

  useEffect(() => {
    if (query.data) {
      setForm(query.data);
      setTestChannelId((prev) =>
        prev && query.data.apiChannels.some((c) => c.id === prev)
          ? prev
          : query.data.waDefaultApiChannelId || query.data.apiChannels[0]?.id || ''
      );
    }
  }, [query.data]);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!form) return null;
      const res = await api.put('/integrations/whatsapp-templates', {
        waReminderEnabled: form.waReminderEnabled,
        waReminderHoursBefore: Number(form.waReminderHoursBefore) || 24,
        waReminderSecondEnabled: form.waReminderSecondEnabled,
        waReminderSecondHours: Number(form.waReminderSecondHours) || 2,
        waClinicName: form.waClinicName,
        waClinicAddress: form.waClinicAddress,
        waClinicPhone: form.waClinicPhone,
        waTemplateReminder: form.waTemplateReminder,
        waTemplateAppointment: form.waTemplateAppointment,
        waTemplateTreatmentPlan: form.waTemplateTreatmentPlan,
        waDefaultApiChannelId: form.waDefaultApiChannelId || null,
        waApiCategoriesConfig: form.waApiCategoriesConfig,
      });
      return res.data.data as WaTemplateData;
    },
    onSuccess: (data) => {
      if (data) setForm(data);
      queryClient.invalidateQueries({ queryKey: ['wa-templates'] });
      queryClient.invalidateQueries({ queryKey: ['wa-api-channels'] });
      setNotice({ tone: 'green', text: 'WhatsApp API, kota, şablon ve hatırlatma ayarları kaydedildi.' });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      if (!form) return null;
      const tpl =
        testTarget === 'reminder'
          ? form.waTemplateReminder
          : testTarget === 'appointment'
            ? form.waTemplateAppointment
            : form.waTemplateTreatmentPlan;
      const text = previewSample(tpl, form.waClinicName, form.waClinicAddress, form.waClinicPhone);
      return (
        await api.post('/integrations/whatsapp-templates/test', {
          phone: testPhone.trim(),
          text,
          channelId: testChannelId || undefined,
          category: testCategory,
        })
      ).data.data;
    },
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ['wa-templates'] });
      setNotice({
        tone: data?.status === 'QUEUED' ? 'amber' : 'green',
        text:
          data?.status === 'QUEUED'
            ? 'Test mesajı kuyruğa alındı.'
            : `Test mesajı WhatsApp Cloud API üzerinden gönderildi${data?.channelName ? ` (${data.channelName})` : ''}.`,
      });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const appendVar = (
    field: 'waTemplateReminder' | 'waTemplateAppointment' | 'waTemplateTreatmentPlan',
    token: string
  ) => {
    setForm((prev) =>
      prev
        ? { ...prev, [field]: `${prev[field]}${prev[field].endsWith(' ') || !prev[field] ? '' : ' '}${token}` }
        : prev
    );
  };

  const updateCategory = <K extends keyof WaApiCategoryConfig>(
    cat: WaApiCategoryKey,
    field: K,
    value: WaApiCategoryConfig[K]
  ) => {
    setForm((prev) =>
      prev
        ? {
            ...prev,
            waApiCategoriesConfig: {
              ...prev.waApiCategoriesConfig,
              [cat]: { ...prev.waApiCategoriesConfig[cat], [field]: value },
            },
          }
        : prev
    );
  };

  if (query.isLoading || !form) {
    return (
      <Card className="p-6">
        <LoadingText text="WhatsApp API ve şablon ayarları yükleniyor..." />
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`flex items-center justify-between gap-2 rounded-xl border px-4 py-3 text-sm ${
            notice.tone === 'green'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : notice.tone === 'amber'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          <span>{notice.text}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-lg leading-none">
            ×
          </button>
        </div>
      )}

      {/* Card 1: WhatsApp Cloud API Number Selection (NEVER QR) */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">WhatsApp Cloud API Numarası (QR Kullanılmaz)</h3>
            <p className="text-xs text-slate-500">
              Otomatik randevu hatırlatmaları, tedavi planı gönderimleri ve sunucu taraflı tüm mesajlar{' '}
              <strong>yalnızca WhatsApp Cloud API</strong> üzerinden iletilir; QR WhatsApp hatları kullanılmaz.
            </p>
          </div>
          {form.apiChannels.length > 0 ? (
            <Badge tone="green">{form.apiChannels.length} API Numarası Bağlı</Badge>
          ) : (
            <Badge tone="red">Bağlı WhatsApp API Numarası Yok</Badge>
          )}
        </div>

        {form.apiChannels.length === 0 ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            Henüz aktif bir <strong>WhatsApp Cloud API</strong> (Meta Cloud / Okliva Meta Hub) numarası bağlı değil.
            Otomatik hatırlatmalar ve sunucu gönderimleri QR hattından gönderilmez; lütfen önce{' '}
            <strong>Entegrasyonlar</strong> veya <strong>Okliva Meta Hub</strong> sekmesinden WhatsApp API numaranızı bağlayın.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Field label="Varsayılan WhatsApp API Gönderim Numarası">
              <Select
                value={form.waDefaultApiChannelId || ''}
                onChange={(e) => setForm({ ...form, waDefaultApiChannelId: e.target.value || null })}
              >
                {form.apiChannels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name}
                    {ch.phoneNumber ? ` (${ch.phoneNumber})` : ''} ·{' '}
                    {ch.provider === 'OKLIVA_META_HUB' ? 'Okliva Meta Hub API' : 'Meta Cloud API'}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="flex items-end">
              <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 w-full">
                Birden fazla API numaranız bağlıysa randevu/tedavi planı gönderim penceresinde de gönderici numara seçilebilir.
                Otomatik hatırlatmalar bu varsayılan numaradan gider.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 border-t border-slate-100 pt-4">
          <Field label="Klinik Adı">
            <Input
              value={form.waClinicName}
              onChange={(e) => setForm({ ...form, waClinicName: e.target.value })}
            />
          </Field>
          <Field label="Klinik Telefonu">
            <Input
              value={form.waClinicPhone}
              onChange={(e) => setForm({ ...form, waClinicPhone: e.target.value })}
              placeholder="0212 000 00 00"
            />
          </Field>
          <Field label="Klinik Adresi">
            <Input
              value={form.waClinicAddress}
              onChange={(e) => setForm({ ...form, waClinicAddress: e.target.value })}
              placeholder="İlçe / Şehir, açık adres"
            />
          </Field>
        </div>
      </Card>

      {/* Card 2: WhatsApp API Message Categories & Quotas */}
      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">Mesaj Çeşitleri ve Kotalar (WhatsApp API)</h3>
          <p className="text-xs text-slate-500">
            Meta WhatsApp Business API fiyatlandırma ve şablon kategorilerine göre günlük/aylık gönderim kotalarını ve onaylı
            şablon adlarını yönetin. (<strong>0</strong> değeri sınırsız anlamına gelir.)
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          {CATEGORY_META.map(({ key, title, desc, badgeTone }) => {
            const cfg = form.waApiCategoriesConfig[key];
            const usage = form.waApiUsage?.[key] || { today: 0, month: 0 };
            const dailyPct = pctBar(usage.today, cfg.dailyQuota);
            const monthlyPct = pctBar(usage.month, cfg.monthlyQuota);

            return (
              <div key={key} className="rounded-xl border border-slate-200 p-4 space-y-3 bg-slate-50/40">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <Badge tone={badgeTone}>{key}</Badge>
                    <h4 className="mt-1.5 text-sm font-bold text-slate-900">{title}</h4>
                    <p className="text-[11px] text-slate-500 mt-0.5">{desc}</p>
                  </div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={cfg.enabled}
                      onChange={(e) => updateCategory(key, 'enabled', e.target.checked)}
                    />
                    Aktif
                  </label>
                </div>

                {/* Live Usage Bars */}
                <div className="space-y-2 rounded-lg bg-white border border-slate-200 p-2.5 text-[11px]">
                  <div>
                    <div className="flex justify-between text-slate-600 mb-1">
                      <span>Bugün</span>
                      <span className="font-semibold">
                        {usage.today} / {cfg.dailyQuota > 0 ? cfg.dailyQuota : '∞'}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${dailyPct >= 90 ? 'bg-red-500' : 'bg-blue-500'}`}
                        style={{ width: `${cfg.dailyQuota > 0 ? dailyPct : 0}%` }}
                      />
                    </div>
                  </div>
                  <div>
                    <div className="flex justify-between text-slate-600 mb-1">
                      <span>Bu Ay</span>
                      <span className="font-semibold">
                        {usage.month} / {cfg.monthlyQuota > 0 ? cfg.monthlyQuota : '∞'}
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${monthlyPct >= 90 ? 'bg-red-500' : 'bg-emerald-500'}`}
                        style={{ width: `${cfg.monthlyQuota > 0 ? monthlyPct : 0}%` }}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <Field label="Günlük Kota">
                    <Input
                      type="number"
                      min={0}
                      value={cfg.dailyQuota}
                      onChange={(e) => updateCategory(key, 'dailyQuota', Math.max(0, Number(e.target.value) || 0))}
                    />
                  </Field>
                  <Field label="Aylık Kota">
                    <Input
                      type="number"
                      min={0}
                      value={cfg.monthlyQuota}
                      onChange={(e) => updateCategory(key, 'monthlyQuota', Math.max(0, Number(e.target.value) || 0))}
                    />
                  </Field>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <Field label="Meta Şablon Adı">
                      <Input
                        placeholder="orn_randevu_hatirlatma"
                        value={cfg.metaTemplateName}
                        onChange={(e) => updateCategory(key, 'metaTemplateName', e.target.value)}
                      />
                    </Field>
                  </div>
                  <Field label="Dil">
                    <Input
                      placeholder="tr"
                      value={cfg.metaTemplateLang}
                      onChange={(e) => updateCategory(key, 'metaTemplateLang', e.target.value)}
                    />
                  </Field>
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cfg.allowOutside24h}
                    onChange={(e) => updateCategory(key, 'allowOutside24h', e.target.checked)}
                  />
                  24 saat penceresi dışında şablonla gönder
                </label>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Card 3: Automated Reminders */}
      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">Otomatik Randevu Hatırlatma Ayarları</h3>
          <p className="text-xs text-slate-500">
            Arka plan görevi her 5 dakikada bir yaklaşan onaylı/bekleyen randevuları kontrol eder ve yalnızca yukarıda seçili{' '}
            <strong>WhatsApp Cloud API</strong> numarasından <strong>UTILITY (Bilgi Mesajları)</strong> kotasıyla gönderir.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="rounded-lg border border-slate-200 p-4 space-y-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={form.waReminderEnabled}
                onChange={(e) => setForm({ ...form, waReminderEnabled: e.target.checked })}
              />
              1. Otomatik Hatırlatma (Ana)
            </label>
            <Field label="Randevudan kaç saat önce gönderilsin?">
              <Input
                type="number"
                min={1}
                max={168}
                value={form.waReminderHoursBefore}
                onChange={(e) => setForm({ ...form, waReminderHoursBefore: Number(e.target.value) })}
              />
            </Field>
          </div>

          <div className="rounded-lg border border-slate-200 p-4 space-y-3">
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={form.waReminderSecondEnabled}
                onChange={(e) => setForm({ ...form, waReminderSecondEnabled: e.target.checked })}
              />
              2. Otomatik Hatırlatma (Son Hatırlatma)
            </label>
            <Field label="Randevudan kaç saat önce gönderilsin?">
              <Input
                type="number"
                min={1}
                max={72}
                value={form.waReminderSecondHours}
                onChange={(e) => setForm({ ...form, waReminderSecondHours: Number(e.target.value) })}
              />
            </Field>
          </div>
        </div>
      </Card>

      {/* Template Editors */}
      {(
        [
          {
            key: 'waTemplateReminder' as const,
            defaultKey: 'reminder' as const,
            title: 'Otomatik Randevu Hatırlatma Şablonu',
            vars: APPOINTMENT_VARS,
          },
          {
            key: 'waTemplateAppointment' as const,
            defaultKey: 'appointment' as const,
            title: 'Randevu Bilgilendirme Şablonu (Manuel Gönderim)',
            vars: APPOINTMENT_VARS,
          },
          {
            key: 'waTemplateTreatmentPlan' as const,
            defaultKey: 'treatmentPlan' as const,
            title: 'Tedavi Planı Gönderim Şablonu',
            vars: PLAN_VARS,
          },
        ]
      ).map((item) => (
        <Card key={item.key} className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900">{item.title}</h3>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setForm({ ...form, [item.key]: form.defaults[item.defaultKey] })}
            >
              Varsayılana Dön
            </Button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {item.vars.map((token) => (
              <button
                key={token}
                type="button"
                onClick={() => appendVar(item.key, token)}
                className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-mono text-blue-700 hover:bg-blue-100"
              >
                {token}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Field label="Şablon Metni">
              <Textarea
                rows={8}
                value={form[item.key]}
                onChange={(e) => setForm({ ...form, [item.key]: e.target.value })}
                className="text-sm leading-relaxed"
              />
            </Field>
            <div className="space-y-1">
              <span className="block text-sm font-medium text-slate-700">Canlı Önizleme</span>
              <div className="min-h-[190px] whitespace-pre-wrap rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm leading-relaxed text-slate-800">
                {previewSample(form[item.key], form.waClinicName, form.waClinicAddress, form.waClinicPhone)}
              </div>
            </div>
          </div>
        </Card>
      ))}

      {/* Footer Save & Test Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Test telefon (örn: 0532 000 00 00)"
            value={testPhone}
            onChange={(e) => setTestPhone(e.target.value)}
            className="w-full sm:w-52"
          />
          {form.apiChannels.length > 1 && (
            <select
              value={testChannelId}
              onChange={(e) => setTestChannelId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {form.apiChannels.map((ch) => (
                <option key={ch.id} value={ch.id}>
                  {ch.name}
                  {ch.phoneNumber ? ` (${ch.phoneNumber})` : ''}
                </option>
              ))}
            </select>
          )}
          <select
            value={testCategory}
            onChange={(e) => setTestCategory(e.target.value as WaApiCategoryKey)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="UTILITY">Bilgi (UTILITY)</option>
            <option value="AUTHENTICATION">OTP (AUTH)</option>
            <option value="MARKETING">Pazarlama</option>
          </select>
          <select
            value={testTarget}
            onChange={(e) => setTestTarget(e.target.value as any)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="reminder">Hatırlatma</option>
            <option value="appointment">Randevu Bilgisi</option>
            <option value="treatmentPlan">Tedavi Planı</option>
          </select>
          <Button
            variant="secondary"
            disabled={!testPhone.trim() || form.apiChannels.length === 0 || testMutation.isPending}
            onClick={() => testMutation.mutate()}
          >
            {testMutation.isPending ? 'Gönderiliyor...' : 'Test Mesajı Gönder'}
          </Button>
        </div>

        <Button variant="success" disabled={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
          {saveMutation.isPending ? 'Kaydediliyor...' : 'Tüm Ayarları Kaydet'}
        </Button>
      </div>
    </div>
  );
};
