import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAppStore } from '../../store/appStore';
import { PatientPicker } from '../../components/PatientPicker';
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
  StatCard,
  Table,
  Textarea,
} from '../../components/ui';
import {
  APPT_TYPE_LABEL,
  ROLE_LABEL,
  SOURCES,
  VISIT_STATUS_LABEL,
  apiError,
  dateTime,
  fromLocalInput,
  isToday,
  statusTone,
  toLocalInput,
} from '../../lib/format';

type CreateMode = 'appointment' | 'walkin_new' | 'walkin_existing';

const emptyWalkInPatient = {
  name: '',
  surname: '',
  tc: '',
  phone: '',
  email: '',
  birthDate: '',
  gender: '',
  address: '',
  appointmentType: 'EXAMINATION' as 'EXAMINATION' | 'MEETING',
  userId: '',
  notes: '',
};

const emptyEditVisit = {
  status: 'WAITING',
  visitDate: '',
  channel: 'Bilinmiyor',
  campaignId: '',
  notes: '',
};

function startOfTodayIso() {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  return start.toISOString();
}

export const VisitsPage: React.FC = () => {
  const { user } = useAppStore();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [channel, setChannel] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [createMode, setCreateMode] = useState<CreateMode>('appointment');
  const [appointmentId, setAppointmentId] = useState('');
  const [appointmentNotes, setAppointmentNotes] = useState('');
  const [walkInForm, setWalkInForm] = useState({ ...emptyWalkInPatient });
  const [existingPatientId, setExistingPatientId] = useState('');
  const [existingApptType, setExistingApptType] = useState('');
  const [existingUserId, setExistingUserId] = useState('');
  const [existingNotes, setExistingNotes] = useState('');
  const [editingVisit, setEditingVisit] = useState<any | null>(null);
  const [editForm, setEditForm] = useState({ ...emptyEditVisit });

  const canManage = ['ADMIN', 'CALL_CENTER', 'SALES', 'BANKO', 'DENTIST'].includes(user?.role || '');

  const { data: visits = [], isLoading } = useQuery({
    queryKey: ['visits', { status, channel }],
    queryFn: async () => {
      const res = await api.get('/visits', {
        params: {
          ...(status ? { status } : {}),
          ...(channel ? { channel } : {}),
        },
      });
      return res.data.data as any[];
    },
  });

  const todayStart = useMemo(() => startOfTodayIso(), []);
  const { data: appointments = [] } = useQuery({
    queryKey: ['appointments', { from: todayStart }],
    queryFn: async () =>
      (await api.get('/appointments', { params: { from: todayStart } })).data.data as any[],
  });

  const { data: staff = [] } = useQuery({
    queryKey: ['staff'],
    queryFn: async () => (await api.get('/users/staff')).data.data as any[],
  });

  const { data: campaigns = [] } = useQuery({
    queryKey: ['campaigns'],
    queryFn: async () => (await api.get('/campaigns')).data.data as any[],
  });

  const waitingAppointments = useMemo(
    () =>
      appointments.filter(
        (a) => !a.visit && a.status !== 'CANCELLED' && a.status !== 'NO_SHOW'
      ),
    [appointments]
  );

  const walkInStaffOptions = useMemo(
    () =>
      staff.filter((member: any) =>
        walkInForm.appointmentType === 'MEETING' ? member.role === 'SALES' : member.role === 'DENTIST'
      ),
    [staff, walkInForm.appointmentType]
  );

  const existingStaffOptions = useMemo(
    () =>
      staff.filter((member: any) =>
        existingApptType === 'MEETING' ? member.role === 'SALES' : member.role === 'DENTIST'
      ),
    [staff, existingApptType]
  );

  const summary = useMemo(() => {
    const todays = visits.filter((v) => isToday(v.visitDate)).length;
    const waiting = visits.filter((v) => v.status === 'WAITING').length;
    const active = visits.filter((v) => v.status === 'IN_PROGRESS').length;
    const completed = visits.filter((v) => v.status === 'COMPLETED').length;
    return { todays, waiting, active, completed };
  }, [visits]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['visits'] });
    queryClient.invalidateQueries({ queryKey: ['appointments'] });
    queryClient.invalidateQueries({ queryKey: ['patients'] });
    queryClient.invalidateQueries({ queryKey: ['patient'] });
    queryClient.invalidateQueries({ queryKey: ['leads'] });
    queryClient.invalidateQueries({ queryKey: ['lead-sources'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
  };

  const resetCreateForm = () => {
    setAppointmentId('');
    setAppointmentNotes('');
    setWalkInForm({ ...emptyWalkInPatient });
    setExistingPatientId('');
    setExistingApptType('');
    setExistingUserId('');
    setExistingNotes('');
  };

  const openCreate = (mode: CreateMode) => {
    resetCreateForm();
    setCreateMode(mode);
    setCreateOpen(true);
  };

  const closeCreate = () => {
    setCreateOpen(false);
    resetCreateForm();
  };

  const openEdit = (visit: any) => {
    setEditingVisit(visit);
    setEditForm({
      status: visit.status || 'WAITING',
      visitDate: toLocalInput(visit.visitDate),
      channel: visit.channel || 'Bilinmiyor',
      campaignId: visit.campaignId || '',
      notes: visit.notes || '',
    });
  };

  const createAppointmentVisitMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/visits', {
          appointmentId,
          notes: appointmentNotes.trim() || undefined,
        })
      ).data.data,
    onSuccess: (visit) => {
      invalidate();
      closeCreate();
      alert(`Geliş kaydı oluşturuldu. Protokol No: ${visit.protokolNo}`);
    },
    onError: (err) => alert(apiError(err)),
  });

  const walkInNewMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/visits/walk-in', {
          patient: {
            name: walkInForm.name.trim(),
            surname: walkInForm.surname.trim(),
            tc: walkInForm.tc.trim(),
            phone: walkInForm.phone.trim(),
            email: walkInForm.email.trim() || undefined,
            birthDate: walkInForm.birthDate ? `${walkInForm.birthDate}T00:00:00.000Z` : undefined,
            gender: walkInForm.gender || undefined,
            address: walkInForm.address.trim() || undefined,
          },
          appointmentType: walkInForm.appointmentType,
          userId: walkInForm.userId || null,
          notes: walkInForm.notes.trim() || undefined,
        })
      ).data.data,
    onSuccess: (visit) => {
      invalidate();
      closeCreate();
      const parts = [
        `Kapıdan gelen kaydı oluşturuldu.`,
        `Protokol No: ${visit.protokolNo}`,
        visit.patient?.hastaNo ? `Hasta No: ${visit.patient.hastaNo}` : '',
        visit.appointment?.randevuNo ? `Randevu No: ${visit.appointment.randevuNo}` : '',
      ].filter(Boolean);
      alert(parts.join('\n'));
    },
    onError: (err) => alert(apiError(err)),
  });

  const walkInExistingMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/visits/walk-in', {
          patientId: existingPatientId,
          createAppointment: Boolean(existingApptType),
          appointmentType: existingApptType || 'EXAMINATION',
          userId: existingApptType && existingUserId ? existingUserId : null,
          notes: existingNotes.trim() || undefined,
        })
      ).data.data,
    onSuccess: (visit) => {
      invalidate();
      closeCreate();
      const parts = [
        `Randevusuz geliş kaydı oluşturuldu.`,
        `Protokol No: ${visit.protokolNo}`,
        visit.appointment?.randevuNo ? `Randevu No: ${visit.appointment.randevuNo}` : '',
      ].filter(Boolean);
      alert(parts.join('\n'));
    },
    onError: (err) => alert(apiError(err)),
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, status: nextStatus }: { id: string; status: string }) => {
      await api.patch(`/visits/${id}/status`, { status: nextStatus });
    },
    onSuccess: invalidate,
    onError: (err) => alert(apiError(err)),
  });

  const updateVisitMutation = useMutation({
    mutationFn: async () => {
      if (!editingVisit) return;
      await api.patch(`/visits/${editingVisit.id}`, {
        status: editForm.status,
        visitDate: editForm.visitDate ? fromLocalInput(editForm.visitDate) : undefined,
        channel: editForm.channel,
        campaignId: editForm.campaignId || null,
        notes: editForm.notes.trim() || null,
      });
    },
    onSuccess: () => {
      invalidate();
      setEditingVisit(null);
      alert('Geliş kaydı güncellendi');
    },
    onError: (err) => alert(apiError(err)),
  });

  const canSubmitWalkInNew =
    walkInForm.name.trim().length >= 2 &&
    walkInForm.surname.trim().length >= 2 &&
    walkInForm.tc.trim().length >= 1 &&
    walkInForm.phone.trim().length >= 5;

  const isCreating =
    createAppointmentVisitMutation.isPending ||
    walkInNewMutation.isPending ||
    walkInExistingMutation.isPending;

  const handleCreateSubmit = () => {
    if (createMode === 'appointment') {
      createAppointmentVisitMutation.mutate();
    } else if (createMode === 'walkin_new') {
      walkInNewMutation.mutate();
    } else {
      walkInExistingMutation.mutate();
    }
  };

  const createSubmitDisabled =
    isCreating ||
    (createMode === 'appointment'
      ? !appointmentId
      : createMode === 'walkin_new'
        ? !canSubmitWalkInNew
        : !existingPatientId);

  const editChannelOptions = Array.from(
    new Set([...SOURCES, editForm.channel, 'Bilinmiyor'].filter(Boolean))
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Geliş Kayıtları"
        subtitle="Kliniğe gelen her hasta veya lead için protokol numarası üretilir; randevusuz ve kapıdan gelen hastalar tek ekrandan kaydedilir"
        action={
          canManage ? (
            <div className="flex flex-wrap gap-2">
              <Button variant="success" onClick={() => openCreate('walkin_new')}>
                + Kapıdan Gelen
              </Button>
              <Button onClick={() => openCreate('appointment')}>+ Geliş Kaydı Al</Button>
            </div>
          ) : undefined
        }
      />

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <StatCard label="Bugünkü Geliş" value={summary.todays} tone="blue" />
        <StatCard label="Bekleyen" value={summary.waiting} tone="amber" />
        <StatCard label="İşlemde" value={summary.active} tone="violet" />
        <StatCard label="Tamamlanan" value={summary.completed} tone="green" />
      </div>

      <Card className="p-4 flex flex-wrap gap-3">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="max-w-[180px]">
          <option value="">Tüm Durumlar</option>
          {Object.entries(VISIT_STATUS_LABEL).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
        <Select value={channel} onChange={(e) => setChannel(e.target.value)} className="max-w-[180px]">
          <option value="">Tüm Kanallar</option>
          {SOURCES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
          <option value="Bilinmiyor">Bilinmiyor</option>
        </Select>
      </Card>

      <Card>
        {isLoading ? (
          <LoadingText />
        ) : visits.length === 0 ? (
          <Empty
            title="Geliş kaydı bulunamadı"
            hint="Randevulardan 'Geliş Al' ile veya '+ Kapıdan Gelen' ile kayıt oluşturabilirsiniz."
          />
        ) : (
          <Table
            head={['Protokol No', 'Hasta / Lead', 'Randevu', 'Kanal', 'Geliş Tarihi', 'Durum', 'İşlem']}
          >
            {visits.map((visit: any) => {
              const person = visit.patient || visit.lead;
              return (
                <tr key={visit.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-700">
                    {visit.protokolNo}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-semibold text-slate-900">
                      {person?.name} {person?.surname || ''}
                    </p>
                    <p className="text-xs text-slate-400">
                      {visit.patient ? visit.patient.hastaNo : 'Lead · hasta kaydı yok'} · {person?.phone}
                    </p>
                    {visit.notes && (
                      <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{visit.notes}</p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {visit.appointment ? (
                      <>
                        <p className="font-mono text-xs text-slate-500">{visit.appointment.randevuNo}</p>
                        <p className="text-xs text-slate-500">
                          {APPT_TYPE_LABEL[visit.appointment.type]} · {dateTime(visit.appointment.appointmentDate)}
                        </p>
                        {visit.appointment.user?.name && (
                          <p className="text-xs text-slate-400">{visit.appointment.user.name}</p>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-slate-400">Randevusuz</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-slate-700">{visit.channel || 'Bilinmiyor'}</p>
                    <p className="text-xs text-slate-400">{visit.campaign?.name || '-'}</p>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">{dateTime(visit.visitDate)}</td>
                  <td className="px-4 py-3">
                    <Badge tone={statusTone(visit.status)}>{VISIT_STATUS_LABEL[visit.status]}</Badge>
                  </td>
                  <td className="px-4 py-3">
                    {canManage && (
                      <div className="flex items-center justify-end gap-2">
                        {visit.status === 'WAITING' && (
                          <Button
                            size="sm"
                            onClick={() => statusMutation.mutate({ id: visit.id, status: 'IN_PROGRESS' })}
                          >
                            İşleme Al
                          </Button>
                        )}
                        {visit.status === 'IN_PROGRESS' && (
                          <Button
                            size="sm"
                            variant="success"
                            onClick={() => statusMutation.mutate({ id: visit.id, status: 'COMPLETED' })}
                          >
                            Tamamla
                          </Button>
                        )}
                        <Button size="sm" variant="secondary" onClick={() => openEdit(visit)}>
                          Düzenle
                        </Button>
                        <Select
                          value={visit.status}
                          onChange={(e) => statusMutation.mutate({ id: visit.id, status: e.target.value })}
                          className="text-xs py-1 max-w-[130px]"
                        >
                          {Object.entries(VISIT_STATUS_LABEL).map(([key, label]) => (
                            <option key={key} value={key}>
                              {label}
                            </option>
                          ))}
                        </Select>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Modal
        open={createOpen}
        onClose={closeCreate}
        title={
          createMode === 'walkin_new'
            ? 'Kapıdan Gelen Hasta — Hızlı Geliş Aç'
            : createMode === 'walkin_existing'
              ? 'Kayıtlı Hasta — Randevusuz Geliş Aç'
              : 'Geliş Kaydı Al'
        }
        wide
        footer={
          <>
            <Button variant="secondary" onClick={closeCreate}>
              Vazgeç
            </Button>
            <Button onClick={handleCreateSubmit} disabled={createSubmitDisabled}>
              {isCreating
                ? 'Kaydediliyor...'
                : createMode === 'walkin_new'
                  ? 'Hasta, Lead, Randevu ve Geliş Oluştur'
                  : 'Geliş Kaydı Oluştur'}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setCreateMode('appointment')}
            className={`rounded-lg border px-3 py-2 text-sm font-semibold transition ${
              createMode === 'appointment'
                ? 'border-blue-500 bg-blue-50 text-blue-700'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}
          >
            Randevulu Geliş
          </button>
          <button
            type="button"
            onClick={() => setCreateMode('walkin_new')}
            className={`rounded-lg border px-3 py-2 text-sm font-semibold transition ${
              createMode === 'walkin_new'
                ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}
          >
            Kapıdan Gelen (Yeni Hasta)
          </button>
          <button
            type="button"
            onClick={() => setCreateMode('walkin_existing')}
            className={`rounded-lg border px-3 py-2 text-sm font-semibold transition ${
              createMode === 'walkin_existing'
                ? 'border-violet-500 bg-violet-50 text-violet-700'
                : 'border-slate-300 text-slate-600 hover:bg-slate-50'
            }`}
          >
            Kayıtlı Hasta (Randevusuz)
          </button>
        </div>

        {createMode === 'appointment' && (
          <div className="space-y-4">
            <Field
              label="Randevu *"
              hint="Bugünkü ve yaklaşan, henüz geliş kaydı açılmamış randevular listelenir."
            >
              <Select value={appointmentId} onChange={(e) => setAppointmentId(e.target.value)}>
                <option value="">Randevu seçin</option>
                {waitingAppointments.map((a: any) => (
                  <option key={a.id} value={a.id}>
                    {a.randevuNo} ·{' '}
                    {a.patient ? `${a.patient.name} ${a.patient.surname}` : `Lead: ${a.lead?.name}`} ·{' '}
                    {dateTime(a.appointmentDate)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Not">
              <Textarea
                rows={2}
                value={appointmentNotes}
                onChange={(e) => setAppointmentNotes(e.target.value)}
                placeholder="Gelişle ilgili isteğe bağlı not"
              />
            </Field>
            <p className="text-xs text-slate-400">
              Protokol numarası P-YIL-00000 formatında üretilir; hasta veya lead numarasıyla ilişkilendirilir.
            </p>
          </div>
        )}

        {createMode === 'walkin_new' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
              Tek ekrandan kayıt yapılır: <strong>Hasta Kaydı</strong>, <strong>Lead (&quot;Kapıdan Gelen&quot;)</strong>,{' '}
              <strong>Muayene / Görüşme Randevusu</strong> ve <strong>Geliş Protokolü</strong> otomatik oluşturulur.
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Ad *">
                <Input
                  value={walkInForm.name}
                  onChange={(e) => setWalkInForm({ ...walkInForm, name: e.target.value })}
                />
              </Field>
              <Field label="Soyad *">
                <Input
                  value={walkInForm.surname}
                  onChange={(e) => setWalkInForm({ ...walkInForm, surname: e.target.value })}
                />
              </Field>
              <Field label="TC Kimlik No *">
                <Input
                  value={walkInForm.tc}
                  onChange={(e) => setWalkInForm({ ...walkInForm, tc: e.target.value })}
                  maxLength={11}
                />
              </Field>
              <Field label="Telefon *">
                <Input
                  value={walkInForm.phone}
                  onChange={(e) => setWalkInForm({ ...walkInForm, phone: e.target.value })}
                />
              </Field>
              <Field label="E-posta">
                <Input
                  type="email"
                  value={walkInForm.email}
                  onChange={(e) => setWalkInForm({ ...walkInForm, email: e.target.value })}
                />
              </Field>
              <Field label="Doğum Tarihi">
                <Input
                  type="date"
                  value={walkInForm.birthDate}
                  onChange={(e) => setWalkInForm({ ...walkInForm, birthDate: e.target.value })}
                />
              </Field>
              <Field label="Cinsiyet">
                <Select
                  value={walkInForm.gender}
                  onChange={(e) => setWalkInForm({ ...walkInForm, gender: e.target.value })}
                >
                  <option value="">Seçiniz</option>
                  <option value="Kadın">Kadın</option>
                  <option value="Erkek">Erkek</option>
                </Select>
              </Field>
              <Field label="Adres">
                <Input
                  value={walkInForm.address}
                  onChange={(e) => setWalkInForm({ ...walkInForm, address: e.target.value })}
                />
              </Field>
              <Field label="Randevu Türü *">
                <Select
                  value={walkInForm.appointmentType}
                  onChange={(e) =>
                    setWalkInForm({
                      ...walkInForm,
                      appointmentType: e.target.value as 'EXAMINATION' | 'MEETING',
                      userId: '',
                    })
                  }
                >
                  <option value="EXAMINATION">Muayene</option>
                  <option value="MEETING">Görüşme</option>
                </Select>
              </Field>
              <Field
                label="Personel"
                hint={
                  walkInForm.appointmentType === 'MEETING'
                    ? 'Görüşme randevuları sağlık danışmanı / satış personeline atanır.'
                    : 'Muayene randevuları doktora atanır.'
                }
              >
                <Select
                  value={walkInForm.userId}
                  onChange={(e) => setWalkInForm({ ...walkInForm, userId: e.target.value })}
                >
                  <option value="">Atanmadı</option>
                  {walkInStaffOptions.map((member: any) => (
                    <option key={member.id} value={member.id}>
                      {member.name} ({ROLE_LABEL[member.role] || member.role})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Not" className="md:col-span-2">
                <Textarea
                  rows={2}
                  value={walkInForm.notes}
                  onChange={(e) => setWalkInForm({ ...walkInForm, notes: e.target.value })}
                  placeholder="Şikayet, yönlendirme veya karşılama notu"
                />
              </Field>
            </div>
          </div>
        )}

        {createMode === 'walkin_existing' && (
          <div className="space-y-4">
            <Field label="Kayıtlı Hasta *" hint="Ad, telefon, TC veya hasta no ile arayın.">
              <PatientPicker
                value={existingPatientId}
                onChange={setExistingPatientId}
                allowCreate={false}
              />
            </Field>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Randevu Seçeneği">
                <Select
                  value={existingApptType}
                  onChange={(e) => {
                    setExistingApptType(e.target.value);
                    setExistingUserId('');
                  }}
                >
                  <option value="">Randevusuz (Doğrudan Geliş)</option>
                  <option value="EXAMINATION">Otomatik Muayene Randevusu Aç</option>
                  <option value="MEETING">Otomatik Görüşme Randevusu Aç</option>
                  <option value="TREATMENT">Otomatik Tedavi Randevusu Aç</option>
                </Select>
              </Field>
              {existingApptType && (
                <Field
                  label="Personel"
                  hint={
                    existingApptType === 'MEETING'
                      ? 'Görüşme randevuları sağlık danışmanı / satış personeline atanır.'
                      : 'Muayene ve tedavi randevuları doktora atanır.'
                  }
                >
                  <Select
                    value={existingUserId}
                    onChange={(e) => setExistingUserId(e.target.value)}
                  >
                    <option value="">Atanmadı</option>
                    {existingStaffOptions.map((member: any) => (
                      <option key={member.id} value={member.id}>
                        {member.name} ({ROLE_LABEL[member.role] || member.role})
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
            </div>
            <Field label="Not">
              <Textarea
                rows={2}
                value={existingNotes}
                onChange={(e) => setExistingNotes(e.target.value)}
                placeholder="Gelişle ilgili isteğe bağlı not"
              />
            </Field>
          </div>
        )}
      </Modal>

      <Modal
        open={!!editingVisit}
        onClose={() => setEditingVisit(null)}
        title={`Geliş Kaydını Düzenle - ${editingVisit?.protokolNo || ''}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingVisit(null)}>
              Vazgeç
            </Button>
            <Button
              onClick={() => updateVisitMutation.mutate()}
              disabled={updateVisitMutation.isPending}
            >
              {updateVisitMutation.isPending ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
            </Button>
          </>
        }
      >
        {editingVisit && (
          <div className="space-y-4">
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">
              <p className="font-semibold">
                {(editingVisit.patient || editingVisit.lead)?.name}{' '}
                {editingVisit.patient?.surname || ''}
              </p>
              <p className="text-xs text-slate-500">
                {editingVisit.patient ? editingVisit.patient.hastaNo : 'Lead'} ·{' '}
                {editingVisit.appointment?.randevuNo || 'Randevusuz'}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field label="Durum">
                <Select
                  value={editForm.status}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                >
                  {Object.entries(VISIT_STATUS_LABEL).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Geliş Tarihi">
                <Input
                  type="datetime-local"
                  value={editForm.visitDate}
                  onChange={(e) => setEditForm({ ...editForm, visitDate: e.target.value })}
                />
              </Field>
              <Field label="Kanal">
                <Select
                  value={editForm.channel}
                  onChange={(e) => setEditForm({ ...editForm, channel: e.target.value })}
                >
                  {editChannelOptions.map((item) => (
                    <option key={item} value={item}>
                      {item}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Kampanya">
                <Select
                  value={editForm.campaignId}
                  onChange={(e) => setEditForm({ ...editForm, campaignId: e.target.value })}
                >
                  <option value="">Kampanyasız</option>
                  {campaigns.map((c: any) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            <Field label="Not">
              <Textarea
                rows={3}
                value={editForm.notes}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
              />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
};
