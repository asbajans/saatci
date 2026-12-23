import React, { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { apiError } from '../lib/format';
import { Badge, Button, Field, LoadingText, Modal, Textarea } from './ui';

export type WhatsAppSendTarget =
  | { kind: 'appointment'; id: string; label?: string; defaultMode?: 'info' | 'reminder' }
  | { kind: 'plan'; id: string; label?: string };

export const WhatsAppSendModal: React.FC<{
  target: WhatsAppSendTarget | null;
  onClose: () => void;
  onSent?: () => void;
}> = ({ target, onClose, onSent }) => {
  const [mode, setMode] = useState<'info' | 'reminder'>('info');
  const [onlyRemaining, setOnlyRemaining] = useState(false);
  const [message, setMessage] = useState('');
  const [feedback, setFeedback] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(null);

  useEffect(() => {
    if (!target) return;
    setMode(target.kind === 'appointment' ? target.defaultMode || 'info' : 'info');
    setOnlyRemaining(false);
    setMessage('');
    setFeedback(null);
  }, [target]);

  const previewQuery = useQuery({
    queryKey: ['wa-preview', target?.kind, target?.id, mode, onlyRemaining],
    enabled: Boolean(target),
    queryFn: async () => {
      if (!target) return null;
      if (target.kind === 'appointment') {
        const res = await api.get(`/appointments/${target.id}/whatsapp-preview`, { params: { mode } });
        return res.data.data as { phone: string; patientName: string; text: string };
      }
      const res = await api.get(`/treatment/${target.id}/whatsapp-preview`, {
        params: { includeOnlyRemaining: onlyRemaining ? 'true' : 'false' },
      });
      return res.data.data as { phone: string; patientName: string; text: string };
    },
  });

  useEffect(() => {
    if (previewQuery.data?.text !== undefined) {
      setMessage(previewQuery.data.text);
    }
  }, [previewQuery.data?.text]);

  const sendMutation = useMutation({
    mutationFn: async () => {
      if (!target) throw new Error('Hedef seçilmedi');
      if (target.kind === 'appointment') {
        return (
          await api.post(`/appointments/${target.id}/send-whatsapp`, {
            mode,
            customMessage: message.trim(),
          })
        ).data.data as { status: 'SENT' | 'QUEUED'; note?: string | null; channelName?: string };
      }
      return (
        await api.post(`/treatment/${target.id}/send-whatsapp`, {
          includeOnlyRemaining: onlyRemaining,
          customMessage: message.trim(),
        })
      ).data.data as { status: 'SENT' | 'QUEUED'; note?: string | null; channelName?: string };
    },
    onSuccess: (data) => {
      if (data.status === 'QUEUED') {
        setFeedback({
          tone: 'amber',
          text: `WhatsApp oturumu bağlı olmadığı için mesaj kuyruğa alındı${data.note ? `: ${data.note}` : '.'}`,
        });
      } else {
        setFeedback({
          tone: 'green',
          text: `Mesaj WhatsApp üzerinden gönderildi${data.channelName ? ` (${data.channelName})` : ''}.`,
        });
      }
      onSent?.();
    },
    onError: (error) => {
      setFeedback({ tone: 'red', text: apiError(error) });
    },
  });

  if (!target) return null;

  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      title={target.kind === 'appointment' ? "WhatsApp'tan Randevu Gönder" : "WhatsApp'tan Tedavi Planı Gönder"}
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Kapat
          </Button>
          <Button
            variant="success"
            disabled={sendMutation.isPending || previewQuery.isLoading || !message.trim() || !previewQuery.data?.phone}
            onClick={() => sendMutation.mutate()}
          >
            {sendMutation.isPending ? 'Gönderiliyor...' : 'WhatsApp ile Gönder'}
          </Button>
        </>
      }
    >
      {previewQuery.isLoading ? (
        <LoadingText text="Şablon hazırlanıyor..." />
      ) : previewQuery.isError ? (
        <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {apiError(previewQuery.error)}
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-sm">
            <div>
              <p className="font-semibold text-slate-900">{previewQuery.data?.patientName || target.label || '-'}</p>
              <p className="text-xs text-slate-500">Telefon: {previewQuery.data?.phone || 'Telefon yok!'}</p>
            </div>
            {target.kind === 'appointment' ? (
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant={mode === 'info' ? 'primary' : 'secondary'}
                  onClick={() => setMode('info')}
                >
                  Bilgilendirme
                </Button>
                <Button
                  size="sm"
                  variant={mode === 'reminder' ? 'primary' : 'secondary'}
                  onClick={() => setMode('reminder')}
                >
                  Hatırlatma
                </Button>
              </div>
            ) : (
              <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={onlyRemaining}
                  onChange={(e) => setOnlyRemaining(e.target.checked)}
                />
                Sadece kalan işlemleri dahil et
              </label>
            )}
          </div>

          {!previewQuery.data?.phone && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              Bu kayıtta geçerli bir telefon numarası bulunamadığı için WhatsApp mesajı gönderilemez.
            </div>
          )}

          <Field label="Mesaj İçeriği (gönderimden önce düzenleyebilirsiniz)">
            <Textarea
              rows={9}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="font-normal leading-relaxed"
            />
          </Field>

          {feedback && (
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <Badge tone={feedback.tone}>
                {feedback.tone === 'green' ? 'Gönderildi' : feedback.tone === 'amber' ? 'Kuyrukta' : 'Hata'}
              </Badge>
              <span className="text-slate-700">{feedback.text}</span>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
};
