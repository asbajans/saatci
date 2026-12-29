import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { useAppStore } from '../../store/appStore';
import { useEntitlements, useLicense } from '../../lib/license';
import { ROLE_LABELS, ROUTES } from '../../lib/constants';
import { CHANNEL_ICON, CHANNEL_LABEL, CHANNEL_TONE, useMessagingStatus } from '../../lib/messaging';
import { apiError } from '../../lib/format';
import {
  Badge,
  Button,
  Card,
  Empty,
  Field,
  Input,
  LoadingText,
  Modal,
  PageHeader,
  Select,
} from '../../components/ui';
import { MessagingChannel } from '../../types';

type StaffMember = { id: string; name: string; role: string; email?: string };
type ChannelFilterTab = 'ALL' | 'WA_QR' | 'WA_API' | 'INSTAGRAM' | 'MESSENGER' | 'OTHER';

const QR_SESSION_LABEL: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'slate' }> = {
  CONNECTED: { label: 'QR Bağlı', tone: 'green' },
  QR_READY: { label: 'QR Taranmayı Bekliyor', tone: 'amber' },
  CONNECTING: { label: 'Bağlanıyor...', tone: 'amber' },
  DISCONNECTED: { label: 'Bağlantı Kopuk', tone: 'red' },
  ERROR: { label: 'Oturum Hatası', tone: 'red' },
  IDLE: { label: 'Henüz Bağlanmadı', tone: 'slate' },
};

const PROVIDER_LABEL: Record<string, string> = {
  WA_QR_BRIDGE: 'WhatsApp QR (Manuel)',
  META_CLOUD: 'WhatsApp / Meta Cloud API',
  OKLIVA_META_HUB: 'Okliva Meta Hub (API)',
  TWILIO_SMS: 'Twilio SMS',
  SMTP_EMAIL: 'SMTP E-posta',
  CUSTOM_WEBHOOK: 'Özel Webhook',
};

const filterChannel = (ch: MessagingChannel, tab: ChannelFilterTab) => {
  if (tab === 'ALL') return true;
  if (tab === 'WA_QR') return ch.type === 'WHATSAPP' && ch.provider === 'WA_QR_BRIDGE';
  if (tab === 'WA_API') return ch.type === 'WHATSAPP' && ch.provider !== 'WA_QR_BRIDGE';
  if (tab === 'INSTAGRAM') return ch.type === 'INSTAGRAM';
  if (tab === 'MESSENGER') return ch.type === 'MESSENGER';
  return !['WHATSAPP', 'INSTAGRAM', 'MESSENGER'].includes(ch.type);
};

