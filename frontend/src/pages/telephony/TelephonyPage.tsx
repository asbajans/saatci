import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Badge, Button, Card, Empty, Field, Input, LoadingText, Modal, PageHeader, Select, Textarea } from '../../components/ui';
import { apiError, dateTime } from '../../lib/format';
import { CallLog } from '../../types';

const CALL_STATUS_LABEL: Record<string, string> = {
  RINGING: 'Çalıyor',
  IN_PROGRESS: 'Görüşmede',
  COMPLETED: 'Tamamlandı',
  MISSED: 'Cevapsız',
  FAILED: 'Başarısız',
  VOICEMAIL: 'Sesli Mesaj',
};

const SENTIMENT_TONE: Record<string, 'green' | 'amber' | 'red' | 'slate'> = {
  POSITIVE: 'green',
  NEUTRAL: 'slate',
  NEGATIVE: 'amber',
  URGENT: 'red',
};

const INTENT_LABEL: Record<string, string> = {
  APPOINTMENT: 'Randevu Talebi',
  PRICE_INQUIRY: 'Fiyat Bilgisi',
  COMPLAINT: 'Şikayet / Memnuniyetsizlik',
  FOLLOW_UP: 'Takip / Kontrol',
  OTHER: 'Diğer',
};

const formatDuration = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}dk ${String(s).padStart(2, '0')}sn`;
};

export const TelephonyPage: React.FC = () => {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [newCallModal, setNewCallModal] = useState(false);
  const [outboundModal, setOutboundModal] = useState(false);

  const [newCallForm, setNewCallForm] = useState({
    fromNumber: '',
    toNumber: '',
    direction: 'INBOUND',
    durationSec: '120',
    recordingUrl: '',
    transcriptText: '',
    notes: '',
    autoAnalyze: true,
  });

  const [outboundForm, setOutboundForm] = useState({
    toNumber: '',
    extension: '101',
    callerId: '',
  });

  const statusQuery = useQuery({
    queryKey: ['telephony-status'],
    queryFn: async () => (await api.get('/telephony/status')).data.data as any,
    refetchInterval: 15_000,
  });

  const callsQuery = useQuery({
    queryKey: ['telephony-calls', search, statusFilter],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (search.trim()) params.set('q', search.trim());
      if (statusFilter) params.set('status', statusFilter);
      return (await api.get(`/telephony/calls?${params.toString()}`)).data.data as CallLog[];
    },
    refetchInterval: 10_000,
  });

  const calls = callsQuery.data || [];
  const selectedCall = calls.find((c) => c.id === selectedId) || calls[0] || null;

  const transcribeMutation = useMutation({
    mutationFn: async (call: CallLog) =>
      (await api.post(`/telephony/calls/${call.id}/transcribe`, { autoAnalyze: true })).data.data,
    onSuccess: () => {
      setNotice({ tone: 'green', text: 'Ses kaydı Whisper ile transkript edildi ve AI analizi güncellendi.' });
      queryClient.invalidateQueries({ queryKey: ['telephony-calls'] });
      queryClient.invalidateQueries({ queryKey: ['telephony-status'] });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const analyzeMutation = useMutation({
    mutationFn: async (call: CallLog) => (await api.post(`/telephony/calls/${call.id}/analyze`)).data.data,
    onSuccess: () => {
      setNotice({ tone: 'green', text: 'Çağrı transkripti AI Agent tarafından yorumlandı.' });
      queryClient.invalidateQueries({ queryKey: ['telephony-calls'] });
      queryClient.invalidateQueries({ queryKey: ['telephony-status'] });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const createCallMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/telephony/calls', {
          ...newCallForm,
          durationSec: Number(newCallForm.durationSec) || 0,
        })
      ).data.data,
    onSuccess: (created) => {
      setNewCallModal(false);
      setNewCallForm({
        fromNumber: '',
        toNumber: '',
        direction: 'INBOUND',
        durationSec: '120',
        recordingUrl: '',
        transcriptText: '',
        notes: '',
        autoAnalyze: true,
      });
      if (created?.id) setSelectedId(created.id);
      setNotice({ tone: 'green', text: 'Çağrı kaydı oluşturuldu.' });
      queryClient.invalidateQueries({ queryKey: ['telephony-calls'] });
      queryClient.invalidateQueries({ queryKey: ['telephony-status'] });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const outboundMutation = useMutation({
    mutationFn: async () => (await api.post('/telephony/calls/outbound', outboundForm)).data.data,
    onSuccess: () => {
      setOutboundModal(false);
      setNotice({ tone: 'green', text: 'Santral üzerinden arama başlatıldı.' });
      queryClient.invalidateQueries({ queryKey: ['telephony-calls'] });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const st = statusQuery.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Santral & AI Çağrı Merkezi"
        subtitle="Asterisk / Twilio / Zadarma / CallCrafter çağrıları, Whisper ses transkripti ve AI Agent yorumlama"
        action={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setOutboundModal(true)}>
              📞 Santralden Ara
            </Button>
            <Button onClick={() => setNewCallModal(true)}>+ Çağrı / Transkript Ekle</Button>
          </div>
        }
      />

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

      <div className="grid gap-4 md:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs font-semibold uppercase text-slate-400">Asterisk AMI Santral</div>
          <div className="mt-2 flex items-center gap-2">
            <Badge tone={st?.asteriskAmi?.connected ? 'green' : st?.asteriskAmi?.configured ? 'amber' : 'slate'}>
              {st?.asteriskAmi?.connected ? 'Bağlı' : st?.asteriskAmi?.configured ? 'Bağlanıyor' : 'Yapılandırılmadı'}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {st?.asteriskAmi?.host ? `${st.asteriskAmi.host}:${st.asteriskAmi.port}` : 'Entegrasyonlar → Asterisk AMI'}
          </p>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold uppercase text-slate-400">AI & Transkript Motoru</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            <Badge tone={st?.aiConfigured ? 'green' : 'amber'}>
              AI: {st?.aiConfigured ? `${st.aiProvider} (${st.aiModel})` : 'Eksik'}
            </Badge>
            <Badge tone={st?.whisperConfigured ? 'green' : 'slate'}>
              STT: {st?.whisperConfigured ? 'Hazır' : 'Eksik'}
            </Badge>
          </div>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold uppercase text-slate-400">Toplam Çağrı</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{st?.stats?.totalCalls ?? calls.length}</div>
          <p className="text-xs text-slate-500">Transkript: {st?.stats?.transcribedCalls ?? 0}</p>
        </Card>

        <Card className="p-4">
          <div className="text-xs font-semibold uppercase text-slate-400">AI Yorumlanan</div>
          <div className="mt-1 text-2xl font-bold text-blue-700">{st?.stats?.analyzedCalls ?? 0}</div>
          <p className="text-xs text-slate-500">Okliva Lisans: {st?.license?.status || 'Aktif'}</p>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5 flex flex-col overflow-hidden">
          <div className="border-b border-slate-200 p-3 flex gap-2">
            <Input
              placeholder="Telefon, hasta, transkript ara..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="w-36">
              <option value="">Tüm Durum</option>
              <option value="COMPLETED">Tamamlandı</option>
              <option value="IN_PROGRESS">Görüşmede</option>
              <option value="MISSED">Cevapsız</option>
              <option value="RINGING">Çalıyor</option>
            </Select>
          </div>
          <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
            {callsQuery.isLoading ? (
              <div className="p-4">
                <LoadingText text="Çağrılar yükleniyor..." />
              </div>
            ) : calls.length === 0 ? (
              <div className="p-6">
                <Empty
                  title="Henüz santral çağrı kaydı yok"
                  hint="Webhook veya manuel kayıt ile başlayabilirsiniz."
                />
              </div>
            ) : (
              calls.map((call) => {
                const active = selectedCall?.id === call.id;
                const displayPerson = call.patient
                  ? `${call.patient.name} ${call.patient.surname} (${call.patient.hastaNo})`
                  : call.lead?.name || call.fromNumber;
                return (
                  <button
                    key={call.id}
                    type="button"
                    onClick={() => setSelectedId(call.id)}
                    className={`w-full text-left p-3.5 transition ${
                      active ? 'bg-blue-50/80 border-l-4 border-blue-600' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm text-slate-900 truncate">
                        {call.direction === 'INBOUND' ? '📥' : '📤'} {displayPerson}
                      </span>
                      <Badge tone={call.status === 'COMPLETED' ? 'green' : call.status === 'MISSED' ? 'red' : 'amber'}>
                        {CALL_STATUS_LABEL[call.status] || call.status}
                      </Badge>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
                      <span>
                        {call.fromNumber} · {call.provider} · {formatDuration(call.durationSec)}
                      </span>
                      <span>{dateTime(call.startedAt)}</span>
                    </div>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {call.routingMode === 'ai' && <Badge tone="blue">Sesli AI</Badge>}
                      {call.transcriptStatus === 'COMPLETED' && <Badge tone="slate">Transkript Hazır</Badge>}
                      {call.aiSentiment && (
                        <Badge tone={SENTIMENT_TONE[call.aiSentiment] || 'slate'}>
                          {call.aiSentiment} {call.aiScore != null ? `(${call.aiScore}/100)` : ''}
                        </Badge>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </Card>

        <Card className="lg:col-span-7 p-5">
          {!selectedCall ? (
            <Empty
              title="Çağrı seçilmedi"
              hint="Detay, transkript ve AI yorumunu görmek için soldan bir çağrı seçin."
            />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">
                    {selectedCall.patient
                      ? `${selectedCall.patient.name} ${selectedCall.patient.surname}`
                      : selectedCall.lead?.name || selectedCall.fromNumber}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {selectedCall.fromNumber} → {selectedCall.toNumber || 'Klinik Santral'} · {selectedCall.provider} ·{' '}
                    {formatDuration(selectedCall.durationSec)} · {dateTime(selectedCall.startedAt)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {selectedCall.recordingUrl && (
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={transcribeMutation.isPending}
                      onClick={() => transcribeMutation.mutate(selectedCall)}
                    >
                      {transcribeMutation.isPending ? 'Transkript ediliyor...' : '🎙️ Whisper Transkript'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    disabled={analyzeMutation.isPending || !selectedCall.transcriptText}
                    onClick={() => analyzeMutation.mutate(selectedCall)}
                  >
                    {analyzeMutation.isPending ? 'AI Yorumluyor...' : '✨ AI Agent ile Yorumla'}
                  </Button>
                </div>
              </div>

              {selectedCall.recordingUrl && (
                <div className="rounded-lg bg-slate-50 p-3">
                  <div className="text-xs font-semibold text-slate-500 mb-1.5">Ses Kaydı</div>
                  <audio controls src={selectedCall.recordingUrl} className="w-full h-9" />
                </div>
              )}

              {selectedCall.aiSummary && (
                <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-4 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold uppercase tracking-wide text-blue-700">
                      ✨ AI Agent Değerlendirmesi
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {selectedCall.aiIntent && (
                        <Badge tone="blue">{INTENT_LABEL[selectedCall.aiIntent] || selectedCall.aiIntent}</Badge>
                      )}
                      {selectedCall.aiSentiment && (
                        <Badge tone={SENTIMENT_TONE[selectedCall.aiSentiment] || 'slate'}>
                          {selectedCall.aiSentiment}
                        </Badge>
                      )}
                      {selectedCall.aiScore != null && (
                        <Badge tone="green">Dönüşüm Skoru: {selectedCall.aiScore}/100</Badge>
                      )}
                      {selectedCall.aiAnalysis?.agentQualityScore != null && (
                        <Badge tone="slate">Kalite: {selectedCall.aiAnalysis.agentQualityScore}/100</Badge>
                      )}
                    </div>
                  </div>
                  <p className="text-sm text-slate-800">{selectedCall.aiSummary}</p>
                  {selectedCall.aiSuggestedAction && (
                    <div className="rounded-lg bg-white/80 p-2.5 text-xs text-slate-700">
                      <strong>Önerilen Aksiyon:</strong> {selectedCall.aiSuggestedAction}
                    </div>
                  )}
                  {selectedCall.aiAnalysis?.treatmentTopics && selectedCall.aiAnalysis.treatmentTopics.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      <span className="text-xs font-semibold text-slate-600 mr-1">Tedaviler:</span>
                      {selectedCall.aiAnalysis.treatmentTopics.map((t) => (
                        <Badge key={t} tone="blue">
                          {t}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {selectedCall.aiAnalysis?.objections && selectedCall.aiAnalysis.objections.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      <span className="text-xs font-semibold text-slate-600 mr-1">İtirazlar:</span>
                      {selectedCall.aiAnalysis.objections.map((o) => (
                        <Badge key={o} tone="amber">
                          {o}
                        </Badge>
                      ))}
                    </div>
                  )}
                  {selectedCall.aiAnalysis?.agentFeedback && (
                    <p className="text-xs text-slate-600">
                      <strong>Temsilci Geri Bildirimi:</strong> {selectedCall.aiAnalysis.agentFeedback}
                    </p>
                  )}
                </div>
              )}

              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-400 mb-1.5">
                  Konuşma Transkripti ({selectedCall.transcriptStatus})
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700 whitespace-pre-wrap max-h-72 overflow-y-auto">
                  {selectedCall.transcriptText || 'Henüz transkript yok. Ses kaydı URL varsa "Whisper Transkript" butonuna tıklayın.'}
                </div>
              </div>
            </div>
          )}
        </Card>
      </div>

      <Modal open={newCallModal} onClose={() => setNewCallModal(false)} title="Çağrı / Transkript Kaydı Ekle">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Arayan Numara">
              <Input
                value={newCallForm.fromNumber}
                onChange={(e) => setNewCallForm((p) => ({ ...p, fromNumber: e.target.value }))}
                placeholder="0532 123 45 67"
              />
            </Field>
            <Field label="Yön">
              <Select
                value={newCallForm.direction}
                onChange={(e) => setNewCallForm((p) => ({ ...p, direction: e.target.value }))}
              >
                <option value="INBOUND">Gelen Çağrı</option>
                <option value="OUTBOUND">Giden Çağrı</option>
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Süre (saniye)">
              <Input
                type="number"
                value={newCallForm.durationSec}
                onChange={(e) => setNewCallForm((p) => ({ ...p, durationSec: e.target.value }))}
              />
            </Field>
            <Field label="Ses Kaydı URL (opsiyonel)">
              <Input
                value={newCallForm.recordingUrl}
                onChange={(e) => setNewCallForm((p) => ({ ...p, recordingUrl: e.target.value }))}
                placeholder="https://.../recording.mp3"
              />
            </Field>
          </div>
          <Field label="Konuşma Transkripti">
            <Textarea
              rows={5}
              value={newCallForm.transcriptText}
              onChange={(e) => setNewCallForm((p) => ({ ...p, transcriptText: e.target.value }))}
              placeholder="Hasta: Merhaba, implant fiyatı öğrenebilir miyim?..."
            />
          </Field>
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={newCallForm.autoAnalyze}
              onChange={(e) => setNewCallForm((p) => ({ ...p, autoAnalyze: e.target.checked }))}
            />
            Kaydedince AI Agent ile otomatik yorumla
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setNewCallModal(false)}>
              İptal
            </Button>
            <Button disabled={createCallMutation.isPending || !newCallForm.fromNumber.trim()} onClick={() => createCallMutation.mutate()}>
              {createCallMutation.isPending ? 'Kaydediliyor...' : 'Kaydet'}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal open={outboundModal} onClose={() => setOutboundModal(false)} title="Santral Üzerinden Arama Başlat">
        <div className="space-y-3">
          <Field label="Aranacak Numara">
            <Input
              value={outboundForm.toNumber}
              onChange={(e) => setOutboundForm((p) => ({ ...p, toNumber: e.target.value }))}
              placeholder="0532 123 45 67"
            />
          </Field>
          <Field label="Dahili (Extension)">
            <Input
              value={outboundForm.extension}
              onChange={(e) => setOutboundForm((p) => ({ ...p, extension: e.target.value }))}
              placeholder="101"
            />
          </Field>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setOutboundModal(false)}>
              İptal
            </Button>
            <Button disabled={outboundMutation.isPending || !outboundForm.toNumber.trim()} onClick={() => outboundMutation.mutate()}>
              {outboundMutation.isPending ? 'Aranıyor...' : 'Aramayı Başlat'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
