import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api';
import { ROUTES } from '../../lib/constants';
import { useAppStore } from '../../store/appStore';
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
  Textarea,
} from '../../components/ui';
import {
  APPT_STATUS_LABEL,
  APPT_TYPE_LABEL,
  INVOICE_STATUS_LABEL,
  LEAD_STATUS_LABEL,
  PLAN_STATUS_LABEL,
  VISIT_STATUS_LABEL,
  apiError,
  dateOnly,
  dateTime,
  fromLocalInput,
  isToday,
  money,
  splitFullName,
  statusTone,
  toLocalInput,
} from '../../lib/format';
import {
  CHANNEL_ICON,
  CHANNEL_LABEL,
  CHANNEL_TONE,
  CONVERSATION_STATUS_LABEL,
  MESSAGE_STATUS_LABEL,
  useMessagingStatus,
} from '../../lib/messaging';
import { useEntitlements } from '../../lib/license';
import { WhatsAppSendModal, type WhatsAppSendTarget } from '../../components/WhatsAppSendModal';
import {
  ChatMessage,
  Conversation,
  ConversationStatus,
  MessagingChannel,
  MessagingChannelType,
  MessagingContext,
  MessagingDiagnostics,
  MessagingProvider,
  MessagingSubscriptionRefresh,
} from '../../types';

const CONVERSION_LABEL: Record<string, string> = {
  LEAD_CREATED: 'Lead Oluşturuldu',
  LEAD_CONTACTED: 'Lead ile İletişim',
  APPOINTMENT_BOOKED: 'Randevu Alındı',
  CLINIC_VISIT: 'Klinik Ziyareti',
  TREATMENT_APPROVED: 'Tedavi Onaylandı',
  SALE: 'Satış',
  PAYMENT_RECEIVED: 'Ödeme Alındı',
};

const CHANNEL_INTEGRATION_TYPE: Record<MessagingChannelType, string[]> = {
  WHATSAPP: ['WHATSAPP', 'WHATSAPP_QR'],
  MESSENGER: ['META_MESSENGER'],
  INSTAGRAM: ['INSTAGRAM_DM'],
  SMS: ['TWILIO_SMS'],
  EMAIL: ['SMTP_EMAIL'],
  WEBCHAT: ['CUSTOM_WEBHOOK'],
};

const EXTERNAL_ID_LABEL: Record<MessagingChannelType, string> = {
  WHATSAPP: 'Phone Number ID / QR Oturum ID',
  MESSENGER: 'Facebook Sayfa ID',
  INSTAGRAM: 'Instagram Hesap ID',
  SMS: 'Twilio Numara / ID',
  EMAIL: 'E-posta Adresi / ID',
  WEBCHAT: 'Web Widget ID',
};

const QR_SESSION_LABEL: Record<string, { label: string; tone: 'green' | 'amber' | 'red' | 'slate' }> = {
  CONNECTED: { label: 'QR Bağlı', tone: 'green' },
  QR_READY: { label: 'QR Taranmayı Bekliyor', tone: 'amber' },
  CONNECTING: { label: 'Bağlanıyor...', tone: 'amber' },
  DISCONNECTED: { label: 'Bağlantı Kopuk (Kuyruk Aktif)', tone: 'red' },
  ERROR: { label: 'Oturum Hatası', tone: 'red' },
  IDLE: { label: 'Beklemede', tone: 'slate' },
};

const initialsOf = (name?: string | null) => {
  const parts = (name || '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase()).join('');
};

const displayName = (conversation?: Conversation | null) => {
  if (!conversation) return 'Kişi';
  if (conversation.patient) return `${conversation.patient.name} ${conversation.patient.surname}`.trim();
  return conversation.contact.name || conversation.contact.phone || 'Bilinmeyen kişi';
};

const timeShort = (value?: string | null) =>
  value
    ? new Date(value).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })
    : '';

const listTime = (value?: string | null) => {
  if (!value) return '';
  if (isToday(value)) return timeShort(value);
  return new Date(value).toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' });
};