export const ChannelsPage: React.FC = () => {
  const { user } = useAppStore();
  const isAdmin = user?.role === 'ADMIN';
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const entitlements = useEntitlements();
  const { data: license } = useLicense();
  const messagingStatus = useMessagingStatus();

  const [tab, setTab] = useState<ChannelFilterTab>('ALL');
  const [notice, setNotice] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(null);

  // Per-channel QR modal (ADMIN only)
  const [qrChannel, setQrChannel] = useState<MessagingChannel | null>(null);
  const [qrError, setQrError] = useState('');

  // Create new QR WhatsApp line modal (ADMIN only)
  const [createQrOpen, setCreateQrOpen] = useState(false);
  const [newQrForm, setNewQrForm] = useState<{
    name: string;
    phoneNumber: string;
    accessMode: 'ASSIGNED_ONLY' | 'ALL_STAFF';
    userIds: string[];
  }>({ name: '', phoneNumber: '', accessMode: 'ASSIGNED_ONLY', userIds: [] });

  // Edit channel metadata modal (ADMIN only)
  const [editChannel, setEditChannel] = useState<MessagingChannel | null>(null);
  const [editForm, setEditForm] = useState({ name: '', phoneNumber: '', isActive: true });

  // Staff assignment modal (ADMIN only)
  const [assignChannel, setAssignChannel] = useState<MessagingChannel | null>(null);
  const [assignAccessMode, setAssignAccessMode] = useState<'ASSIGNED_ONLY' | 'ALL_STAFF'>('ASSIGNED_ONLY');
  const [assignUserIds, setAssignUserIds] = useState<string[]>([]);
  const [staffSearch, setStaffSearch] = useState('');

  const channelsQuery = useQuery({
    queryKey: ['messaging', 'channels'],
    enabled: Boolean(messagingStatus.data),
    queryFn: async () => (await api.get('/messaging/channels')).data.data as MessagingChannel[],
    refetchInterval: 20000,
  });

  const staffQuery = useQuery({
    queryKey: ['users', 'all-assignable'],
    enabled: isAdmin && Boolean(messagingStatus.data),
    queryFn: async () => {
      const rows = (await api.get('/users')).data.data as StaffMember[];
      return [...rows].sort((a, b) => a.name.localeCompare(b.name, 'tr'));
    },
  });

  const channels = channelsQuery.data || [];
  const staff = staffQuery.data || [];

  const filteredChannels = useMemo(
    () => channels.filter((ch) => filterChannel(ch, tab)),
    [channels, tab]
  );

  const filteredStaff = useMemo(() => {
    const q = staffSearch.trim().toLowerCase();
    if (!q) return staff;
    return staff.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (ROLE_LABELS[s.role] || s.role).toLowerCase().includes(q) ||
        (s.email || '').toLowerCase().includes(q)
    );
  }, [staff, staffSearch]);

  const counts = useMemo(
    () => ({
      ALL: channels.length,
      WA_QR: channels.filter((c) => filterChannel(c, 'WA_QR')).length,
      WA_API: channels.filter((c) => filterChannel(c, 'WA_API')).length,
      INSTAGRAM: channels.filter((c) => filterChannel(c, 'INSTAGRAM')).length,
      MESSENGER: channels.filter((c) => filterChannel(c, 'MESSENGER')).length,
      OTHER: channels.filter((c) => filterChannel(c, 'OTHER')).length,
    }),
    [channels]
  );

  const qrLimit = license?.quotas?.whatsappSessionsLimit ?? null;
  const qrLimitReached = qrLimit !== null && counts.WA_QR >= qrLimit;

  const invalidateChannels = () => {
    queryClient.invalidateQueries({ queryKey: ['messaging', 'channels'] });
    queryClient.invalidateQueries({ queryKey: ['messaging', 'channels-filter'] });
  };

  // Per-channel QR mutations & status polling
  const qrConnectMutation = useMutation({
    mutationFn: async (params: { channelId: string; forceReset?: boolean }) =>
      (await api.post(`/messaging/channels/${params.channelId}/qr/connect`, { forceReset: Boolean(params.forceReset) }))
        .data.data,
    onMutate: () => setQrError(''),
    onSuccess: () => {
      setQrError('');
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channel-qr-status', qrChannel?.id] });
      invalidateChannels();
    },
    onError: (err) => setQrError(apiError(err)),
  });

  const qrStatusQuery = useQuery({
    queryKey: ['messaging', 'channel-qr-status', qrChannel?.id],
    enabled: isAdmin && Boolean(qrChannel?.id) && !qrConnectMutation.isPending,
    queryFn: async () =>
      (await api.get(`/messaging/channels/${qrChannel!.id}/qr/status`)).data.data as {
        channelId: string;
        channelName: string;
        sessionId: string;
        status: string;
        qrImageUrl?: string | null;
        bridgeOnline?: boolean;
        queuedCount?: number;
      },
    refetchInterval: 4000,
  });

  const qrSyncMutation = useMutation({
    mutationFn: async (channelId: string) =>
      (await api.post(`/messaging/channels/${channelId}/qr/sync`, { limit: 80 })).data.data,
    onSuccess: (data: any) => {
      queryClient.invalidateQueries({ queryKey: ['messaging'] });
      setNotice({
        tone: 'green',
        text: `Eşitleme tamamlandı: ${data.imported} yeni mesaj alındı, ${data.flushed?.sent ?? 0} bekleyen mesaj gönderildi.`,
      });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const qrDisconnectMutation = useMutation({
    mutationFn: async (channelId: string) => api.post(`/messaging/channels/${channelId}/qr/disconnect`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channel-qr-status', qrChannel?.id] });
      invalidateChannels();
      setNotice({ tone: 'amber', text: 'QR WhatsApp oturumu kapatıldı.' });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const createQrLineMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/messaging/whatsapp-qr/lines', {
          name: newQrForm.name.trim(),
          phoneNumber: newQrForm.phoneNumber.trim() || undefined,
          accessMode: newQrForm.accessMode,
          userIds: newQrForm.userIds,
          autoConnect: true,
        })
      ).data.data as { channel: MessagingChannel; session: any },
    onSuccess: ({ channel }) => {
      invalidateChannels();
      setCreateQrOpen(false);
      setNewQrForm({ name: '', phoneNumber: '', accessMode: 'ASSIGNED_ONLY', userIds: [] });
      setNotice({ tone: 'green', text: `"${channel.name}" QR WhatsApp hattı oluşturuldu. QR kodu okutarak bağlayın.` });
      setQrChannel(channel);
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const saveEditMutation = useMutation({
    mutationFn: async () => {
      if (!editChannel) return;
      await api.patch(`/messaging/channels/${editChannel.id}`, {
        name: editForm.name.trim(),
        phoneNumber: editForm.phoneNumber.trim() || null,
        isActive: editForm.isActive,
      });
    },
    onSuccess: () => {
      invalidateChannels();
      setEditChannel(null);
      setNotice({ tone: 'green', text: 'Kanal bilgileri güncellendi.' });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const deleteChannelMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/messaging/channels/${id}`),
    onSuccess: () => {
      invalidateChannels();
      setNotice({ tone: 'green', text: 'Kanal silindi.' });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const syncIntegrationsMutation = useMutation({
    mutationFn: async () => api.post('/messaging/channels/sync'),
    onSuccess: () => {
      invalidateChannels();
      setNotice({ tone: 'green', text: 'Kanallar entegrasyonlardan senkronize edildi.' });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const saveAssignmentsMutation = useMutation({
    mutationFn: async () => {
      if (!assignChannel) return;
      await api.put(`/messaging/channels/${assignChannel.id}/assignments`, {
        accessMode: assignAccessMode,
        userIds: assignUserIds,
      });
    },
    onSuccess: () => {
      invalidateChannels();
      setAssignChannel(null);
      setNotice({ tone: 'green', text: 'Personel atamaları kaydedildi.' });
    },
    onError: (err) => setNotice({ tone: 'red', text: apiError(err) }),
  });

  const openAssignModal = (ch: MessagingChannel) => {
    setAssignChannel(ch);
    setAssignAccessMode(ch.accessMode === 'ALL_STAFF' ? 'ALL_STAFF' : 'ASSIGNED_ONLY');
    setAssignUserIds((ch.assignments || []).map((a) => a.userId));
    setStaffSearch('');
  };

  const toggleUserSelection = (list: string[], id: string, setter: (next: string[]) => void) => {
    setter(list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  };

  if (messagingStatus.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader title={isAdmin ? 'Mesajlaşma Kanalları & Atamalar' : 'Kanallarım'} />
        <Card className="p-6">
          <LoadingText text="Mesajlaşma modülü kontrol ediliyor..." />
        </Card>
      </div>
    );
  }

  if (!messagingStatus.data) {
    return (
      <div className="space-y-4">
        <PageHeader title={isAdmin ? 'Mesajlaşma Kanalları & Atamalar' : 'Kanallarım'} />
        <Card>
          <Empty
            title="Mesajlaşma modülü kapalı"
            hint="Modülü açmak için MESSAGING_MODULE_ENABLED=true ayarını yapılandırın."
          />
        </Card>
      </div>
    );
  }

  const qrDisplayStatus = qrStatusQuery.data?.status || qrConnectMutation.data?.status || qrChannel?.sessionStatus || 'IDLE';
  const qrDisplayImg = qrStatusQuery.data?.qrImageUrl || qrConnectMutation.data?.qrImageUrl || null;

  return (
    <div className="space-y-5">
      <PageHeader
        title={isAdmin ? 'Mesajlaşma Kanalları & Personel Atama' : 'Atandığım Mesajlaşma Kanalları'}
        subtitle={
          isAdmin
            ? 'WhatsApp QR hatlarını, WhatsApp API numaralarını, Instagram ve Messenger hesaplarını personellere atayın.'
            : 'Yönetici tarafından size atanan WhatsApp, Instagram ve Messenger hesaplarından doğrudan yazışabilirsiniz.'
        }
        action={
          <div className="flex flex-wrap gap-2">
            {isAdmin && entitlements.whatsappQr && (
              <Button
                variant="success"
                disabled={qrLimitReached}
                title={qrLimitReached ? `Okliva Hub QR hat limitine ulaşıldı (${counts.WA_QR}/${qrLimit})` : undefined}
                onClick={() => {
                  setNewQrForm({ name: '', phoneNumber: '', accessMode: 'ASSIGNED_ONLY', userIds: [] });
                  setCreateQrOpen(true);
                }}
              >
                + Yeni QR WhatsApp Hattı
              </Button>
            )}
            {isAdmin && (
              <>
                <Button
                  variant="secondary"
                  disabled={syncIntegrationsMutation.isPending}
                  onClick={() => syncIntegrationsMutation.mutate()}
                >
                  {syncIntegrationsMutation.isPending ? 'Eşitleniyor...' : 'Entegrasyonlardan Eşitle'}
                </Button>
                <Button variant="secondary" onClick={() => navigate(`${ROUTES.INTEGRATIONS}?tab=waTemplates`)}>
                  WhatsApp API &amp; Kotalar
                </Button>
              </>
            )}
            <Button variant="secondary" onClick={() => invalidateChannels()}>
              Yenile
            </Button>
          </div>
        }
      />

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

      {isAdmin && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 text-xs sm:text-sm text-blue-900 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">Güvenlik ve Gönderim Kuralı</p>
            <Badge tone={qrLimitReached ? 'amber' : 'blue'}>
              QR Hat Kotası (Okliva Hub): {counts.WA_QR} / {qrLimit !== null ? qrLimit : '∞'}
            </Badge>
          </div>
          <p>
            • <strong>QR WhatsApp hatları</strong> yalnızca yönetici tarafından oluşturulabilir ve yönetilebilir; sadece manuel yazışma içindir.
          </p>
          <p>
            • <strong>Otomatik randevu hatırlatmaları, tedavi planı gönderimleri ve sistem mesajları</strong> yalnızca{' '}
            <strong>WhatsApp Cloud API</strong> üzerinden gönderilir (QR bağlantısı asla kullanılmaz).
          </p>
          {qrLimitReached && (
            <p className="font-medium text-amber-800">
              • QR hat limitine ulaşıldı ({counts.WA_QR}/{qrLimit}). Yeni hat eklemek için Okliva Hub lisans panelinden{' '}
              <strong>WA QR Hat Sayısı</strong> limitini artırabilirsiniz.
            </p>
          )}
        </div>
      )}

      {/* Filter tabs */}
      <div className="flex flex-wrap gap-2">
        {(
          [
            { key: 'ALL', label: `Tümü (${counts.ALL})` },
            { key: 'WA_QR', label: `WhatsApp QR (${counts.WA_QR})` },
            { key: 'WA_API', label: `WhatsApp API (${counts.WA_API})` },
            { key: 'INSTAGRAM', label: `Instagram (${counts.INSTAGRAM})` },
            { key: 'MESSENGER', label: `Messenger (${counts.MESSENGER})` },
            ...(counts.OTHER > 0 ? [{ key: 'OTHER' as ChannelFilterTab, label: `Diğer (${counts.OTHER})` }] : []),
          ] as { key: ChannelFilterTab; label: string }[]
        ).map((item) => (
          <button
            key={item.key}
            type="button"
            onClick={() => setTab(item.key)}
            className={`rounded-full px-3.5 py-1.5 text-xs sm:text-sm font-medium transition ${
              tab === item.key
                ? 'bg-blue-600 text-white shadow-sm'
                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {channelsQuery.isLoading ? (
        <Card className="p-6">
          <LoadingText text="Kanallar yükleniyor..." />
        </Card>
      ) : filteredChannels.length === 0 ? (
        <Card>
          <Empty
            title={isAdmin ? 'Bu kategoride kanal bulunamadı' : 'Henüz size atanmış kanal yok'}
            hint={
              isAdmin
                ? 'Yeni QR WhatsApp hattı ekleyebilir veya entegrasyonlardan API kanallarını eşitleyebilirsiniz.'
                : 'Yönetici size bir mesajlaşma kanalı atadığında burada görünecektir.'
            }
          />
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredChannels.map((ch) => {
            const isQr = ch.type === 'WHATSAPP' && ch.provider === 'WA_QR_BRIDGE';
            const unreadCount = ch.unreadMessages || 0;
            const qrBadge = QR_SESSION_LABEL[ch.sessionStatus || 'IDLE'] || QR_SESSION_LABEL.IDLE;
            const assignedList = ch.assignments || [];

            return (
              <Card key={ch.id} className="p-5 flex flex-col justify-between gap-4">
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-lg ${CHANNEL_TONE[ch.type]}`}
                      >
                        {CHANNEL_ICON[ch.type]}
                      </span>
                      <div className="min-w-0">
                        <h3 className="truncate text-base font-bold text-slate-900">{ch.name}</h3>
                        <p className="truncate text-xs text-slate-500">
                          {PROVIDER_LABEL[ch.provider || ''] || CHANNEL_LABEL[ch.type]}
                          {ch.phoneNumber ? ` · ${ch.phoneNumber}` : ''}
                        </p>
                      </div>
                    </div>
                    {unreadCount > 0 && (
                      <span className="shrink-0 inline-flex h-6 min-w-6 items-center justify-center rounded-full bg-blue-600 px-2 text-xs font-bold text-white">
                        {unreadCount}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={ch.isActive ? 'green' : 'slate'}>
                      {ch.isActive ? 'Aktif' : 'Pasif'}
                    </Badge>
                    {isQr ? (
                      <Badge tone={qrBadge.tone}>{qrBadge.label}</Badge>
                    ) : (
                      <Badge tone="blue">{CHANNEL_LABEL[ch.type]}</Badge>
                    )}
                    <Badge tone={ch.accessMode === 'ASSIGNED_ONLY' ? 'amber' : 'slate'}>
                      {ch.accessMode === 'ASSIGNED_ONLY' ? 'Atanan Personel' : 'Tüm Ekip'}
                    </Badge>
                    {ch.aiAutoReply && <Badge tone="blue">AI Oto-Yanıt</Badge>}
                  </div>

                  <div className="text-xs text-slate-500 space-y-1">
                    <p>
                      Toplam konuşma: <strong className="text-slate-700">{ch._count?.conversations ?? 0}</strong>
                      {ch.unreadConversations ? ` · ${ch.unreadConversations} okunmamış sohbet` : ''}
                    </p>
                    {isAdmin && (
                      <p className="truncate font-mono text-[11px] text-slate-400">
                        Kimlik: {ch.externalId}
                      </p>
                    )}
                  </div>

                  {isAdmin && (
                    <div className="rounded-lg bg-slate-50 p-2.5 space-y-1.5">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Yetkili Personeller
                      </p>
                      {ch.accessMode === 'ALL_STAFF' ? (
                        <p className="text-xs text-slate-600">Tüm ekip bu kanala erişebilir.</p>
                      ) : assignedList.length === 0 ? (
                        <p className="text-xs text-amber-700">
                          Henüz personel atanmadı (yalnızca yönetici görebilir).
                        </p>
                      ) : (
                        <div className="flex flex-wrap gap-1">
                          {assignedList.map((a) => (
                            <span
                              key={a.id}
                              className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700"
                            >
                              {a.user.name} · {ROLE_LABELS[a.user.role] || a.user.role}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => navigate(`${ROUTES.MESSAGING}?channelId=${encodeURIComponent(ch.id)}`)}
                  >
                    💬 Yazışmaya Git
                  </Button>

                  {isAdmin && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => openAssignModal(ch)}>
                        👥 Personel Ata
                      </Button>
                      {isQr && (
                        <Button
                          size="sm"
                          variant="success"
                          onClick={() => {
                            setQrError('');
                            setQrChannel(ch);
                          }}
                        >
                          📱 QR
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditChannel(ch);
                          setEditForm({
                            name: ch.name,
                            phoneNumber: ch.phoneNumber || '',
                            isActive: ch.isActive,
                          });
                        }}
                      >
                        Düzenle
                      </Button>
                      {(ch._count?.conversations ?? 0) === 0 && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            if (window.confirm(`"${ch.name}" kanalı kalıcı olarak silinsin mi?`)) {
                              deleteChannelMutation.mutate(ch.id);
                            }
                          }}
                        >
                          Sil
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* New QR WhatsApp Line Modal (ADMIN only) */}
      {isAdmin && (
        <Modal
          open={createQrOpen}
          onClose={() => setCreateQrOpen(false)}
          title="Yeni QR WhatsApp Hattı Ekle"
          footer={
            <>
              <Button variant="secondary" onClick={() => setCreateQrOpen(false)}>
                Vazgeç
              </Button>
              <Button
                variant="success"
                disabled={newQrForm.name.trim().length < 2 || createQrLineMutation.isPending}
                onClick={() => createQrLineMutation.mutate()}
              >
                {createQrLineMutation.isPending ? 'Oluşturuluyor...' : 'Oluştur ve QR Göster'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field label="Hat Adı *">
              <Input
                placeholder="Örn. Satış Hattı 2, Resepsiyon WhatsApp"
                value={newQrForm.name}
                onChange={(e) => setNewQrForm({ ...newQrForm, name: e.target.value })}
              />
            </Field>
            <Field label="Telefon Numarası (Not / Görünür Etiket)">
              <Input
                placeholder="Örn. +90 532 000 00 00"
                value={newQrForm.phoneNumber}
                onChange={(e) => setNewQrForm({ ...newQrForm, phoneNumber: e.target.value })}
              />
            </Field>
            <Field label="Erişim İzni">
              <Select
                value={newQrForm.accessMode}
                onChange={(e) =>
                  setNewQrForm({ ...newQrForm, accessMode: e.target.value as 'ASSIGNED_ONLY' | 'ALL_STAFF' })
                }
              >
                <option value="ASSIGNED_ONLY">Sadece seçilen personeller ve Yönetici</option>
                <option value="ALL_STAFF">Tüm ekip</option>
              </Select>
            </Field>
            {newQrForm.accessMode === 'ASSIGNED_ONLY' && (
              <div className="space-y-2">
                <span className="block text-sm font-medium text-slate-700">Atanacak Personeller</span>
                <div className="max-h-48 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                  {staff.length === 0 ? (
                    <p className="p-3 text-xs text-slate-500">Personel listesi yükleniyor...</p>
                  ) : (
                    staff.map((s) => (
                      <label
                        key={s.id}
                        className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 text-sm hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={newQrForm.userIds.includes(s.id)}
                            onChange={() =>
                              toggleUserSelection(newQrForm.userIds, s.id, (next) =>
                                setNewQrForm({ ...newQrForm, userIds: next })
                              )
                            }
                          />
                          <span className="font-medium text-slate-800">{s.name}</span>
                        </span>
                        <Badge tone="slate">{ROLE_LABELS[s.role] || s.role}</Badge>
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Staff Assignment Modal (ADMIN only) */}
      {isAdmin && assignChannel && (
        <Modal
          open={Boolean(assignChannel)}
          onClose={() => setAssignChannel(null)}
          title={`Personel Ata — ${assignChannel.name}`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setAssignChannel(null)}>
                İptal
              </Button>
              <Button
                variant="primary"
                disabled={saveAssignmentsMutation.isPending}
                onClick={() => saveAssignmentsMutation.mutate()}
              >
                {saveAssignmentsMutation.isPending ? 'Kaydediliyor...' : 'Atamaları Kaydet'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
              <strong>{CHANNEL_ICON[assignChannel.type]} {assignChannel.name}</strong> kanalına kimlerin erişip
              yazışabileceğini belirleyin. Yönetici her zaman tüm kanalları görebilir.
            </div>
            <Field label="Erişim Modu">
              <Select
                value={assignAccessMode}
                onChange={(e) => setAssignAccessMode(e.target.value as 'ASSIGNED_ONLY' | 'ALL_STAFF')}
              >
                <option value="ASSIGNED_ONLY">Sadece Atanan Personeller (Önerilen)</option>
                <option value="ALL_STAFF">Tüm Ekip</option>
              </Select>
            </Field>
            {assignAccessMode === 'ASSIGNED_ONLY' && (
              <div className="space-y-2">
                <Input
                  placeholder="Personel adı veya rol ara..."
                  value={staffSearch}
                  onChange={(e) => setStaffSearch(e.target.value)}
                />
                <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 divide-y divide-slate-100">
                  {filteredStaff.map((s) => (
                    <label
                      key={s.id}
                      className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-sm hover:bg-slate-50"
                    >
                      <span className="flex items-center gap-2.5">
                        <input
                          type="checkbox"
                          checked={assignUserIds.includes(s.id)}
                          onChange={() => toggleUserSelection(assignUserIds, s.id, setAssignUserIds)}
                        />
                        <span className="font-medium text-slate-800">{s.name}</span>
                      </span>
                      <Badge tone="slate">{ROLE_LABELS[s.role] || s.role}</Badge>
                    </label>
                  ))}
                  {filteredStaff.length === 0 && (
                    <p className="p-3 text-xs text-slate-500">Eşleşen personel bulunamadı.</p>
                  )}
                </div>
                <p className="text-xs text-slate-500">Seçili personel: {assignUserIds.length}</p>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Edit Channel Modal (ADMIN only) */}
      {isAdmin && editChannel && (
        <Modal
          open={Boolean(editChannel)}
          onClose={() => setEditChannel(null)}
          title={`Kanalı Düzenle — ${editChannel.name}`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setEditChannel(null)}>
                Vazgeç
              </Button>
              <Button
                variant="primary"
                disabled={editForm.name.trim().length < 2 || saveEditMutation.isPending}
                onClick={() => saveEditMutation.mutate()}
              >
                {saveEditMutation.isPending ? 'Kaydediliyor...' : 'Kaydet'}
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field label="Kanal Adı">
              <Input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} />
            </Field>
            <Field label="Telefon / Bilgi Notu">
              <Input
                value={editForm.phoneNumber}
                onChange={(e) => setEditForm({ ...editForm, phoneNumber: e.target.value })}
              />
            </Field>
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={editForm.isActive}
                onChange={(e) => setEditForm({ ...editForm, isActive: e.target.checked })}
              />
              Kanal aktif
            </label>
          </div>
        </Modal>
      )}

      {/* Per-channel QR Connection Modal (ADMIN only) */}
      {isAdmin && qrChannel && (
        <Modal
          open={Boolean(qrChannel)}
          onClose={() => setQrChannel(null)}
          title={`WhatsApp QR Bağlantısı — ${qrChannel.name}`}
          footer={
            <Button variant="secondary" onClick={() => setQrChannel(null)}>
              Kapat
            </Button>
          }
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={QR_SESSION_LABEL[qrDisplayStatus]?.tone || 'slate'}>
                  {QR_SESSION_LABEL[qrDisplayStatus]?.label || qrDisplayStatus}
                </Badge>
                {(qrStatusQuery.data?.queuedCount ?? 0) > 0 && (
                  <Badge tone="amber">Bekleyen: {qrStatusQuery.data?.queuedCount} mesaj</Badge>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={qrConnectMutation.isPending}
                  onClick={() => qrConnectMutation.mutate({ channelId: qrChannel.id, forceReset: false })}
                >
                  {qrConnectMutation.isPending ? 'Hazırlanıyor...' : 'QR Oluştur / Yenile'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={qrSyncMutation.isPending}
                  onClick={() => qrSyncMutation.mutate(qrChannel.id)}
                >
                  {qrSyncMutation.isPending ? 'Eşitleniyor...' : 'Eşitle'}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={qrDisconnectMutation.isPending}
                  onClick={() => {
                    if (window.confirm(`"${qrChannel.name}" WhatsApp oturumu kapatılsın mı?`)) {
                      qrDisconnectMutation.mutate(qrChannel.id);
                    }
                  }}
                >
                  Çıkış Yap
                </Button>
              </div>
            </div>

            {qrError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {qrError}
              </div>
            )}

            {qrDisplayStatus === 'CONNECTED' ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-center text-sm text-emerald-800">
                ✅ <strong>{qrChannel.name}</strong> bağlı ve çalışıyor. Bu hattan gelen/giden mesajlar yalnızca bu kanala
                atanan personellere ve yöneticiye görünür.
              </div>
            ) : qrDisplayImg ? (
              <div className="flex flex-col items-center gap-3 rounded-lg border border-slate-200 p-4">
                <img
                  src={qrDisplayImg}
                  alt={`${qrChannel.name} QR Kodu`}
                  className="h-64 w-64 rounded-lg border border-slate-200"
                />
                <p className="text-center text-xs text-slate-600">
                  Telefonunuzda <strong>WhatsApp → Bağlı Cihazlar → Cihaz Bağla</strong> adımlarından QR kodu okutun.
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 p-4 text-center text-xs text-slate-600">
                Henüz aktif QR kodu yok.{' '}
                <button
                  type="button"
                  className="text-blue-600 underline font-medium"
                  onClick={() => qrConnectMutation.mutate({ channelId: qrChannel.id, forceReset: false })}
                >
                  QR kodu oluştur
                </button>{' '}
                veya bağlantı takılırsa{' '}
                <button
                  type="button"
                  className="text-amber-700 underline font-medium"
                  onClick={() => qrConnectMutation.mutate({ channelId: qrChannel.id, forceReset: true })}
                >
                  oturumu sıfırlayıp yeniden başlat
                </button>
                .
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
};
