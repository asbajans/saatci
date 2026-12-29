import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAppStore } from '../../store/appStore';
import { Badge, Button, Card, Empty, Field, Input, LoadingText, Modal, PageHeader, Select, Table, Textarea } from '../../components/ui';
import {
  APPT_TYPE_LABEL,
  LEAD_STATUS_LABEL,
  ROLE_LABEL,
  SOURCES,
  apiError,
  dateOnly,
  dateTime,
  fromLocalInput,
  snapToQuarter,
  splitFullName,
  statusTone,
  toLocalInput,
} from '../../lib/format';

const emptyLead = { name: '', phone: '', email: '', source: 'Instagram', campaignId: '' };
const emptyConvert = { tc: '', birthDate: '', gender: '', email: '' };
const emptyAppointment = {
  type: 'MEETING',
  userId: '',
  dateTime: snapToQuarter(toLocalInput(new Date(Date.now() + 86400000))),
  notes: '',
};

type LeadsPageResponse = {
  data: any[];
  meta?: { total: number; page: number; pageSize: number | 'all'; totalPages: number };
};

export const LeadsPage: React.FC = () => {
  const { user } = useAppStore();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [campaignFilter, setCampaignFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState('20');
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ ...emptyLead });
  const [convertLead, setConvertLead] = useState<any>(null);
  const [convertForm, setConvertForm] = useState({ ...emptyConvert });
  const [apptLead, setApptLead] = useState<any>(null);
  const [apptForm, setApptForm] = useState({ ...emptyAppointment });
  const [callbackLead, setCallbackLead] = useState<any>(null);
  const [callbackForm, setCallbackForm] = useState({ dateTime: '', note: '' });
  const [cardLeadId, setCardLeadId] = useState<string | null>(null);
  const [cardForm, setCardForm] = useState({ name: '', phone: '', email: '', source: '', campaignId: '' });
  const [cardDescription, setCardDescription] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [dupCheck, setDupCheck] = useState<{ leads: any[]; patients: any[] } | null>(null);
  const [mergeOpen, setMergeOpen] = useState(false);

  const canManage = ['ADMIN', 'CALL_CENTER', 'SALES'].includes(user?.role || '');
  const isAdmin = user?.role === 'ADMIN';

  useEffect(() => {
    setPage(1);
  }, [search, statusFilter, sourceFilter, campaignFilter, dateFrom, dateTo, pageSize]);

  const { data, isLoading } = useQuery({
    queryKey: [
      'leads',
      { search, statusFilter, sourceFilter, campaignFilter, dateFrom, dateTo, page, pageSize },
    ],
    queryFn: async () => {
      const params: Record<string, string | number> = { page, pageSize };
      if (search.trim()) params.q = search.trim();
      if (statusFilter) params.status = statusFilter;
      if (sourceFilter) params.source = sourceFilter;
      if (campaignFilter) params.campaignId = campaignFilter;
      if (dateFrom) params.dateFrom = new Date(`${dateFrom}T00:00:00`).toISOString();
      if (dateTo) params.dateTo = new Date(`${dateTo}T23:59:59.999`).toISOString();
      return (await api.get('/leads', { params })).data as LeadsPageResponse;
    },
  });

  const leads = data?.data ?? [];
  const meta = data?.meta;

  useEffect(() => {
    if (meta && page > meta.totalPages) setPage(meta.totalPages);
  }, [meta, page]);

  const { data: sources = [] } = useQuery({
    queryKey: ['lead-sources'],
    queryFn: async () => (await api.get('/leads/sources')).data.data as string[],
  });

  const { data: campaigns = [] } = useQuery({
    queryKey: ['campaigns'],
    queryFn: async () => (await api.get('/campaigns')).data.data as any[],
  });

  const { data: cardLead, isLoading: cardLoading } = useQuery({
    queryKey: ['lead', cardLeadId],
    queryFn: async () => (await api.get(`/leads/${cardLeadId}`)).data.data as any,
    enabled: !!cardLeadId,
  });

  useEffect(() => {
    setCardDescription(cardLead?.description || '');
  }, [cardLead?.id, cardLead?.description]);

  useEffect(() => {
    if (!cardLead) return;
    setCardForm({
      name: cardLead.name || '',
      phone: cardLead.phone || '',
      email: cardLead.email || '',
      source: cardLead.source || '',
      campaignId: cardLead.campaignId || '',
    });
  }, [cardLead?.id, cardLead?.name, cardLead?.phone, cardLead?.email, cardLead?.source, cardLead?.campaignId]);

  const { data: staff = [] } = useQuery({
    queryKey: ['staff'],
    queryFn: async () => (await api.get('/users/staff')).data.data as any[],
  });

  const { data: dupSummary, refetch: refetchDups } = useQuery({
    queryKey: ['lead-duplicates'],
    enabled: isAdmin,
    queryFn: async () =>
      (await api.get('/leads/duplicates')).data.data as {
        groupCount: number;
        duplicateCount: number;
        groups: any[];
      },
  });

  useEffect(() => {
    if (!addOpen) {
      setDupCheck(null);
      return;
    }
    const phone = form.phone.trim();
    if (phone.replace(/\D/g, '').length < 7) {
      setDupCheck(null);
      return;
    }
    const timer = setTimeout(() => {
      api
        .get('/leads/check-duplicate', { params: { phone } })
        .then((res) => {
          const d = res.data.data;
          setDupCheck(d?.hasDuplicates ? { leads: d.leads || [], patients: d.patients || [] } : null);
        })
        .catch(() => setDupCheck(null));
    }, 350);
    return () => clearTimeout(timer);
  }, [addOpen, form.phone]);

  const staffOptions = useMemo(
    () => staff.filter((s: any) => (apptForm.type === 'MEETING' ? s.role === 'SALES' : s.role === 'DENTIST')),
    [staff, apptForm.type]
  );

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['lead-sources'] });
    queryClient.invalidateQueries({ queryKey: ['lead-duplicates'] });
    queryClient.invalidateQueries({ queryKey: ['appointments'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['lead-reminders'] });
  };

  const appointmentMutation = useMutation({
    mutationFn: async () => {
      await api.post('/appointments', {
        leadId: apptLead.id,
        type: apptForm.type,
        userId: apptForm.userId || null,
        channel: apptLead.source,
        campaignId: apptLead.campaignId || undefined,
        appointmentDate: fromLocalInput(apptForm.dateTime),
        notes: apptForm.notes || undefined,
      });
    },
    onSuccess: () => {
      invalidate();
      setApptLead(null);
      setApptForm({ ...emptyAppointment });
      alert('Randevu oluşturuldu. Lead hasta kaydına dönüşmeden randevu takip edilebilir.');
    },
    onError: (err) => alert(apiError(err)),
  });

  const createMutation = useMutation({
    mutationFn: async (opts?: { duplicateAction?: 'attach' | 'create_new'; targetLeadId?: string }) => {
      return (
        await api.post('/leads', {
          name: form.name,
          phone: form.phone,
          email: form.email || undefined,
          source: form.source,
          campaignId: form.campaignId || undefined,
          duplicateAction: opts?.duplicateAction,
          targetLeadId: opts?.targetLeadId,
        })
      ).data;
    },
    onSuccess: (res) => {
      invalidate();
      setAddOpen(false);
      setDupCheck(null);
      setForm({ ...emptyLead });
      if (res?.meta?.attached) {
        alert('Yeni başvuru mevcut lead kaydının altına eklendi.');
      }
    },
    onError: (err: any) => {
      const resp = err?.response?.data;
      if (resp?.code === 'DUPLICATE_PHONE') {
        setDupCheck({
          leads: resp?.data?.leads || [],
          patients: resp?.data?.patients || [],
        });
        return;
      }
      alert(apiError(err));
    },
  });

  const mergeMutation = useMutation({
    mutationFn: async (payload: { primaryLeadId?: string; mergeLeadIds?: string[]; mergeAll?: boolean }) => {
      return (await api.post('/leads/merge', payload)).data.data;
    },
    onSuccess: (res: any) => {
      invalidate();
      refetchDups();
      const count = res?.mergedLeads ?? res?.mergedCount ?? 0;
      alert(`${count} mükerrer lead veri kaybı olmadan birleştirildi.`);
    },
    onError: (err) => alert(apiError(err)),
  });

  const statusMutation = useMutation({
    mutationFn: async ({
      id,
      status,
      callbackAt,
      callbackNote,
    }: {
      id: string;
      status: string;
      callbackAt?: string;
      callbackNote?: string | null;
    }) => {
      await api.patch(`/leads/${id}/status`, { status, callbackAt, callbackNote });
    },
    onSuccess: () => {
      invalidate();
      setCallbackLead(null);
      setCallbackForm({ dateTime: '', note: '' });
    },
    onError: (err) => alert(apiError(err)),
  });

  const handleStatusChange = (lead: any, status: string) => {
    if (status === 'CALLBACK') {
      setCallbackLead(lead);
      setCallbackForm({
        dateTime: toLocalInput(lead.callbackAt || new Date(Date.now() + 3600000)),
        note: lead.callbackNote || '',
      });
      return;
    }
    statusMutation.mutate({ id: lead.id, status });
  };

  const saveCallback = () => {
    if (!callbackLead || !callbackForm.dateTime) return;
    statusMutation.mutate({
      id: callbackLead.id,
      status: 'CALLBACK',
      callbackAt: fromLocalInput(callbackForm.dateTime),
      callbackNote: callbackForm.note.trim() || null,
    });
  };

  const convertMutation = useMutation({
    mutationFn: async () => {
      const { name, surname } = splitFullName(convertLead.name);
      const patientRes = await api.post('/patients', {
        name,
        surname,
        tc: convertForm.tc,
        phone: convertLead.phone,
        email: convertForm.email || convertLead.email || undefined,
        birthDate: convertForm.birthDate ? `${convertForm.birthDate}T00:00:00.000Z` : undefined,
        gender: convertForm.gender || undefined,
      });
      await api.patch(`/leads/${convertLead.id}`, {
        patientId: patientRes.data.data.id,
        status: 'CLINIC_VISIT',
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['patients'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      setConvertLead(null);
      setConvertForm({ ...emptyConvert });
    },
    onError: (err) => alert(apiError(err)),
  });

  const cardInfoMutation = useMutation({
    mutationFn: async () => {
      if (!cardLeadId) return;
      await api.patch(`/leads/${cardLeadId}`, {
        name: cardForm.name.trim(),
        phone: cardForm.phone.trim(),
        email: cardForm.email || '',
        source: cardForm.source,
        campaignId: cardForm.campaignId || null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', cardLeadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
      queryClient.invalidateQueries({ queryKey: ['lead-sources'] });
      alert('Lead bilgileri güncellendi');
    },
    onError: (err) => alert(apiError(err)),
  });

  const descriptionMutation = useMutation({
    mutationFn: async () => {
      if (!cardLeadId) return;
      await api.patch(`/leads/${cardLeadId}`, { description: cardDescription.trim() || null });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lead', cardLeadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => alert(apiError(err)),
  });

  const noteMutation = useMutation({
    mutationFn: async () => {
      if (!cardLeadId) return;
      await api.post(`/leads/${cardLeadId}/notes`, { content: noteContent.trim() });
    },
    onSuccess: () => {
      setNoteContent('');
      queryClient.invalidateQueries({ queryKey: ['lead', cardLeadId] });
      queryClient.invalidateQueries({ queryKey: ['leads'] });
    },
    onError: (err) => alert(apiError(err)),
  });

  const openCard = (leadId: string) => {
    setCardLeadId(leadId);
    setNoteContent('');
  };

  const hasCardContent = (lead: any) =>
    Boolean(lead.description?.trim() || (lead._count?.notes ?? 0) > 0);

  const closeCard = () => {
    setCardLeadId(null);
    setNoteContent('');
  };

  const hasFilters = Boolean(
    search.trim() || statusFilter || sourceFilter || campaignFilter || dateFrom || dateTo
  );

  const clearFilters = () => {
    setSearch('');
    setStatusFilter('');
    setSourceFilter('');
    setCampaignFilter('');
    setDateFrom('');
    setDateTo('');
  };

  const filterSources = Array.from(new Set([...SOURCES, ...sources].filter(Boolean)));
  const cardSources = Array.from(new Set([...SOURCES, ...sources, cardForm.source].filter(Boolean)));

  return (
    <div className="space-y-6">
      <PageHeader
        title="Lead Yönetimi"
        subtitle="Reklam ve iletişim kanallarından gelen potansiyel hastalar"
        action={
          <div className="flex flex-wrap gap-2">
            {isAdmin && (dupSummary?.groupCount ?? 0) > 0 && (
              <Button variant="secondary" onClick={() => setMergeOpen(true)}>
                Mükerrerleri Birleştir ({dupSummary?.duplicateCount})
              </Button>
            )}
            {canManage && <Button onClick={() => setAddOpen(true)}>+ Yeni Lead</Button>}
          </div>
        }
      />

      {isAdmin && (dupSummary?.groupCount ?? 0) > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span>
            Sistemde aynı telefon numarasına sahip <strong>{dupSummary?.groupCount} grup</strong> ({dupSummary?.duplicateCount} mükerrer lead) tespit edildi.
          </span>
          <Button size="sm" onClick={() => setMergeOpen(true)}>
            İncele ve Birleştir
          </Button>
        </div>
      )}

      <Card className="p-4">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Ara" className="w-full sm:w-auto sm:min-w-[220px] sm:flex-1">
            <Input
              placeholder="Ad veya telefon ile ara..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </Field>
          <Field label="Durum" className="w-full sm:w-[170px]">
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">Tüm Durumlar</option>
              {Object.entries(LEAD_STATUS_LABEL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Kaynak" className="w-full sm:w-[160px]">
            <Select value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
              <option value="">Tüm Kaynaklar</option>
              {filterSources.map((source) => (
                <option key={source} value={source}>
                  {source}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Kampanya" className="w-full sm:w-[200px]">
            <Select value={campaignFilter} onChange={(e) => setCampaignFilter(e.target.value)}>
              <option value="">Tüm Kampanyalar</option>
              {campaigns.map((campaign: any) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Başlangıç" className="w-full sm:w-[150px]">
            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </Field>
          <Field label="Bitiş" className="w-full sm:w-[150px]">
            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </Field>
          {hasFilters && (
            <Button variant="secondary" className="w-full sm:w-auto" onClick={clearFilters}>
              Temizle
            </Button>
          )}
        </div>
      </Card>

      <Card>
        {isLoading ? (
          <LoadingText />
        ) : leads.length === 0 ? (
          <Empty
            title="Lead bulunamadı"
            hint={hasFilters ? 'Filtre veya arama kriterlerini değiştirin.' : 'Yeni lead ekleyerek başlayın.'}
          />
        ) : (
          <>
            <Table head={['Ad', 'Telefon', 'Kaynak', 'Kampanya', 'Durum', 'Son Randevu', 'Kayıt', 'İşlem']}>
              {leads.map((lead: any) => {
                const latestSubmission = lead.submissions?.[0];
                const hasMultipleSubmissions = (lead._count?.submissions ?? 0) > 1;
                const latestActivityAt = lead.lastSubmittedAt || lead.createdAt;
                const showInitialDate =
                  hasMultipleSubmissions &&
                  lead.lastSubmittedAt &&
                  dateOnly(lead.lastSubmittedAt) !== dateOnly(lead.createdAt);
                const showLatestSubSummary =
                  hasMultipleSubmissions &&
                  latestSubmission &&
                  ((latestSubmission.name && latestSubmission.name !== lead.name) ||
                    latestSubmission.source !== lead.source);

                return (
              <tr key={lead.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => openCard(lead.id)}
                    className="font-semibold text-slate-900 hover:text-blue-600 text-left"
                  >
                    {lead.name}
                  </button>
                  {lead.patient && (
                    <p className="text-xs text-emerald-600">
                      Hasta: {lead.patient.hastaNo}
                    </p>
                  )}
                  {hasMultipleSubmissions && (
                    <div className="mt-1 space-y-0.5">
                      <Badge tone="violet">{lead._count.submissions} başvuru</Badge>
                      {showLatestSubSummary && (
                        <p className="text-xs text-violet-700">
                          Son: {latestSubmission.name || lead.name} · {latestSubmission.source}
                        </p>
                      )}
                    </div>
                  )}
                  {lead.visits?.[0] && (
                    <p className="text-xs text-slate-400 font-mono">Geliş: {lead.visits[0].protokolNo}</p>
                  )}
                </td>
                <td className="px-4 py-3 text-slate-600">{lead.phone}</td>
                <td className="px-4 py-3">{lead.source}</td>
                <td className="px-4 py-3 text-slate-500">{lead.campaign?.name || '-'}</td>
                <td className="px-4 py-3">
                  <Badge tone={statusTone(lead.status)}>{LEAD_STATUS_LABEL[lead.status]}</Badge>
                  {lead.status === 'CALLBACK' && lead.callbackAt && (
                    <p
                      className={`text-xs mt-1 ${
                        new Date(lead.callbackAt).getTime() <= Date.now()
                          ? 'text-red-600 font-semibold'
                          : 'text-slate-400'
                      }`}
                    >
                      Aranacak: {dateTime(lead.callbackAt)}
                    </p>
                  )}
                  {lead.status === 'CALLBACK' && lead.callbackNote && (
                    <p className="text-xs text-slate-400 mt-0.5">{lead.callbackNote}</p>
                  )}
                </td>
                <td className="px-4 py-3">
                  {lead.appointments?.[0] ? (
                    <>
                      <Badge tone={statusTone(lead.appointments[0].type)}>
                        {APPT_TYPE_LABEL[lead.appointments[0].type]}
                      </Badge>
                      <p className="text-xs text-slate-400 mt-1">{dateTime(lead.appointments[0].appointmentDate)}</p>
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">Randevu yok</span>
                  )}
                </td>
                <td className="px-4 py-3 text-slate-500">
                  <div>{dateOnly(latestActivityAt)}</div>
                  {showInitialDate ? (
                    <p className="text-xs text-slate-400 mt-0.5">İlk: {dateOnly(lead.createdAt)}</p>
                  ) : hasMultipleSubmissions && lead.lastSubmittedAt ? (
                    <p className="text-xs text-slate-400 mt-0.5">Son: {dateTime(lead.lastSubmittedAt)}</p>
                  ) : null}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button
                      size="sm"
                      variant={hasCardContent(lead) ? 'success' : 'secondary'}
                      onClick={() => openCard(lead.id)}
                    >
                      Kart
                    </Button>
                    {canManage && (
                      <Select
                        value={lead.status}
                        onChange={(e) => handleStatusChange(lead, e.target.value)}
                        className="text-xs py-1 max-w-[170px]"
                      >
                        {Object.entries(LEAD_STATUS_LABEL).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    )}
                    {canManage && (
                      <Button
                        size="sm"
                        onClick={() => {
                          setApptLead(lead);
                          setApptForm({ ...emptyAppointment });
                        }}
                      >
                        Randevu Ver
                      </Button>
                    )}
                    {canManage && !lead.patient && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setConvertLead(lead);
                          setConvertForm({ ...emptyConvert, email: lead.email || '' });
                        }}
                      >
                        Hastaya Çevir
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
                );
              })}
            </Table>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-4 py-3">
              <p className="text-sm text-slate-500">
                Toplam <strong>{meta?.total ?? leads.length}</strong> lead · Sayfa {meta?.page ?? page} /{' '}
                {meta?.totalPages ?? 1}
              </p>
              <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto sm:flex-nowrap">
                <Select
                  value={pageSize}
                  onChange={(e) => setPageSize(e.target.value)}
                  className="w-full sm:w-[130px]"
                >
                  <option value="20">20 / sayfa</option>
                  <option value="50">50 / sayfa</option>
                  <option value="100">100 / sayfa</option>
                  <option value="all">Tümü</option>
                </Select>
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1 sm:flex-none"
                  disabled={page <= 1}
                  onClick={() => setPage((current) => Math.max(1, current - 1))}
                >
                  Önceki
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  className="flex-1 sm:flex-none"
                  disabled={page >= (meta?.totalPages ?? 1)}
                  onClick={() => setPage((current) => current + 1)}
                >
                  Sonraki
                </Button>
              </div>
            </div>
          </>
        )}
      </Card>


      <Modal
        open={addOpen}
        onClose={() => {
          setAddOpen(false);
          setDupCheck(null);
        }}
        title="Yeni Lead"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setAddOpen(false);
                setDupCheck(null);
              }}
            >
              Vazgeç
            </Button>
            {dupCheck?.leads?.length ? (
              <>
                <Button
                  variant="secondary"
                  onClick={() => createMutation.mutate({ duplicateAction: 'create_new' })}
                  disabled={createMutation.isPending}
                >
                  Ayrı Yeni Lead Aç
                </Button>
                <Button
                  variant="success"
                  onClick={() =>
                    createMutation.mutate({ duplicateAction: 'attach', targetLeadId: dupCheck.leads[0].id })
                  }
                  disabled={createMutation.isPending}
                >
                  Mevcut Kayda Başvuru Ekle
                </Button>
              </>
            ) : (
              <Button onClick={() => createMutation.mutate(undefined)} disabled={createMutation.isPending}>
                Kaydet
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Ad Soyad *">
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </Field>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Telefon *">
              <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </Field>
            <Field label="E-posta">
              <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </Field>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Kaynak">
              <Select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Kampanya">
              <Select value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}>
                <option value="">Kampanyasız</option>
                {campaigns.map((c: any) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {dupCheck && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
              <p className="font-semibold">
                Dikkat: Bu telefon numarası sistemde kayıtlı! Başvuruyu kaybetmemek için mevcut kayda ekleyebilirsiniz.
              </p>
              {dupCheck.leads.map((l: any) => (
                <div key={l.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white/80 px-2.5 py-1.5 border border-amber-200">
                  <div>
                    <span className="font-semibold text-slate-800">{l.name}</span> · {l.phone} · {l.source} ({LEAD_STATUS_LABEL[l.status] || l.status})
                    {l._count?.submissions > 0 && <span className="ml-1 text-violet-700">· {l._count.submissions} başvuru</span>}
                  </div>
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setAddOpen(false);
                        openCard(l.id);
                      }}
                    >
                      Mevcut Kaydı Aç
                    </Button>
                    <Button
                      size="sm"
                      variant="success"
                      onClick={() => createMutation.mutate({ duplicateAction: 'attach', targetLeadId: l.id })}
                    >
                      Bu Kayda Ekle
                    </Button>
                  </div>
                </div>
              ))}
              {dupCheck.patients.map((p: any) => (
                <div key={p.id} className="rounded bg-emerald-50 px-2.5 py-1.5 border border-emerald-200 text-emerald-900">
                  Kayıtlı Hasta: <strong>{p.name} {p.surname}</strong> ({p.hastaNo}) · {p.phone}
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>

      <Modal
        open={!!apptLead}
        onClose={() => setApptLead(null)}
        title={`Randevu Ver - ${apptLead?.name || ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setApptLead(null)}>
              Vazgeç
            </Button>
            <Button onClick={() => appointmentMutation.mutate()} disabled={appointmentMutation.isPending}>
              {appointmentMutation.isPending ? 'Oluşturuluyor...' : 'Randevu Oluştur'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-500">
          Lead hasta kaydına dönüşmeden randevu alabilir. Kanal: <strong>{apptLead?.source}</strong>, kampanya:{' '}
          <strong>{apptLead?.campaign?.name || '-'}</strong>
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Randevu Türü">
            <Select
              value={apptForm.type}
              onChange={(e) => setApptForm({ ...apptForm, type: e.target.value, userId: '' })}
            >
              {Object.entries(APPT_TYPE_LABEL).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Personel">
            <Select value={apptForm.userId} onChange={(e) => setApptForm({ ...apptForm, userId: e.target.value })}>
              <option value="">Atanmadı</option>
              {staffOptions.map((s: any) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({ROLE_LABEL[s.role]})
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Tarih ve Saat *" hint="Saatler 15 dakikalık slotlara göre seçilir.">
          <Input
            type="datetime-local"
            step={900}
            value={apptForm.dateTime}
            onChange={(e) => setApptForm({ ...apptForm, dateTime: snapToQuarter(e.target.value) })}
          />
        </Field>
        <Field label="Not">
          <Input value={apptForm.notes} onChange={(e) => setApptForm({ ...apptForm, notes: e.target.value })} />
        </Field>
      </Modal>

      <Modal
        open={!!callbackLead}
        onClose={() => setCallbackLead(null)}
        title={`Tekrar Arama - ${callbackLead?.name || ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCallbackLead(null)}>
              Vazgeç
            </Button>
            <Button onClick={saveCallback} disabled={!callbackForm.dateTime || statusMutation.isPending}>
              {statusMutation.isPending ? 'Kaydediliyor...' : 'Hatırlatmayı Kaydet'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-500">
          Seçilen tarih ve saatte üst barda hatırlatma oluşur ve sesli uyarı çalar.
        </p>
        <Field label="Aranacak Tarih ve Saat *">
          <Input
            type="datetime-local"
            value={callbackForm.dateTime}
            onChange={(e) => setCallbackForm({ ...callbackForm, dateTime: e.target.value })}
          />
        </Field>
        <Field label="Not">
          <Input
            value={callbackForm.note}
            onChange={(e) => setCallbackForm({ ...callbackForm, note: e.target.value })}
            placeholder="Örn. Öğleden sonra aranacak"
          />
        </Field>
      </Modal>

      <Modal
        open={!!convertLead}
        onClose={() => setConvertLead(null)}
        title={`Hastaya Dönüştür - ${convertLead?.name || ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setConvertLead(null)}>
              Vazgeç
            </Button>
            <Button onClick={() => convertMutation.mutate()} disabled={!convertForm.tc || convertMutation.isPending}>
              {convertMutation.isPending ? 'Kaydediliyor...' : 'Hasta Kaydı Oluştur'}
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-500">
          Lead bilgileriyle hasta kaydı oluşturulacak. Hasta numarası otomatik atanır.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="TC Kimlik No *">
            <Input value={convertForm.tc} onChange={(e) => setConvertForm({ ...convertForm, tc: e.target.value })} maxLength={11} />
          </Field>
          <Field label="Doğum Tarihi">
            <Input
              type="date"
              value={convertForm.birthDate}
              onChange={(e) => setConvertForm({ ...convertForm, birthDate: e.target.value })}
            />
          </Field>
          <Field label="Cinsiyet">
            <Select value={convertForm.gender} onChange={(e) => setConvertForm({ ...convertForm, gender: e.target.value })}>
              <option value="">Seçiniz</option>
              <option value="Kadın">Kadın</option>
              <option value="Erkek">Erkek</option>
            </Select>
          </Field>
          <Field label="E-posta">
            <Input
              type="email"
              value={convertForm.email}
              onChange={(e) => setConvertForm({ ...convertForm, email: e.target.value })}
            />
          </Field>
        </div>
      </Modal>

      <Modal
        open={!!cardLeadId}
        onClose={closeCard}
        title={`Lead Kartı - ${cardLead?.name || ''}`}
        wide
        footer={
          <>
            <Button variant="secondary" onClick={closeCard}>
              Kapat
            </Button>
            <Button
              onClick={() => cardInfoMutation.mutate()}
              disabled={
                !cardLead ||
                cardForm.name.trim().length < 2 ||
                cardForm.phone.trim().length < 5 ||
                cardInfoMutation.isPending
              }
            >
              {cardInfoMutation.isPending ? 'Kaydediliyor...' : 'Bilgileri Kaydet'}
            </Button>
          </>
        }
      >
        {cardLoading || !cardLead ? (
          <LoadingText />
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
              <Field label="Ad Soyad *">
                <Input value={cardForm.name} onChange={(e) => setCardForm({ ...cardForm, name: e.target.value })} />
              </Field>
              <Field label="Telefon *">
                <Input value={cardForm.phone} onChange={(e) => setCardForm({ ...cardForm, phone: e.target.value })} />
              </Field>
              <Field label="E-posta">
                <Input
                  type="email"
                  value={cardForm.email}
                  onChange={(e) => setCardForm({ ...cardForm, email: e.target.value })}
                />
              </Field>
              <Field label="Kaynak">
                <Select value={cardForm.source} onChange={(e) => setCardForm({ ...cardForm, source: e.target.value })}>
                  {cardSources.map((source) => (
                    <option key={source} value={source}>
                      {source}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Kampanya">
                <Select
                  value={cardForm.campaignId}
                  onChange={(e) => setCardForm({ ...cardForm, campaignId: e.target.value })}
                >
                  <option value="">Kampanyasız</option>
                  {campaigns.map((campaign: any) => (
                    <option key={campaign.id} value={campaign.id}>
                      {campaign.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Durum">
                <div className="py-1">
                  <Badge tone={statusTone(cardLead.status)}>{LEAD_STATUS_LABEL[cardLead.status]}</Badge>
                </div>
              </Field>
              <Field label="Kayıt Tarihi">
                <p className="py-1 font-medium text-slate-800">{dateTime(cardLead.createdAt)}</p>
              </Field>
              {cardLead.lastSubmittedAt && cardLead.lastSubmittedAt !== cardLead.createdAt && (
                <Field label="Son Başvuru">
                  <p className="py-1 font-medium text-violet-700">{dateTime(cardLead.lastSubmittedAt)}</p>
                </Field>
              )}
            </div>

            {cardLead.patient && (
              <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
                Hasta kaydı: {cardLead.patient.hastaNo} · {cardLead.patient.name} {cardLead.patient.surname}
              </div>
            )}

            <div>
              <Field label="Açıklama">
                <Textarea
                  rows={3}
                  value={cardDescription}
                  onChange={(e) => setCardDescription(e.target.value)}
                  placeholder="Lead ile ilgili genel açıklama..."
                />
              </Field>
              <div className="mt-2 flex justify-end">
                <Button
                  size="sm"
                  onClick={() => descriptionMutation.mutate()}
                  disabled={descriptionMutation.isPending}
                >
                  {descriptionMutation.isPending ? 'Kaydediliyor...' : 'Açıklamayı Kaydet'}
                </Button>
              </div>
            </div>

            <div className="border-t border-slate-100 pt-4">
              <h4 className="mb-2 text-sm font-semibold text-slate-700">
                Başvurular / Talepler ({cardLead.submissions?.length || 1})
              </h4>
              {cardLead.submissions?.length ? (
                <div className="max-h-[200px] space-y-2 overflow-y-auto">
                  {cardLead.submissions.map((sub: any) => (
                    <div key={sub.id} className="rounded-lg border border-violet-200 bg-violet-50/50 p-2.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone="violet">{sub.source}</Badge>
                          {sub.campaign?.name && <Badge tone="blue">{sub.campaign.name}</Badge>}
                          {sub.form?.name && <span className="text-slate-600">{sub.form.name}</span>}
                        </div>
                        <span className="text-slate-500">{dateTime(sub.submittedAt)}</span>
                      </div>
                      {(sub.name || sub.email || sub.description) && (
                        <p className="mt-1 text-slate-600">
                          {sub.name ? `${sub.name}` : ''}
                          {sub.email ? ` · ${sub.email}` : ''}
                          {sub.description ? ` — ${sub.description}` : ''}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-slate-400">
                  İlk başvuru: {cardLead.source} · {dateTime(cardLead.createdAt)}
                </p>
              )}
            </div>

            <div className="border-t border-slate-100 pt-4">
              <h4 className="mb-2 text-sm font-semibold text-slate-700">
                Notlar ({cardLead.notes?.length || 0})
              </h4>
              <div className="max-h-[240px] space-y-2 overflow-y-auto">
                {cardLead.notes?.length ? (
                  cardLead.notes.map((note: any) => (
                    <div key={note.id} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge tone="slate">{note.createdBy?.name || 'Bilinmeyen kullanıcı'}</Badge>
                        {note.createdBy?.role && (
                          <Badge tone="blue">{ROLE_LABEL[note.createdBy.role] || note.createdBy.role}</Badge>
                        )}
                        <span className="text-xs text-slate-400">{dateTime(note.createdAt)}</span>
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{note.content}</p>
                    </div>
                  ))
                ) : (
                  <p className="text-sm text-slate-400">Henüz not eklenmedi.</p>
                )}
              </div>
              <div className="mt-3 space-y-2">
                <Textarea
                  rows={3}
                  value={noteContent}
                  onChange={(e) => setNoteContent(e.target.value)}
                  placeholder="Not yazın..."
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    onClick={() => noteMutation.mutate()}
                    disabled={!noteContent.trim() || noteMutation.isPending}
                  >
                    {noteMutation.isPending ? 'Ekleniyor...' : 'Not Ekle'}
                  </Button>
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={mergeOpen}
        onClose={() => setMergeOpen(false)}
        title="Mükerrer Lead Kayıtlarını Birleştir"
        wide
        footer={
          <>
            <Button variant="secondary" onClick={() => setMergeOpen(false)}>
              Kapat
            </Button>
            {(dupSummary?.groupCount ?? 0) > 0 && (
              <Button
                variant="success"
                disabled={mergeMutation.isPending}
                onClick={() => {
                  if (window.confirm(`${dupSummary?.groupCount} gruptaki tüm mükerrer lead kayıtları birleştirilecek. Hiçbir başvuru, not veya randevu silinmez. Onaylıyor musunuz?`)) {
                    mergeMutation.mutate({ mergeAll: true });
                  }
                }}
              >
                {mergeMutation.isPending ? 'Birleştiriliyor...' : 'Tümünü Güvenle Birleştir'}
              </Button>
            )}
          </>
        }
      >
        {!dupSummary?.groups?.length ? (
          <Empty title="Mükerrer kayıt bulunamadı" hint="Tüm lead telefon numaraları benzersiz." />
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              Birleştirme sırasında tüm mükerrer kayıtlar ana kaydın altında <strong>Başvuru</strong> olarak saklanır; notlar, randevular, gelişler ve mesaj geçmişleri ana kayda taşınır.
            </p>
            {dupSummary.groups.map((group: any) => {
              const primaryId = group.suggestedPrimaryId;
              const mergeIds = group.leads.filter((l: any) => l.id !== primaryId).map((l: any) => l.id);
              return (
                <div key={group.phoneKey} className="rounded-xl border border-slate-200 p-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-sm text-slate-900">
                      Telefon: {group.phoneKey} <Badge tone="amber">{group.count} kayıt</Badge>
                    </span>
                    <Button
                      size="sm"
                      disabled={mergeMutation.isPending}
                      onClick={() => mergeMutation.mutate({ primaryLeadId: primaryId, mergeLeadIds: mergeIds })}
                    >
                      Bu Grubu Birleştir
                    </Button>
                  </div>
                  <div className="space-y-1">
                    {group.leads.map((l: any) => (
                      <div
                        key={l.id}
                        className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
                          l.id === primaryId
                            ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                            : 'bg-slate-50 border border-slate-100 text-slate-700'
                        }`}
                      >
                        <span>
                          <strong>{l.name}</strong> · {l.source} · {dateOnly(l.createdAt)}
                          {l.patient ? ` · Hasta: ${l.patient.hastaNo}` : ''}
                        </span>
                        <span className="flex items-center gap-1.5">
                          <Badge tone={l.id === primaryId ? 'green' : 'slate'}>
                            {l.id === primaryId ? 'Ana Kayıt' : 'Birleşecek'}
                          </Badge>
                          <span className="text-slate-500">
                            {l._count?.appointments || 0} rnd · {l._count?.notes || 0} not
                          </span>
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Modal>
    </div>
  );
};