const channelBadge = (type: MessagingChannelType) => (
  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${CHANNEL_TONE[type]}`}>
    <span>{CHANNEL_ICON[type]}</span>
    {CHANNEL_LABEL[type]}
  </span>
);

const conversationTone = (status: ConversationStatus) =>
  status === 'OPEN' ? 'green' : status === 'PENDING' ? 'amber' : 'slate';

type ContextPanelProps = {
  context?: MessagingContext;
  canManagePlan: boolean;
  canSeePayments: boolean;
  onEditContact: () => void;
  onConvert: () => void;
  onAppointment: () => void;
  onPlan: () => void;
  onSendWhatsApp: (target: WhatsAppSendTarget) => void;
};

const ContextPanel: React.FC<ContextPanelProps> = ({
  context,
  canManagePlan,
  canSeePayments,
  onEditContact,
  onConvert,
  onAppointment,
  onPlan,
  onSendWhatsApp,
}) => {
  if (!context) {
    return (
      <Card className="h-full p-4">
        <LoadingText text="Kişi bilgileri yükleniyor..." />
      </Card>
    );
  }

  const { contact, lead, patient } = context;
  const patientInvoices = (patient?.treatmentPlans || []).flatMap((plan) => plan.invoices || []);

  return (
    <Card className="h-full overflow-y-auto">
      <div className="border-b border-slate-200 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Kişi</p>
            <p className="mt-1 text-base font-bold text-slate-900">{contact.name || 'İsimsiz kişi'}</p>
          </div>
          <Button size="sm" variant="secondary" onClick={onEditContact}>
            Düzenle
          </Button>
        </div>
        <div className="mt-3 space-y-1 text-sm text-slate-600">
          <p>{contact.phone || 'Telefon yok'}</p>
          {contact.email && <p>{contact.email}</p>}
          <div className="flex flex-wrap gap-1 pt-1">
            {(contact.identities || []).map((identity) => (
              <span key={identity.id} className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                {CHANNEL_LABEL[identity.channelType]}
                {identity.username ? ` · @${identity.username}` : ''}
              </span>
            ))}
          </div>
        </div>
        {contact.notes && <p className="mt-3 rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{contact.notes}</p>}
      </div>

      {patient ? (
        <div className="border-b border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Hasta</p>
            <Badge tone="green">{patient.hastaNo}</Badge>
          </div>
          <p className="mt-2 text-sm font-semibold text-slate-900">
            {patient.name} {patient.surname}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600">
            <span>TC: {patient.tc}</span>
            <span>Telefon: {patient.phone}</span>
            <span>Bakiye: {money(patient.balance)}</span>
            <span>Tarife: {patient.tariff?.name || '-'}</span>
            <span>Doktor: {patient.dentist?.name || '-'}</span>
          </div>

          {patient.medicalRecord && (
            <div className="mt-3 rounded-lg bg-red-50 p-2 text-xs text-red-800">
              <p className="font-semibold">Tıbbi Notlar</p>
              {patient.medicalRecord.allergies && <p>Alerji: {patient.medicalRecord.allergies}</p>}
              {patient.medicalRecord.chronicDiseases && <p>Kronik: {patient.medicalRecord.chronicDiseases}</p>}
              {patient.medicalRecord.medications && <p>İlaç: {patient.medicalRecord.medications}</p>}
              {patient.medicalRecord.notes && <p>Not: {patient.medicalRecord.notes}</p>}
            </div>
          )}

          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Son Randevular</p>
            {(patient.appointments || []).length === 0 ? (
              <p className="text-xs text-slate-400">Randevu yok.</p>
            ) : (
              <div className="space-y-1">
                {(patient.appointments || []).slice(0, 5).map((appointment) => (
                  <div key={appointment.id} className="rounded-lg border border-slate-100 p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-700">{dateTime(appointment.appointmentDate)}</span>
                      <Badge tone={statusTone(appointment.status)}>{APPT_STATUS_LABEL[appointment.status]}</Badge>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="text-slate-500">
                        {APPT_TYPE_LABEL[appointment.type]} · {appointment.user?.name || 'Atanmadı'}
                      </p>
                      <button
                        type="button"
                        onClick={() => onSendWhatsApp({ kind: 'appointment', id: appointment.id, defaultMode: 'reminder' })}
                        className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        WA Gönder
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Tedavi Planları</p>
            {(patient.treatmentPlans || []).length === 0 ? (
              <p className="text-xs text-slate-400">Plan yok.</p>
            ) : (
              <div className="space-y-1">
                {(patient.treatmentPlans || []).slice(0, 5).map((plan) => (
                  <div key={plan.id} className="rounded-lg border border-slate-100 p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-700">{money(plan.grandTotal ?? plan.totalPrice)}</span>
                      <Badge tone={statusTone(plan.status)}>{PLAN_STATUS_LABEL[plan.status]}</Badge>
                    </div>
                    <div className="mt-1 flex items-center justify-between gap-2">
                      <p className="text-slate-500">
                        {plan.items.length} kalem · {plan.createdBy?.name || 'Sistem'}
                      </p>
                      <button
                        type="button"
                        onClick={() => onSendWhatsApp({ kind: 'plan', id: plan.id })}
                        className="shrink-0 rounded bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 hover:bg-emerald-100"
                      >
                        WA Gönder
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {canSeePayments && (
            <div className="mt-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Ödemeler / Faturalar</p>
              {patientInvoices.length === 0 ? (
                <p className="text-xs text-slate-400">Fatura kaydı yok.</p>
              ) : (
                <div className="space-y-1">
                  {patientInvoices.slice(0, 5).map((invoice) => (
                    <div key={invoice.id} className="rounded-lg border border-slate-100 p-2 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-slate-700">{money(invoice.grandTotal ?? invoice.amount)}</span>
                        <Badge tone={statusTone(invoice.status)}>{INVOICE_STATUS_LABEL[invoice.status]}</Badge>
                      </div>
                      <p className="mt-1 text-slate-500">
                        Ödenen: {money(invoice.paidAmount)} · {invoice.invoiceNo || 'Fatura No yok'}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="mt-4 flex flex-col gap-2">
            <Button size="sm" variant="secondary" onClick={onAppointment}>
              Randevu Ver
            </Button>
            {canManagePlan && (
              <Button size="sm" variant="secondary" onClick={onPlan}>
                Teklif / Tedavi Planı
              </Button>
            )}
          </div>
        </div>
      ) : lead ? (
        <div className="border-b border-slate-200 p-4">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Lead</p>
            <Badge tone={statusTone(lead.status)}>{LEAD_STATUS_LABEL[lead.status]}</Badge>
          </div>
          <p className="mt-2 text-sm font-semibold text-slate-900">{lead.name}</p>
          <div className="mt-2 grid grid-cols-2 gap-2 text-xs text-slate-600">
            <span>Telefon: {lead.phone}</span>
            <span>Kaynak: {lead.source || '-'}</span>
            <span>Kampanya: {lead.campaign?.name || '-'}</span>
            <span>Lead No: {lead.id.slice(0, 8)}</span>
          </div>

          <div className="mt-4">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Randevular</p>
            {(lead.appointments || []).length === 0 ? (
              <p className="text-xs text-slate-400">Randevu yok.</p>
            ) : (
              <div className="space-y-1">
                {(lead.appointments || []).slice(0, 5).map((appointment) => (
                  <div key={appointment.id} className="rounded-lg border border-slate-100 p-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-700">{dateTime(appointment.appointmentDate)}</span>
                      <Badge tone={statusTone(appointment.status)}>{APPT_STATUS_LABEL[appointment.status]}</Badge>
                    </div>
                    <p className="mt-1 text-slate-500">{appointment.user?.name || 'Atanmadı'}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-col gap-2">
            <Button size="sm" onClick={onConvert}>
              Hasta Kaydına Dönüştür
            </Button>
            <Button size="sm" variant="secondary" onClick={onAppointment}>
              Randevu Ver
            </Button>
          </div>
        </div>
      ) : (
        <div className="border-b border-slate-200 p-4">
          <p className="text-sm text-slate-500">Bu kişi henüz lead veya hasta kaydına bağlı değil.</p>
          <Button className="mt-3" size="sm" onClick={onConvert}>
            Hasta Kaydına Dönüştür
          </Button>
        </div>
      )}

      {(patient?.visits?.length || lead?.visits?.length) ? (
        <div className="p-4">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Son Ziyaretler</p>
          <div className="space-y-1">
            {(patient?.visits || lead?.visits || []).slice(0, 5).map((visit) => (
              <div key={visit.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 p-2 text-xs">
                <span className="text-slate-600">{visit.protokolNo}</span>
                <span className="text-slate-400">{dateOnly(visit.visitDate)}</span>
                <Badge tone={statusTone(visit.status)}>{VISIT_STATUS_LABEL[visit.status]}</Badge>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </Card>
  );
};

const MessagingInbox: React.FC = () => {
  const { user } = useAppStore();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const scrollRef = useRef<HTMLDivElement>(null);

  const urlChannelId = searchParams.get('channelId') || '';

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [channelFilter, setChannelFilter] = useState('');
  const [accountFilter, setAccountFilter] = useState(urlChannelId);
  const [unreadOnly, setUnreadOnly] = useState(false);

  useEffect(() => {
    if (urlChannelId) {
      setAccountFilter(urlChannelId);
    }
  }, [urlChannelId]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState('');
  const [contextOpen, setContextOpen] = useState(false);
  const [mobileChatOpen, setMobileChatOpen] = useState(false);
  const [waTarget, setWaTarget] = useState<WhatsAppSendTarget | null>(null);

  const [renameOpen, setRenameOpen] = useState(false);
  const [contactForm, setContactForm] = useState({ name: '', phone: '', email: '', notes: '' });

  const [convertOpen, setConvertOpen] = useState(false);
  const [patientForm, setPatientForm] = useState({
    name: '',
    surname: '',
    tc: '',
    phone: '',
    email: '',
    birthDate: '',
    gender: '',
    address: '',
    notes: '',
  });

  const [apptOpen, setApptOpen] = useState(false);
  const [apptForm, setApptForm] = useState({
    type: 'MEETING',
    userId: '',
    dateTime: toLocalInput(),
    notes: '',
  });

  const [planOpen, setPlanOpen] = useState(false);
  const [planForm, setPlanForm] = useState({
    doctorId: '',
    serviceId: '',
    toothNo: '',
    quantity: '1',
    price: '',
    notes: '',
  });

  const [conversionOpen, setConversionOpen] = useState(false);
  const [conversionForm, setConversionForm] = useState({ type: 'LEAD_CONTACTED', value: '', note: '' });
  const [conversionResult, setConversionResult] = useState<
    { integration?: { name: string; type: string } | null; status: string; error?: string | null }[] | null
  >(null);

  const [channelsOpen, setChannelsOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [qrChannelId, setQrChannelId] = useState<string>('');
  const [qrError, setQrError] = useState('');
  const [aiAnalysisResult, setAiAnalysisResult] = useState<any>(null);
  const entitlements = useEntitlements();
  const [channelForm, setChannelForm] = useState({
    type: 'WHATSAPP' as MessagingChannelType,
    provider: 'META_CLOUD' as MessagingProvider,
    name: '',
    externalId: '',
    phoneNumber: '',
    sessionId: '',
    aiAutoReply: false,
    aiPrompt: '',
    integrationId: '',
    defaultCampaignId: '',
    autoCreateLead: true,
    isActive: true,
  });
  const [editingChannelId, setEditingChannelId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 300);
    return () => window.clearTimeout(timer);
  }, [search]);

  const { data: convData, isLoading: conversationsLoading } = useQuery({
    queryKey: ['messaging', 'conversations', debouncedSearch, statusFilter, channelFilter, accountFilter, unreadOnly],
    queryFn: async () =>
      (
        await api.get('/messaging/conversations', {
          params: {
            q: debouncedSearch || undefined,
            status: statusFilter || undefined,
            channelType: channelFilter || undefined,
            channelId: accountFilter || undefined,
            unread: unreadOnly ? '1' : undefined,
          },
        })
      ).data as {
        data: Conversation[];
        meta: { total: number; unread: number; page: number; pageSize: number; totalPages: number };
      },
    refetchInterval: 15000,
  });

  const { data: allChannels = [] } = useQuery({
    queryKey: ['messaging', 'channels-filter'],
    queryFn: async () => (await api.get('/messaging/channels')).data.data as MessagingChannel[],
  });

  const conversations = convData?.data ?? [];
  const selectedConversation = conversations.find((item) => item.id === selectedId) || null;

  useEffect(() => {
    if (conversations.length === 0) {
      if (selectedId) setSelectedId(null);
      return;
    }
    if (!selectedId || !conversations.some((item) => item.id === selectedId)) {
      setSelectedId(conversations[0].id);
    }
  }, [conversations, selectedId]);

  const { data: messages = [] } = useQuery({
    queryKey: ['messaging', 'messages', selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () =>
      (await api.get(`/messaging/conversations/${selectedId}/messages`)).data.data as ChatMessage[],
    refetchInterval: 5000,
  });

  const { data: context } = useQuery({
    queryKey: ['messaging', 'context', selectedId],
    enabled: Boolean(selectedId),
    queryFn: async () =>
      (await api.get(`/messaging/conversations/${selectedId}/context`)).data.data as MessagingContext,
    refetchInterval: 30000,
  });

  const { data: staff = [] } = useQuery({
    queryKey: ['users', 'staff'],
    queryFn: async () => (await api.get('/users/staff')).data.data as { id: string; name: string; role: string }[],
  });

  const { data: doctors = [] } = useQuery({
    queryKey: ['catalog', 'dentists'],
    queryFn: async () => (await api.get('/catalog/dentists')).data.data as { id: string; name: string }[],
  });

  const { data: services = [] } = useQuery({
    queryKey: ['catalog', 'services'],
    queryFn: async () =>
      (await api.get('/catalog/services')).data.data as { id: string; name: string; category: string; price: string }[],
  });

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages.length, selectedId]);

  useEffect(() => {
    if (!selectedId || !selectedConversation || selectedConversation.unreadCount === 0) return;
    void api.post(`/messaging/conversations/${selectedId}/read`).then(() => {
      queryClient.invalidateQueries({ queryKey: ['messaging', 'conversations'] });
    });
  }, [selectedId, selectedConversation, queryClient]);

  const role = user?.role;
  const canManagePlan = ['ADMIN', 'SALES', 'DENTIST', 'BANKO'].includes(role || '');
  const canSendConversion = ['ADMIN', 'CALL_CENTER', 'SALES'].includes(role || '');
  const canSeePayments = ['ADMIN', 'BANKO'].includes(role || '');
  const isAdmin = role === 'ADMIN';

  const invalidateConversation = () => {
    queryClient.invalidateQueries({ queryKey: ['messaging', 'conversations'] });
    queryClient.invalidateQueries({ queryKey: ['messaging', 'messages', selectedId] });
    queryClient.invalidateQueries({ queryKey: ['messaging', 'context', selectedId] });
  };

  const sendMutation = useMutation({
    mutationFn: async (text: string) =>
      api.post(`/messaging/conversations/${selectedId}/messages`, { text }),
    onSuccess: () => {
      setDraft('');
      setSendError('');
      invalidateConversation();
    },
    onError: (error) => setSendError(apiError(error)),
  });

  const handleSend = () => {
    const text = draft.trim();
    if (!text || !selectedId || sendMutation.isPending) return;
    sendMutation.mutate(text);
  };

  const statusMutation = useMutation({
    mutationFn: async (status: ConversationStatus) =>
      api.patch(`/messaging/conversations/${selectedId}`, { status }),
    onSuccess: () => invalidateConversation(),
    onError: (error) => alert(apiError(error)),
  });

  const aiReplyMutation = useMutation({
    mutationFn: async (sendNow: boolean) =>
      (await api.post(`/messaging/conversations/${selectedId}/ai-reply`, { sendNow })).data.data as {
        reply: string;
        sent: boolean;
      },
    onSuccess: (data, sendNow) => {
      if (sendNow) {
        invalidateConversation();
      } else {
        setDraft(data.reply || '');
      }
    },
    onError: (error) => setSendError(apiError(error)),
  });

  const aiAnalyzeMutation = useMutation({
    mutationFn: async () => (await api.post(`/messaging/conversations/${selectedId}/ai-analyze`)).data.data,
    onSuccess: (data) => {
      setAiAnalysisResult(data);
      invalidateConversation();
    },
    onError: (error) => alert(apiError(error)),
  });

  const toggleConvAiMutation = useMutation({
    mutationFn: async (next: boolean) =>
      api.patch(`/messaging/conversations/${selectedId}`, { aiAutoReply: next }),
    onSuccess: () => invalidateConversation(),
    onError: (error) => alert(apiError(error)),
  });

  const resumeAiMutation = useMutation({
    mutationFn: async () =>
      api.patch(`/messaging/conversations/${selectedId}`, { resumeAi: true }),
    onSuccess: () => invalidateConversation(),
    onError: (error) => alert(apiError(error)),
  });

  const qrChannels = useMemo(
    () => allChannels.filter((ch) => ch.type === 'WHATSAPP' && ch.provider === 'WA_QR_BRIDGE'),
    [allChannels]
  );

  const effectiveQrChannelId = qrChannelId || qrChannels[0]?.id || '';

  const qrConnectMutation = useMutation({
    mutationFn: async (forceReset?: boolean) =>
      effectiveQrChannelId
        ? (
            await api.post(`/messaging/channels/${effectiveQrChannelId}/qr/connect`, {
              forceReset: Boolean(forceReset),
            })
          ).data.data
        : (await api.post('/messaging/whatsapp-qr/quick-connect', { forceReset: Boolean(forceReset) })).data.data,
    onMutate: () => setQrError(''),
    onSuccess: () => {
      setQrError('');
      queryClient.invalidateQueries({ queryKey: ['messaging', 'qr-quick-status'] });
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channels'] });
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channels-filter'] });
    },
    onError: (error) => setQrError(apiError(error)),
  });

  const qrStatusQuery = useQuery({
    queryKey: ['messaging', 'qr-quick-status', effectiveQrChannelId],
    enabled: user?.role === 'ADMIN' && qrModalOpen && !qrConnectMutation.isPending,
    queryFn: async () =>
      effectiveQrChannelId
        ? (await api.get(`/messaging/channels/${effectiveQrChannelId}/qr/status`)).data.data
        : (await api.get('/messaging/whatsapp-qr/quick-status')).data.data,
    refetchInterval: 4000,
  });

  const qrSyncMutation = useMutation({
    mutationFn: async () =>
      effectiveQrChannelId
        ? (await api.post(`/messaging/channels/${effectiveQrChannelId}/qr/sync`, { limit: 80 })).data.data
        : (await api.post('/messaging/whatsapp-qr/quick-sync', { limit: 80 })).data.data,
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['messaging'] });
      alert(
        `Eşitleme tamamlandı: ${data.imported} yeni mesaj alındı, ${data.flushed?.sent ?? 0} bekleyen mesaj gönderildi.`
      );
    },
    onError: (error) => alert(apiError(error)),
  });

  const qrDisconnectMutation = useMutation({
    mutationFn: async () =>
      effectiveQrChannelId
        ? api.post(`/messaging/channels/${effectiveQrChannelId}/qr/disconnect`)
        : api.post('/messaging/whatsapp-qr/quick-disconnect'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messaging', 'qr-quick-status'] });
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channels'] });
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channels-filter'] });
    },
    onError: (error) => alert(apiError(error)),
  });

  const openRename = () => {
    if (!context) return;
    setContactForm({
      name: context.contact.name || '',
      phone: context.contact.phone || '',
      email: context.contact.email || '',
      notes: context.contact.notes || '',
    });
    setRenameOpen(true);
  };

  const contactMutation = useMutation({
    mutationFn: async () =>
      api.patch(`/messaging/contacts/${context?.contact.id}`, {
        name: contactForm.name,
        phone: contactForm.phone || null,
        email: contactForm.email || null,
        notes: contactForm.notes || null,
      }),
    onSuccess: () => {
      invalidateConversation();
      setRenameOpen(false);
    },
    onError: (error) => alert(apiError(error)),
  });

  const openConvert = () => {
    if (!context) return;
    const fullName = context.lead?.name || context.contact.name || '';
    const parts = splitFullName(fullName);
    setPatientForm({
      name: parts.name || '',
      surname: parts.surname === '-' ? '' : parts.surname,
      tc: '',
      phone: context.contact.phone || context.lead?.phone || '',
      email: context.contact.email || '',
      birthDate: '',
      gender: '',
      address: '',
      notes: context.contact.notes || '',
    });
    setConvertOpen(true);
  };

  const convertMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post(`/messaging/conversations/${selectedId}/convert-patient`, {
          name: patientForm.name,
          surname: patientForm.surname,
          tc: patientForm.tc,
          phone: patientForm.phone,
          email: patientForm.email || undefined,
          birthDate: patientForm.birthDate || null,
          gender: patientForm.gender || null,
          address: patientForm.address || null,
          notes: patientForm.notes || null,
        })
      ).data.data as { patient: { hastaNo: string }; linkedExisting: boolean },
    onSuccess: (data) => {
      invalidateConversation();
      setConvertOpen(false);
      alert(
        data.linkedExisting
          ? `Telefon numarası mevcut hasta kaydıyla eşleşti: ${data.patient.hastaNo}`
          : `Hasta kaydı oluşturuldu: ${data.patient.hastaNo}`
      );
    },
    onError: (error) => alert(apiError(error)),
  });

  const openAppointment = () => {
    setApptForm({ type: 'MEETING', userId: '', dateTime: toLocalInput(), notes: '' });
    setApptOpen(true);
  };

  const appointmentMutation = useMutation({
    mutationFn: async () => {
      const patientId = context?.patient?.id;
      const leadId = context?.lead?.id;
      if (!patientId && !leadId) throw new Error('Önce hasta veya lead kaydı gerekli');
      await api.post('/appointments', {
        patientId: patientId || undefined,
        leadId: patientId ? undefined : leadId,
        type: apptForm.type,
        userId: apptForm.userId || null,
        appointmentDate: fromLocalInput(apptForm.dateTime),
        notes: apptForm.notes || undefined,
      });
    },
    onSuccess: () => {
      invalidateConversation();
      queryClient.invalidateQueries({ queryKey: ['appointments'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setApptOpen(false);
      alert('Randevu oluşturuldu');
    },
    onError: (error) => alert(apiError(error)),
  });

  const selectedService = services.find((service) => service.id === planForm.serviceId);
  const planTotal = useMemo(
    () => (Number(planForm.price) || 0) * (Number(planForm.quantity) || 0),
    [planForm.price, planForm.quantity]
  );

  const openPlan = () => {
    setPlanForm({ doctorId: '', serviceId: '', toothNo: '', quantity: '1', price: '', notes: '' });
    setPlanOpen(true);
  };

  const planMutation = useMutation({
    mutationFn: async () => {
      if (!context?.patient) throw new Error('Önce hasta kaydına dönüştürün');
      if (!selectedService) throw new Error('Hizmet seçin');
      await api.post('/treatment', {
        patientId: context.patient.id,
        doctorId: planForm.doctorId || undefined,
        totalPrice: String(planTotal),
        discount: '0',
        notes: planForm.notes || undefined,
        paymentPlan: planForm.notes ? { note: planForm.notes } : undefined,
        items: [
          {
            toothNo: planForm.toothNo || undefined,
            serviceId: selectedService.id,
            treatment: selectedService.name,
            price: String(Number(planForm.price) || 0),
            quantity: Number(planForm.quantity) || 1,
            stepOrder: 1,
          },
        ],
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['treatment-plans'] });
      invalidateConversation();
      setPlanOpen(false);
      alert('Tedavi planı oluşturuldu');
    },
    onError: (error) => alert(apiError(error)),
  });

  const conversionMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post(`/messaging/conversations/${selectedId}/conversion`, {
          type: conversionForm.type,
          value: conversionForm.value ? Number(conversionForm.value) : undefined,
          note: conversionForm.note || undefined,
        })
      ).data.data as {
        deliveries: { integration?: { name: string; type: string } | null; status: string; error?: string | null }[];
      },
    onSuccess: (data) => {
      setConversionResult(data.deliveries);
      invalidateConversation();
    },
    onError: (error) => alert(apiError(error)),
  });

  const { data: channels = [] } = useQuery({
    queryKey: ['messaging', 'channels'],
    enabled: channelsOpen && isAdmin,
    queryFn: async () => (await api.get('/messaging/channels')).data.data as MessagingChannel[],
  });

  const { data: integrations = [] } = useQuery({
    queryKey: ['integrations'],
    enabled: channelsOpen && isAdmin,
    queryFn: async () =>
      (await api.get('/integrations')).data.data as { id: string; name: string; type: string; isActive: boolean }[],
  });

  const { data: campaigns = [] } = useQuery({
    queryKey: ['campaigns'],
    enabled: channelsOpen && isAdmin,
    queryFn: async () => (await api.get('/campaigns')).data.data as { id: string; name: string }[],
  });

  const resetChannelForm = () => {
    setEditingChannelId(null);
    setChannelForm({
      type: 'WHATSAPP',
      provider: 'META_CLOUD',
      name: '',
      externalId: '',
      phoneNumber: '',
      sessionId: '',
      aiAutoReply: false,
      aiPrompt: '',
      integrationId: '',
      defaultCampaignId: '',
      autoCreateLead: true,
      isActive: true,
    });
  };

  const saveChannelMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        type: channelForm.type,
        provider: channelForm.provider,
        name: channelForm.name,
        externalId: channelForm.externalId,
        phoneNumber: channelForm.phoneNumber || null,
        sessionId: channelForm.sessionId || null,
        aiAutoReply: channelForm.aiAutoReply,
        aiPrompt: channelForm.aiPrompt || null,
        integrationId: channelForm.integrationId || null,
        defaultCampaignId: channelForm.defaultCampaignId || null,
        autoCreateLead: channelForm.autoCreateLead,
        isActive: channelForm.isActive,
      };
      if (editingChannelId) {
        await api.patch(`/messaging/channels/${editingChannelId}`, payload);
      } else {
        await api.post('/messaging/channels', payload);
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channels'] });
      queryClient.invalidateQueries({ queryKey: ['messaging', 'status'] });
      resetChannelForm();
    },
    onError: (error) => alert(apiError(error)),
  });

  const toggleChannelMutation = useMutation({
    mutationFn: async (channel: MessagingChannel) =>
      api.patch(`/messaging/channels/${channel.id}`, { isActive: !channel.isActive }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['messaging', 'channels'] }),
    onError: (error) => alert(apiError(error)),
  });

  const deleteChannelMutation = useMutation({
    mutationFn: async (id: string) => api.delete(`/messaging/channels/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['messaging', 'channels'] }),
    onError: (error) => alert(apiError(error)),
  });

  const syncChannelsMutation = useMutation({
    mutationFn: async () => api.post('/messaging/channels/sync'),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channels'] });
      alert('Kanallar entegrasyonlardan senkronize edildi');
    },
    onError: (error) => alert(apiError(error)),
  });

  const {
    data: diagnostics,
    isFetching: diagnosticsLoading,
    refetch: refetchDiagnostics,
  } = useQuery({
    queryKey: ['messaging', 'diagnostics'],
    enabled: channelsOpen && diagnosticsOpen && isAdmin,
    queryFn: async () => (await api.get('/messaging/diagnostics')).data.data as MessagingDiagnostics,
  });

  const subscribeMutation = useMutation({
    mutationFn: async () =>
      (await api.post('/messaging/actions/subscribe')).data.data as MessagingSubscriptionRefresh,
    onSuccess: (data) => {
      alert(
        data.ok
          ? 'Webhook abonelikleri yenilendi.'
          : `Abonelikler kısmen kuruldu:\n${data.warnings.join('\n')}`
      );
      queryClient.invalidateQueries({ queryKey: ['messaging', 'diagnostics'] });
      queryClient.invalidateQueries({ queryKey: ['messaging', 'channels'] });
    },
    onError: (error) => alert(apiError(error)),
  });

  const openChannelEdit = (channel: MessagingChannel) => {
    setEditingChannelId(channel.id);
    setChannelForm({
      type: channel.type,
      provider: channel.provider || 'META_CLOUD',
      name: channel.name,
      externalId: channel.externalId,
      phoneNumber: channel.phoneNumber || '',
      sessionId: channel.sessionId || '',
      aiAutoReply: Boolean(channel.aiAutoReply),
      aiPrompt: channel.aiPrompt || '',
      integrationId: channel.integrationId || '',
      defaultCampaignId: channel.defaultCampaignId || '',
      autoCreateLead: channel.autoCreateLead,
      isActive: channel.isActive,
    });
  };

  const filteredIntegrations = integrations.filter((integration) =>
    (CHANNEL_INTEGRATION_TYPE[channelForm.type] || []).includes(integration.type)
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="Mesajlar"
        subtitle="WhatsApp, Messenger ve Instagram konuşmalarını tek gelen kutusundan yönetin."
        action={
          <div className="flex flex-wrap gap-2">
            {entitlements.whatsappQr && isAdmin && (
              <Button
                variant="success"
                onClick={() => {
                  setQrChannelId(
                    accountFilter && qrChannels.some((c) => c.id === accountFilter)
                      ? accountFilter
                      : qrChannels[0]?.id || ''
                  );
                  setQrModalOpen(true);
                  qrConnectMutation.mutate(false);
                }}
              >
                📱 WhatsApp Bağla (QR)
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate(ROUTES.CHANNELS)}>
              {isAdmin ? '📡 Kanallar & Atamalar' : '📡 Kanallarım'}
            </Button>
            <Button variant="secondary" onClick={() => queryClient.invalidateQueries({ queryKey: ['messaging'] })}>
              Yenile
            </Button>
            {isAdmin && (
              <Button
                onClick={() => {
                  setChannelsOpen(true);
                  resetChannelForm();
                }}
              >
                Hızlı Kanal Ayarı
              </Button>
            )}
          </div>
        }
      />

      <Card className="overflow-hidden">
        <div className="grid h-[calc(100vh-150px)] lg:h-[calc(100vh-175px)] min-h-[520px] grid-cols-1 lg:grid-cols-[320px_1fr] xl:grid-cols-[340px_1fr_350px] overflow-hidden">
          <div className={`${mobileChatOpen ? 'hidden lg:flex' : 'flex'} min-h-0 flex-col overflow-hidden border-b border-slate-200 lg:border-b-0 lg:border-r`}>
            <div className="space-y-2 border-b border-slate-200 p-3">
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Kişi, telefon veya hasta no ara..."
              />
              <div className="grid grid-cols-2 gap-2">
                <Select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                  <option value="">Tüm durumlar</option>
                  <option value="OPEN">Açık</option>
                  <option value="PENDING">Beklemede</option>
                  <option value="CLOSED">Kapalı</option>
                </Select>
                <Select
                  value={channelFilter}
                  onChange={(event) => {
                    setChannelFilter(event.target.value);
                    setAccountFilter('');
                  }}
                >
                  <option value="">Tüm kanallar</option>
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="MESSENGER">Messenger</option>
                  <option value="INSTAGRAM">Instagram</option>
                </Select>
              </div>
              {allChannels.length > 0 && (
                <Select
                  value={accountFilter}
                  onChange={(event) => {
                    const nextVal = event.target.value;
                    setAccountFilter(nextVal);
                    const nextParams = new URLSearchParams(searchParams);
                    if (nextVal) nextParams.set('channelId', nextVal);
                    else nextParams.delete('channelId');
                    setSearchParams(nextParams, { replace: true });
                  }}
                >
                  <option value="">Tüm hesaplar ({allChannels.length})</option>
                  {allChannels
                    .filter((ch) => !channelFilter || ch.type === channelFilter)
                    .map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {CHANNEL_ICON[ch.type]} {ch.name}
                      </option>
                    ))}
                </Select>
              )}
              <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(event) => setUnreadOnly(event.target.checked)}
                />
                Sadece okunmamış ({convData?.meta.unread ?? 0})
              </label>
            </div>

            <div className="flex-1 overflow-y-auto">
              {conversationsLoading ? (
                <LoadingText />
              ) : conversations.length === 0 ? (
                <Empty title="Konuşma bulunamadı" hint="Yeni mesajlar webhook üzerinden otomatik düşer." />
              ) : (
                conversations.map((conversation) => {
                  const active = conversation.id === selectedId;
                  return (
                    <button
                      key={conversation.id}
                      type="button"
                      onClick={() => {
                        setSelectedId(conversation.id);
                        setSendError('');
                        setMobileChatOpen(true);
                      }}
                      className={`flex w-full items-start gap-3 border-b border-slate-100 px-3 py-3 text-left transition ${
                        active ? 'bg-blue-50' : 'hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-600">
                        {initialsOf(displayName(conversation))}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center justify-between gap-2">
                          <span className="truncate text-sm font-semibold text-slate-800">
                            {displayName(conversation)}
                          </span>
                          <span className="shrink-0 text-[11px] text-slate-400">
                            {listTime(conversation.lastMessageAt)}
                          </span>
                        </span>
                        <span className="mt-1 flex items-center gap-1">
                          <span className="text-xs">{CHANNEL_ICON[conversation.channel.type]}</span>
                          <span className="truncate text-xs text-slate-500">
                            {conversation.lastMessagePreview || 'Mesaj yok'}
                          </span>
                        </span>
                        <span className="mt-1 flex flex-wrap items-center gap-1">
                          <Badge tone={CONVERSATION_STATUS_LABEL[conversation.status] ? conversationTone(conversation.status) : 'slate'}>
                            {CONVERSATION_STATUS_LABEL[conversation.status]}
                          </Badge>
                          <Badge tone={(CHANNEL_TONE[conversation.channel.type] || 'slate') as any}>
                            {CHANNEL_ICON[conversation.channel.type]} {conversation.channel.name}
                          </Badge>
                          {conversation.patient && <Badge tone="green">Hasta</Badge>}
                          {conversation.unreadCount > 0 && (
                            <span className="ml-auto inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-blue-600 px-1.5 text-[11px] font-bold text-white">
                              {conversation.unreadCount}
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div className={`${mobileChatOpen ? 'flex' : 'hidden lg:flex'} min-h-0 flex-col overflow-hidden bg-slate-50`}>
            {!selectedConversation ? (
              <div className="flex flex-1 items-center justify-center p-6">
                <Empty title="Bir konuşma seçin" hint="Soldaki listeden konuşma seçerek mesajlaşmaya başlayın." />
              </div>
            ) : (
              <>
                <div className="shrink-0 border-b border-slate-200 bg-white p-3">
                  <div className="flex items-center justify-between gap-2 sm:gap-3">
                    <div className="min-w-0 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setMobileChatOpen(false)}
                        className="lg:hidden shrink-0 rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        ←
                      </button>
                      <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-bold text-slate-900">
                          {displayName(selectedConversation)}
                        </p>
                        <Badge tone={(CHANNEL_TONE[selectedConversation.channel.type] || 'slate') as any}>
                          {CHANNEL_ICON[selectedConversation.channel.type]} {selectedConversation.channel.name}
                        </Badge>
                      </div>
                      <p className="mt-0.5 truncate text-xs text-slate-500">
                        {selectedConversation.contact.phone || selectedConversation.externalThreadId}
                        {selectedConversation.patient ? ` · Hasta No: ${selectedConversation.patient.hastaNo}` : ''}
                      </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Select
                        value={selectedConversation.status}
                        onChange={(event) => statusMutation.mutate(event.target.value as ConversationStatus)}
                        className="!w-auto !py-1.5 text-xs"
                      >
                        <option value="OPEN">Açık</option>
                        <option value="PENDING">Beklemede</option>
                        <option value="CLOSED">Kapalı</option>
                      </Select>
                      <Button size="sm" variant="secondary" onClick={() => setContextOpen(true)}>
                        Bilgiler
                      </Button>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2">
                    {!selectedConversation.patient && (
                      <Button size="sm" variant="success" onClick={openConvert}>
                        Hasta Yap
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={openAppointment}>
                      Randevu
                    </Button>
                    {canManagePlan && selectedConversation.patient && (
                      <Button size="sm" variant="secondary" onClick={openPlan}>
                        Teklif / Tedavi Planı
                      </Button>
                    )}
                    {canSendConversion && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setConversionResult(null);
                          setConversionForm({ type: 'LEAD_CONTACTED', value: '', note: '' });
                          setConversionOpen(true);
                        }}
                      >
                        Dönüşüm Gönder
                      </Button>
                    )}
                    {canSendConversion && (entitlements.aiAnalysis || entitlements.aiAutoReply) && (
                      <>
                        {entitlements.aiAnalysis && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={aiAnalyzeMutation.isPending}
                            onClick={() => aiAnalyzeMutation.mutate()}
                          >
                            {aiAnalyzeMutation.isPending ? 'Analiz ediliyor...' : '✨ AI Yorumla'}
                          </Button>
                        )}
                        {entitlements.aiAutoReply && (
                          <Button
                            size="sm"
                            variant={
                              (selectedConversation.aiAutoReply ?? selectedConversation.channel.aiAutoReply)
                                ? 'success'
                                : 'secondary'
                            }
                            onClick={() =>
                              toggleConvAiMutation.mutate(
                                !(selectedConversation.aiAutoReply ?? selectedConversation.channel.aiAutoReply)
                              )
                            }
                          >
                            🤖 AI Oto-Yanıt:{' '}
                            {(selectedConversation.aiAutoReply ?? selectedConversation.channel.aiAutoReply)
                              ? 'Açık'
                              : 'Kapalı'}
                          </Button>
                        )}
                      </>
                    )}
                  </div>
                  {(selectedConversation.needsHumanAttention ||
                    (selectedConversation.aiPausedUntil &&
                      new Date(selectedConversation.aiPausedUntil).getTime() > Date.now())) && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      <div>
                        {selectedConversation.needsHumanAttention ? (
                          <span>
                            <strong>İnsan İlgisi Bekleniyor:</strong>{' '}
                            {selectedConversation.aiHandoffReason || 'AI asistan bu görüşmeyi ekibe devretti.'}
                          </span>
                        ) : (
                          <span>
                            <strong>AI Geçici Olarak Duraklatıldı</strong> (personel devraldı —{' '}
                            {new Date(selectedConversation.aiPausedUntil!).toLocaleTimeString('tr-TR', {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}{' '}
                            itibarıyla devam edecek)
                          </span>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => resumeAiMutation.mutate()}
                        disabled={resumeAiMutation.isPending}
                      >
                        {resumeAiMutation.isPending ? 'Açılıyor...' : "AI'ı Tekrar Aç"}
                      </Button>
                    </div>
                  )}
                  {(selectedConversation.aiSummary || aiAnalysisResult?.summary) && (
                    <div className="mt-2 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-slate-700">
                      <div className="flex flex-wrap items-center gap-1.5 font-semibold text-blue-800">
                        <span>✨ AI Özeti</span>
                        {(selectedConversation.aiSentiment || aiAnalysisResult?.sentiment) && (
                          <Badge tone="blue">{selectedConversation.aiSentiment || aiAnalysisResult?.sentiment}</Badge>
                        )}
                        {(selectedConversation.aiScore ?? aiAnalysisResult?.score) != null && (
                          <Badge tone="green">
                            Skor: {selectedConversation.aiScore ?? aiAnalysisResult?.score}/100
                          </Badge>
                        )}
                      </div>
                      <p className="mt-1">{selectedConversation.aiSummary || aiAnalysisResult?.summary}</p>
                      {aiAnalysisResult?.suggestedAction && (
                        <p className="mt-1 text-slate-600">
                          <strong>Önerilen Aksiyon:</strong> {aiAnalysisResult.suggestedAction}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <div ref={scrollRef} className="flex-1 min-h-0 space-y-3 overflow-y-auto bg-slate-50 p-4">
                  {messages.length === 0 ? (
                    <Empty title="Henüz mesaj yok" hint="İlk mesajı aşağıdan gönderin." />
                  ) : (
                    messages.map((message, index) => {
                      const previous = index > 0 ? messages[index - 1] : null;
                      const showDay =
                        !previous ||
                        new Date(previous.sentAt).toDateString() !== new Date(message.sentAt).toDateString();
                      const outbound = message.direction === 'OUTBOUND';
                      return (
                        <React.Fragment key={message.id}>
                          {showDay && (
                            <div className="text-center text-[11px] font-medium uppercase tracking-wide text-slate-400">
                              {dateOnly(message.sentAt)}
                            </div>
                          )}
                          <div className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}>
                            <div
                              className={`max-w-[85%] rounded-2xl px-3 py-2 text-sm shadow-sm ${
                                outbound
                                  ? 'rounded-br-sm bg-blue-600 text-white'
                                  : 'rounded-bl-sm border border-slate-200 bg-white text-slate-800'
                              }`}
                            >
                              <p className="whitespace-pre-wrap break-words">
                                {message.body || (message.mediaUrl ? '[Medya]' : '[Desteklenmeyen mesaj]')}
                              </p>
                                <div
                                  className={`mt-1 flex items-center justify-end gap-1 text-[10px] ${
                                    outbound ? 'text-blue-100' : 'text-slate-400'
                                  }`}
                                >
                                  {message.sentByAi && <span className="rounded bg-white/20 px-1">AI</span>}
                                  <span>{timeShort(message.sentAt)}</span>
                                  {outbound && <span>{MESSAGE_STATUS_LABEL[message.status]}</span>}
                                </div>
                              {message.error && (
                                <p className="mt-1 rounded bg-red-50 px-2 py-1 text-[11px] text-red-700">
                                  {message.error}
                                </p>
                              )}
                            </div>
                          </div>
                        </React.Fragment>
                      );
                    })
                  )}
                </div>

                <div className="shrink-0 border-t-2 border-slate-200 bg-white p-3.5">
                  {sendError && <p className="mb-2 text-xs text-red-600">{sendError}</p>}
                  <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                    <Textarea
                      rows={3}
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.shiftKey) {
                          event.preventDefault();
                          handleSend();
                        }
                      }}
                      placeholder="Mesajınızı yazın... (Enter gönder, Shift+Enter alt satır)"
                      className="min-h-[82px] max-h-[180px] flex-1 resize-y text-sm leading-relaxed"
                    />
                    <div className="flex shrink-0 items-center justify-end gap-2">
                      {entitlements.aiAutoReply && (
                        <Button
                          variant="secondary"
                          onClick={() => aiReplyMutation.mutate(false)}
                          disabled={!selectedId || aiReplyMutation.isPending}
                          title="AI ile yanıt taslağı oluştur"
                        >
                          {aiReplyMutation.isPending ? 'AI...' : '✨ AI Taslak'}
                        </Button>
                      )}
                      <Button onClick={handleSend} disabled={!draft.trim() || sendMutation.isPending}>
                        {sendMutation.isPending ? 'Gönderiliyor...' : 'Gönder'}
                      </Button>
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">
                    WhatsApp QR oturumu kopsa bile mesajlar kuyruğa alınır ve bağlantı kurulduğunda otomatik iletilir. Meta Cloud kanallarında 24 saat penceresi geçerlidir.
                  </p>
                </div>
              </>
            )}
          </div>

          <div className="hidden min-h-0 overflow-hidden border-l border-slate-200 xl:block">
            <ContextPanel
              context={context}
              canManagePlan={canManagePlan}
              canSeePayments={canSeePayments}
              onEditContact={openRename}
              onConvert={openConvert}
              onAppointment={openAppointment}
              onPlan={openPlan}
              onSendWhatsApp={(target) => setWaTarget(target)}
            />
          </div>
        </div>
      </Card>

      <Modal
        open={contextOpen}
        onClose={() => setContextOpen(false)}
        title="Kişi ve Hasta Bilgileri"
        wide
      >
        <ContextPanel
          context={context}
          canManagePlan={canManagePlan}
          canSeePayments={canSeePayments}
          onEditContact={() => {
            setContextOpen(false);
            openRename();
          }}
          onConvert={() => {
            setContextOpen(false);
            openConvert();
          }}
          onAppointment={() => {
            setContextOpen(false);
            openAppointment();
          }}
          onPlan={() => {
            setContextOpen(false);
            openPlan();
          }}
          onSendWhatsApp={(target) => {
            setContextOpen(false);
            setWaTarget(target);
          }}
        />
      </Modal>
      <WhatsAppSendModal
        target={waTarget}
        onClose={() => setWaTarget(null)}
        onSent={() => invalidateConversation()}
      />

      <Modal
        open={renameOpen}
        onClose={() => setRenameOpen(false)}
        title="Kişi Bilgilerini Düzenle"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenameOpen(false)}>
              Vazgeç
            </Button>
            <Button onClick={() => contactMutation.mutate()} disabled={contactMutation.isPending}>
              {contactMutation.isPending ? 'Kaydediliyor...' : 'Kaydet'}
            </Button>
          </>
        }
      >
        <Field label="Ad Soyad">
          <Input
            value={contactForm.name}
            onChange={(event) => setContactForm({ ...contactForm, name: event.target.value })}
          />
        </Field>
        <Field label="Telefon">
          <Input
            value={contactForm.phone}
            onChange={(event) => setContactForm({ ...contactForm, phone: event.target.value })}
          />
        </Field>
        <Field label="E-posta">
          <Input
            type="email"
            value={contactForm.email}
            onChange={(event) => setContactForm({ ...contactForm, email: event.target.value })}
          />
        </Field>
        <Field label="Not">
          <Textarea
            rows={3}
            value={contactForm.notes}
            onChange={(event) => setContactForm({ ...contactForm, notes: event.target.value })}
          />
        </Field>
      </Modal>

      <Modal
        open={convertOpen}
        onClose={() => setConvertOpen(false)}
        title="Hasta Kaydına Dönüştür"
        wide
        footer={
          <>
            <Button variant="secondary" onClick={() => setConvertOpen(false)}>
              Vazgeç
            </Button>
            <Button onClick={() => convertMutation.mutate()} disabled={convertMutation.isPending}>
              {convertMutation.isPending ? 'Oluşturuluyor...' : 'Hasta Oluştur'}
            </Button>
          </>
        }
      >
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Ad">
            <Input
              value={patientForm.name}
              onChange={(event) => setPatientForm({ ...patientForm, name: event.target.value })}
            />
          </Field>
          <Field label="Soyad">
            <Input
              value={patientForm.surname}
              onChange={(event) => setPatientForm({ ...patientForm, surname: event.target.value })}
            />
          </Field>
          <Field label="TC Kimlik No">
            <Input
              value={patientForm.tc}
              onChange={(event) => setPatientForm({ ...patientForm, tc: event.target.value })}
            />
          </Field>
          <Field label="Telefon">
            <Input
              value={patientForm.phone}
              onChange={(event) => setPatientForm({ ...patientForm, phone: event.target.value })}
            />
          </Field>
          <Field label="E-posta">
            <Input
              type="email"
              value={patientForm.email}
              onChange={(event) => setPatientForm({ ...patientForm, email: event.target.value })}
            />
          </Field>
          <Field label="Doğum Tarihi">
            <Input
              type="date"
              value={patientForm.birthDate}
              onChange={(event) => setPatientForm({ ...patientForm, birthDate: event.target.value })}
            />
          </Field>
          <Field label="Cinsiyet">
            <Select
              value={patientForm.gender}
              onChange={(event) => setPatientForm({ ...patientForm, gender: event.target.value })}
            >
              <option value="">Seçilmedi</option>
              <option value="Kadın">Kadın</option>
              <option value="Erkek">Erkek</option>
              <option value="Diğer">Diğer</option>
            </Select>
          </Field>
          <Field label="Adres">
            <Input
              value={patientForm.address}
              onChange={(event) => setPatientForm({ ...patientForm, address: event.target.value })}
            />
          </Field>
          <Field label="Not" className="md:col-span-2">
            <Textarea
              rows={2}
              value={patientForm.notes}
              onChange={(event) => setPatientForm({ ...patientForm, notes: event.target.value })}
            />
          </Field>
        </div>
        <p className="text-xs text-slate-500">
          Aynı telefonla kayıtlı bir hasta varsa yeni kayıt açılmaz; mevcut hasta bu görüşmeye bağlanır.
        </p>
      </Modal>

      <Modal
        open={apptOpen}
        onClose={() => setApptOpen(false)}
        title="Randevu Oluştur"
        footer={
          <>
            <Button variant="secondary" onClick={() => setApptOpen(false)}>
              Vazgeç
            </Button>
            <Button onClick={() => appointmentMutation.mutate()} disabled={appointmentMutation.isPending}>
              {appointmentMutation.isPending ? 'Kaydediliyor...' : 'Randevu Ver'}
            </Button>
          </>
        }
      >
        <Field label="Randevu Türü">
          <Select
            value={apptForm.type}
            onChange={(event) => setApptForm({ ...apptForm, type: event.target.value })}
          >
            <option value="MEETING">Görüşme</option>
            <option value="EXAMINATION">Muayene</option>
            <option value="TREATMENT">Tedavi</option>
          </Select>
        </Field>
        <Field label="Personel">
          <Select
            value={apptForm.userId}
            onChange={(event) => setApptForm({ ...apptForm, userId: event.target.value })}
          >
            <option value="">Atanmadı</option>
            {staff.map((person) => (
              <option key={person.id} value={person.id}>
                {person.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Tarih / Saat">
          <Input
            type="datetime-local"
            value={apptForm.dateTime}
            onChange={(event) => setApptForm({ ...apptForm, dateTime: event.target.value })}
          />
        </Field>
        <Field label="Not">
          <Textarea
            rows={2}
            value={apptForm.notes}
            onChange={(event) => setApptForm({ ...apptForm, notes: event.target.value })}
          />
        </Field>
      </Modal>

      <Modal
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        title="Hızlı Teklif / Tedavi Planı"
        footer={
          <>
            <Button variant="secondary" onClick={() => setPlanOpen(false)}>
              Vazgeç
            </Button>
            <Button
              onClick={() => planMutation.mutate()}
              disabled={planMutation.isPending || !planForm.serviceId}
            >
              {planMutation.isPending ? 'Oluşturuluyor...' : `Plan Oluştur (${money(planTotal)})`}
            </Button>
          </>
        }
      >
        <Field label="Hizmet">
          <Select
            value={planForm.serviceId}
            onChange={(event) => {
              const service = services.find((item) => item.id === event.target.value);
              setPlanForm({
                ...planForm,
                serviceId: event.target.value,
                price: service ? String(Number(service.price)) : '',
              });
            }}
          >
            <option value="">Hizmet seçin</option>
            {services.map((service) => (
              <option key={service.id} value={service.id}>
                {service.category} - {service.name} ({money(service.price)})
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Diş No">
            <Input
              value={planForm.toothNo}
              onChange={(event) => setPlanForm({ ...planForm, toothNo: event.target.value })}
              placeholder="Örn. 26"
            />
          </Field>
          <Field label="Adet">
            <Input
              type="number"
              min={1}
              value={planForm.quantity}
              onChange={(event) => setPlanForm({ ...planForm, quantity: event.target.value })}
            />
          </Field>
          <Field label="Birim Fiyat">
            <Input
              type="number"
              value={planForm.price}
              onChange={(event) => setPlanForm({ ...planForm, price: event.target.value })}
            />
          </Field>
          <Field label="Doktor">
            <Select
              value={planForm.doctorId}
              onChange={(event) => setPlanForm({ ...planForm, doctorId: event.target.value })}
            >
              <option value="">Atanmadı</option>
              {doctors.map((doctor) => (
                <option key={doctor.id} value={doctor.id}>
                  {doctor.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Not / Ödeme Planı">
          <Textarea
            rows={2}
            value={planForm.notes}
            onChange={(event) => setPlanForm({ ...planForm, notes: event.target.value })}
          />
        </Field>
        <p className="text-xs text-slate-500">
          Toplam: <strong>{money(planTotal)}</strong>. Detaylı düzenleme için Tedavi Planları sayfasını kullanın.
        </p>
      </Modal>

      <Modal
        open={conversionOpen}
        onClose={() => {
          setConversionOpen(false);
          setConversionResult(null);
        }}
        title="Dönüşüm Gönder (Meta / Google)"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setConversionOpen(false);
                setConversionResult(null);
              }}
            >
              Kapat
            </Button>
            <Button onClick={() => conversionMutation.mutate()} disabled={conversionMutation.isPending}>
              {conversionMutation.isPending ? 'Gönderiliyor...' : 'Dönüşümü Gönder'}
            </Button>
          </>
        }
      >
        <Field label="Dönüşüm Türü">
          <Select
            value={conversionForm.type}
            onChange={(event) => setConversionForm({ ...conversionForm, type: event.target.value })}
          >
            {Object.entries(CONVERSION_LABEL).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Değer (opsiyonel)">
          <Input
            type="number"
            value={conversionForm.value}
            onChange={(event) => setConversionForm({ ...conversionForm, value: event.target.value })}
            placeholder="Örn. 15000"
          />
        </Field>
        <Field label="Not">
          <Textarea
            rows={2}
            value={conversionForm.note}
            onChange={(event) => setConversionForm({ ...conversionForm, note: event.target.value })}
          />
        </Field>
        <p className="text-xs text-slate-500">
          Dönüşüm, aktif Meta Conversions API / Google Ads entegrasyonlarına ve diğer aktif entegrasyonlara
          gönderilir.
        </p>
        {conversionResult && (
          <div className="rounded-lg border border-slate-200 p-3">
            <p className="text-sm font-semibold text-slate-700">Gönderim Sonuçları</p>
            {conversionResult.length === 0 ? (
              <p className="mt-1 text-xs text-slate-500">Aktif entegrasyon bulunamadı.</p>
            ) : (
              <div className="mt-2 space-y-1">
                {conversionResult.map((delivery, index) => (
                  <div key={index} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600">
                      {delivery.integration?.name || delivery.integration?.type || 'Entegrasyon'}
                    </span>
                    <Badge tone={delivery.status === 'FAILED' ? 'red' : delivery.status === 'SENT' ? 'green' : 'amber'}>
                      {delivery.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {isAdmin && (
        <Modal
          open={channelsOpen}
          onClose={() => setChannelsOpen(false)}
          title="Mesajlaşma Kanalları"
          wide
          footer={
            <>
              <Button variant="secondary" onClick={() => setChannelsOpen(false)}>
                Kapat
              </Button>
              <Button variant="secondary" onClick={() => setDiagnosticsOpen((value) => !value)}>
                {diagnosticsOpen ? 'Tanılamayı Gizle' : 'Tanılama'}
              </Button>
              <Button
                variant="secondary"
                onClick={() => subscribeMutation.mutate()}
                disabled={subscribeMutation.isPending}
              >
                {subscribeMutation.isPending ? 'Abone ediliyor...' : 'Webhook Aboneliklerini Yenile'}
              </Button>
              <Button
                variant="secondary"
                onClick={() => syncChannelsMutation.mutate()}
                disabled={syncChannelsMutation.isPending}
              >
                {syncChannelsMutation.isPending ? 'Senkronize ediliyor...' : 'Entegrasyonlardan Senkronize Et'}
              </Button>
            </>
          }
        >
          <div className="space-y-2">
            {channels.length === 0 ? (
              <Empty title="Kanal yok" hint="Entegrasyonlardan senkronize edin veya yeni kanal ekleyin." />
            ) : (
              channels.map((channel) => (
                <div
                  key={channel.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={channel.isActive ? 'green' : 'slate'}>
                        {channel.isActive ? 'Aktif' : 'Pasif'}
                      </Badge>
                      {channelBadge(channel.type)}
                      {channel.provider === 'WA_QR_BRIDGE' && (
                        <Badge tone={QR_SESSION_LABEL[channel.sessionStatus || 'IDLE']?.tone || 'slate'}>
                          {QR_SESSION_LABEL[channel.sessionStatus || 'IDLE']?.label || channel.sessionStatus}
                        </Badge>
                      )}
                      {channel.aiAutoReply && <Badge tone="blue">AI Oto-Yanıt</Badge>}
                      <span className="text-sm font-semibold text-slate-800">{channel.name}</span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {EXTERNAL_ID_LABEL[channel.type]}: {channel.externalId}
                      {channel.phoneNumber ? ` · ${channel.phoneNumber}` : ''}
                      {channel.provider ? ` · ${channel.provider}` : ''}
                    </p>
                    <p className="text-xs text-slate-400">
                      Entegrasyon: {channel.integration?.name || 'Bağlı değil'} · Konuşma:{' '}
                      {channel._count?.conversations ?? 0}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {channel.provider === 'WA_QR_BRIDGE' && isAdmin && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setQrChannelId(channel.id);
                          setQrModalOpen(true);
                        }}
                      >
                        📱 QR Oturumu
                      </Button>
                    )}
                    <Button size="sm" variant="secondary" onClick={() => openChannelEdit(channel)}>
                      Düzenle
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => toggleChannelMutation.mutate(channel)}
                    >
                      {channel.isActive ? 'Pasif Yap' : 'Aktif Yap'}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        if (window.confirm(`${channel.name} kanalı silinsin mi?`)) {
                          deleteChannelMutation.mutate(channel.id);
                        }
                      }}
                    >
                      Sil
                    </Button>
                  </div>
                </div>
              ))
            )}
          </div>

          {diagnosticsOpen && (
            <div className="mt-4 rounded-lg border border-slate-200 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-700">Tanılama</p>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => refetchDiagnostics()}
                  disabled={diagnosticsLoading}
                >
                  {diagnosticsLoading ? 'Yükleniyor...' : 'Yenile'}
                </Button>
              </div>
              {diagnosticsLoading && !diagnostics ? (
                <LoadingText />
              ) : diagnostics ? (
                <div className="mt-3 space-y-3">
                  <div className="grid gap-2 md:grid-cols-2">
                    {diagnostics.checks.map((check) => (
                      <div key={check.key} className="rounded-lg border border-slate-200 p-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={check.ok ? 'green' : check.level === 'error' ? 'red' : 'amber'}>
                            {check.ok ? 'OK' : check.level === 'error' ? 'Hata' : 'Uyarı'}
                          </Badge>
                          <span className="text-xs font-semibold text-slate-700">{check.label}</span>
                        </div>
                        {check.detail && (
                          <p className="mt-1 break-words text-xs text-slate-500">{check.detail}</p>
                        )}
                      </div>
                    ))}
                  </div>
                  {diagnostics.inboundEvents.length > 0 && (
                    <div>
                      <p className="text-xs font-semibold text-slate-700">Son mesaj olayları</p>
                      <div className="mt-1 space-y-1">
                        {diagnostics.inboundEvents.map((event) => (
                          <div
                            key={event.id}
                            className="flex flex-wrap items-center gap-2 text-xs text-slate-500"
                          >
                            <Badge
                              tone={
                                event.status === 'PROCESSED'
                                  ? 'green'
                                  : event.status === 'IGNORED'
                                    ? 'amber'
                                    : 'red'
                              }
                            >
                              {event.status}
                            </Badge>
                            <span>{event.type}</span>
                            <span>{dateTime(event.createdAt)}</span>
                            {event.error && <span className="text-red-600">{event.error}</span>}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="break-all text-[11px] text-slate-400">
                    Callback: {diagnostics.app.callbackUrl}
                  </p>
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-500">Tanılama verisi yüklenemedi.</p>
              )}
            </div>
          )}

          <div className="mt-4 rounded-lg border border-slate-200 p-3">
            <p className="text-sm font-semibold text-slate-700">
              {editingChannelId ? 'Kanalı Düzenle' : 'Yeni Kanal Ekle'}
            </p>
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <Field label="Kanal Türü">
                <Select
                  value={channelForm.type}
                  onChange={(event) =>
                    setChannelForm({
                      ...channelForm,
                      type: event.target.value as MessagingChannelType,
                      integrationId: '',
                    })
                  }
                >
                  <option value="WHATSAPP">WhatsApp</option>
                  <option value="MESSENGER">Messenger</option>
                  <option value="INSTAGRAM">Instagram</option>
                  <option value="SMS">SMS (Twilio)</option>
                  <option value="EMAIL">E-posta</option>
                  <option value="WEBCHAT">Web Sohbet</option>
                </Select>
              </Field>
              <Field label="Bağlantı Sağlayıcı">
                <Select
                  value={channelForm.provider}
                  onChange={(event) =>
                    setChannelForm({
                      ...channelForm,
                      provider: event.target.value as MessagingProvider,
                    })
                  }
                >
                  <option value="META_CLOUD">Meta Cloud API (Resmî)</option>
                  <option value="WA_QR_BRIDGE">WhatsApp QR Köprüsü (Evolution API — Session Korumalı)</option>
                  <option value="TWILIO_SMS">Twilio SMS</option>
                  <option value="SMTP_EMAIL">SMTP E-posta</option>
                  <option value="CUSTOM_WEBHOOK">Özel Webhook</option>
                </Select>
              </Field>
              <Field label="Kanal Adı">
                <Input
                  value={channelForm.name}
                  onChange={(event) => setChannelForm({ ...channelForm, name: event.target.value })}
                  placeholder="Örn. Okliva WhatsApp"
                />
              </Field>
              <Field label={EXTERNAL_ID_LABEL[channelForm.type]}>
                <Input
                  value={channelForm.externalId}
                  onChange={(event) => setChannelForm({ ...channelForm, externalId: event.target.value })}
                />
              </Field>
              <Field label="Telefon / Görünen Numara">
                <Input
                  value={channelForm.phoneNumber}
                  onChange={(event) => setChannelForm({ ...channelForm, phoneNumber: event.target.value })}
                  placeholder="+90 5xx xxx xx xx"
                />
              </Field>
              <Field label="Entegrasyon">
                <Select
                  value={channelForm.integrationId}
                  onChange={(event) =>
                    setChannelForm({ ...channelForm, integrationId: event.target.value })
                  }
                >
                  <option value="">Bağlı değil</option>
                  {filteredIntegrations.map((integration) => (
                    <option key={integration.id} value={integration.id}>
                      {integration.name} ({integration.isActive ? 'aktif' : 'pasif'})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Varsayılan Kampanya">
                <Select
                  value={channelForm.defaultCampaignId}
                  onChange={(event) =>
                    setChannelForm({ ...channelForm, defaultCampaignId: event.target.value })
                  }
                >
                  <option value="">Atanmadı</option>
                  {campaigns.map((campaign) => (
                    <option key={campaign.id} value={campaign.id}>
                      {campaign.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={channelForm.autoCreateLead}
                  onChange={(event) =>
                    setChannelForm({ ...channelForm, autoCreateLead: event.target.checked })
                  }
                />
                Gelen mesajdan otomatik lead oluştur
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={channelForm.isActive}
                  onChange={(event) => setChannelForm({ ...channelForm, isActive: event.target.checked })}
                />
                Kanal aktif
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={channelForm.aiAutoReply}
                  onChange={(event) => setChannelForm({ ...channelForm, aiAutoReply: event.target.checked })}
                />
                🤖 Gelen mesajlara AI otomatik yanıt ver
              </label>
              {channelForm.aiAutoReply && (
                <Field label="Kanal Özel AI Talimatı (opsiyonel)" className="md:col-span-2">
                  <Textarea
                    rows={2}
                    value={channelForm.aiPrompt}
                    onChange={(event) => setChannelForm({ ...channelForm, aiPrompt: event.target.value })}
                    placeholder="Boş bırakılırsa varsayılan Okliva Diş Kliniği asistan promptu kullanılır."
                  />
                </Field>
              )}
            </div>
            <div className="mt-3 flex justify-end gap-2">
              {editingChannelId && (
                <Button size="sm" variant="secondary" onClick={resetChannelForm}>
                  Yeni Kanal
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => saveChannelMutation.mutate()}
                disabled={
                  saveChannelMutation.isPending || !channelForm.name || !channelForm.externalId
                }
              >
                {saveChannelMutation.isPending ? 'Kaydediliyor...' : editingChannelId ? 'Güncelle' : 'Kanal Ekle'}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {isAdmin && (
      <Modal
        open={qrModalOpen}
        onClose={() => setQrModalOpen(false)}
        title="WhatsApp QR Bağlantısı (Yönetici)"
        footer={
          <div className="flex w-full items-center justify-between gap-2">
            <Button
              variant="secondary"
              onClick={() => {
                setQrModalOpen(false);
                navigate(ROUTES.CHANNELS);
              }}
            >
              Çoklu Hat &amp; Atama Sayfası
            </Button>
            <Button variant="secondary" onClick={() => setQrModalOpen(false)}>
              Kapat
            </Button>
          </div>
        }
      >
        {qrStatusQuery.isLoading && !qrConnectMutation.data ? (
          <LoadingText text="WhatsApp bağlantısı hazırlanıyor..." />
        ) : (
          <div className="space-y-4">
            {qrChannels.length > 1 && (
              <Field label="QR WhatsApp Hattı Seçin">
                <Select value={effectiveQrChannelId} onChange={(e) => setQrChannelId(e.target.value)}>
                  {qrChannels.map((ch) => (
                    <option key={ch.id} value={ch.id}>
                      {ch.name}
                      {ch.phoneNumber ? ` (${ch.phoneNumber})` : ''}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 p-3 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={
                    QR_SESSION_LABEL[(qrStatusQuery.data?.status || qrConnectMutation.data?.status || 'IDLE')]?.tone ||
                    'slate'
                  }
                >
                  {QR_SESSION_LABEL[(qrStatusQuery.data?.status || qrConnectMutation.data?.status || 'IDLE')]?.label ||
                    'Beklemede'}
                </Badge>
                {(qrStatusQuery.data?.queuedCount ?? 0) > 0 && (
                  <Badge tone="amber">Bekleyen: {qrStatusQuery.data.queuedCount} mesaj</Badge>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  disabled={qrConnectMutation.isPending}
                  onClick={() => qrConnectMutation.mutate(false)}
                >
                  {qrConnectMutation.isPending ? 'Hazırlanıyor...' : 'QR Yenile'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={qrSyncMutation.isPending}
                  onClick={() => qrSyncMutation.mutate()}
                >
                  {qrSyncMutation.isPending ? 'Eşitleniyor...' : 'Mesajları Eşitle'}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={qrDisconnectMutation.isPending}
                  onClick={() => {
                    if (window.confirm('WhatsApp oturumu kapatılsın mı?')) {
                      qrDisconnectMutation.mutate();
                    }
                  }}
                >
                  Çıkış Yap
                </Button>
              </div>
            </div>

            {qrError && !(qrStatusQuery.data?.qrImageUrl || qrConnectMutation.data?.qrImageUrl) && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {qrError}
              </div>
            )}

            {(qrStatusQuery.data?.status || qrConnectMutation.data?.status) === 'CONNECTED' ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-center text-sm text-emerald-800">
                ✅ WhatsApp bağlı ve çalışıyor. Bağlantınız geçici olarak kopsa dahi mesajlarınız kaybolmaz, yeniden bağlandığınızda otomatik senkronize edilir.
              </div>
            ) : (qrStatusQuery.data?.qrImageUrl || qrConnectMutation.data?.qrImageUrl) ? (
              <div className="flex flex-col items-center gap-3 rounded-lg border border-slate-200 p-4">
                <img
                  src={qrStatusQuery.data?.qrImageUrl || qrConnectMutation.data?.qrImageUrl}
                  alt="WhatsApp QR Kodu"
                  className="h-64 w-64 rounded-lg border border-slate-200"
                />
                <p className="text-center text-xs text-slate-600">
                  Telefonunuzda <strong>WhatsApp → Bağlı Cihazlar → Cihaz Bağla</strong> adımlarından QR kodu okutun.
                </p>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 p-4 text-center text-xs text-slate-600">
                QR kodu hazırlanıyor... Görüntülenmezse{' '}
                <button
                  type="button"
                  className="text-blue-600 underline"
                  onClick={() => qrConnectMutation.mutate(true)}
                >
                  yeni QR kodu oluştur
                </button>
                .
              </div>
            )}
          </div>
        )}
      </Modal>
      )}
    </div>
  );
};

export const MessagingPage: React.FC = () => {
  const status = useMessagingStatus();

  if (status.isLoading) {
    return (
      <div className="space-y-4">
        <PageHeader title="Mesajlar" subtitle="WhatsApp, Messenger ve Instagram konuşmaları" />
        <Card>
          <LoadingText text="Mesajlaşma modülü kontrol ediliyor..." />
        </Card>
      </div>
    );
  }

  if (!status.data) {
    return (
      <div className="space-y-4">
        <PageHeader title="Mesajlar" subtitle="WhatsApp, Messenger ve Instagram konuşmaları" />
        <Card>
          <Empty
            title="Mesajlaşma modülü kapalı"
            hint="Modülü açmak için MESSAGING_MODULE_ENABLED=true ayarını yapılandırın."
          />
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <MessagingInbox />
    </div>
  );
};
