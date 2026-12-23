import React, { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { apiError } from '../../lib/format';
import { Badge, Button, Card, Field, Input, LoadingText, Textarea } from '../ui';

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
  defaults: {
    reminder: string;
    appointment: string;
    treatmentPlan: string;
  };
  channel: {
    id: string;
    name: string;
    provider: string;
    sessionStatus: string;
    phoneNumber?: string | null;
    isConnected: boolean;
  } | null;
};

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

export const WhatsAppTemplatesPanel: React.FC = () => {
  const queryClient = useQueryClient();
  const [form, setForm] = useState<WaTemplateData | null>(null);
  const [testPhone, setTestPhone] = useState('');
  const [testTarget, setTestTarget] = useState<'reminder' | 'appointment' | 'treatmentPlan'>('reminder');
  const [notice, setNotice] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(null);

  const query = useQuery({
    queryKey: ['wa-templates'],
    queryFn: async () => (await api.get('/integrations/whatsapp-templates')).data.data as WaTemplateData,
  });

  useEffect(() => {
    if (query.data) {
      setForm(query.data);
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
      });
      return res.data.data as WaTemplateData;
    },
    onSuccess: (data) => {
      if (data) setForm(data);
      queryClient.invalidateQueries({ queryKey: ['wa-templates'] });
      setNotice({ tone: 'green', text: 'WhatsApp şablon ve hatırlatma ayarları kaydedildi.' });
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
      return (await api.post('/integrations/whatsapp-templates/test', { phone: testPhone.trim(), text })).data.data;
    },
    onSuccess: (data: any) => {
      setNotice({
        tone: data?.status === 'QUEUED' ? 'amber' : 'green',
        text:
          data?.status === 'QUEUED'
            ? 'Test mesajı kuyruğa alındı (WhatsApp oturumu bağlı değil).'
            : 'Test mesajı WhatsApp üzerinden gönderildi.',
      });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const appendVar = (field: 'waTemplateReminder' | 'waTemplateAppointment' | 'waTemplateTreatmentPlan', token: string) => {
    setForm((prev) => (prev ? { ...prev, [field]: `${prev[field]}${prev[field].endsWith(' ') || !prev[field] ? '' : ' '}${token}` } : prev));
  };

  if (query.isLoading || !form) {
    return (
      <Card className="p-6">
        <LoadingText text="WhatsApp şablon ayarları yükleniyor..." />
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

      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900">Aktif WhatsApp Kanalı</h3>
            <p className="text-xs text-slate-500">
              Otomatik hatırlatmalar ve manuel plan/randevu gönderimleri bu kanal üzerinden iletilir.
            </p>
          </div>
          {form.channel ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={form.channel.isConnected ? 'green' : 'amber'}>
                {form.channel.isConnected ? 'Bağlı' : 'Kuyruk Modu / Bağlı Değil'}
              </Badge>
              <span className="text-sm font-medium text-slate-700">{form.channel.name}</span>
              {form.channel.phoneNumber && (
                <span className="text-xs text-slate-500">({form.channel.phoneNumber})</span>
              )}
            </div>
          ) : (
            <Badge tone="red">Aktif WhatsApp kanalı yok</Badge>
          )}
        </div>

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

      <Card className="p-5 space-y-4">
        <div>
          <h3 className="text-base font-bold text-slate-900">Otomatik Randevu Hatırlatma Ayarları</h3>
          <p className="text-xs text-slate-500">
            Arka plan görevi her 5 dakikada bir yaklaşan onaylı/bekleyen randevuları kontrol eder. Demo modunda otomatik gönderim yapılmaz.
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Test telefon (örn: 0532 000 00 00)"
            value={testPhone}
            onChange={(e) => setTestPhone(e.target.value)}
            className="w-full sm:w-56"
          />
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
            disabled={!testPhone.trim() || testMutation.isPending}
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
