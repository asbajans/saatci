import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useAppStore } from '../../store/appStore';
import { PatientPicker } from '../../components/PatientPicker';
import {
  CatalogServiceOption,
  TreatmentDentalChart,
  buildTreatmentColorSummary,
  getItemColorKey,
  parseToothNumbers,
} from '../../components/TreatmentDentalChart';
import {
  TreatmentVisualType,
  VisualTreatmentMiniIcon,
  detectTreatmentVisualType,
} from '../../lib/dentalVisuals';
import {
  PrintableTreatmentPlan,
  TreatmentPlanPrintView,
} from '../../components/TreatmentPlanPrintView';
import { WhatsAppSendModal, type WhatsAppSendTarget } from '../../components/WhatsAppSendModal';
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
  SearchSelect,
  Select,
  Table,
  Textarea,
} from '../../components/ui';
import {
  INVOICE_STATUS_LABEL,
  PLAN_STATUS_LABEL,
  apiError,
  dateOnly,
  money,
  statusTone,
} from '../../lib/format';

type ItemForm = {
  toothNo: string;
  serviceId: string;
  tariffItemId: string;
  code: string;
  treatment: string;
  price: string;
  quantity: number;
  vatRate: string;
  visualType?: string;
};

const newItem = (): ItemForm => ({
  toothNo: '',
  serviceId: '',
  tariffItemId: '',
  code: '',
  treatment: '',
  price: '',
  quantity: 1,
  vatRate: '',
  visualType: '',
});

const isEmptyItem = (item: ItemForm) =>
  !item.toothNo.trim() && !item.serviceId && !item.treatment.trim() && item.price === '';

function savedPlanToPrintable(plan: any): PrintableTreatmentPlan {
  const items = (plan.items || []).map((item: any) => ({
    stepOrder: item.stepOrder,
    toothNo: item.toothNo,
    serviceId: item.serviceId,
    code: item.code,
    treatment: item.treatment,
    price: item.price,
    quantity: item.quantity || 1,
    vatRate: item.vatRate,
    discount: item.discount,
    isCompleted: Boolean(item.isCompleted),
    completedAt: item.completedAt || null,
    visualType: item.service?.visualType || null,
    service: item.service || null,
  }));
  return {
    id: plan.id,
    status: plan.status || 'DRAFT',
    createdAt: plan.createdAt,
    approvedAt: plan.approvedAt,
    patient: plan.patient || null,
    doctorName: plan.doctor?.name || undefined,
    createdByName: plan.createdBy?.name || undefined,
    tariffName: plan.tariff ? `${plan.tariff.year} · ${plan.tariff.name}` : undefined,
    channel: plan.channel || undefined,
    campaignName: plan.campaign?.name || undefined,
    items,
    discount: Number(plan.discount) || 0,
    totalPrice: Number(plan.totalPrice) || 0,
    paymentNote: plan.paymentPlan?.note || undefined,
    notes: plan.notes || undefined,
  };
}

export const TreatmentPage: React.FC = () => {
  const { user } = useAppStore();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);
  const [editingPlan, setEditingPlan] = useState<any | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [printState, setPrintState] = useState<{
    plan: PrintableTreatmentPlan;
    mode: 'presentation' | 'print';
  } | null>(null);
  const [patientId, setPatientId] = useState('');
  const [doctorId, setDoctorId] = useState('');
  const [tariffId, setTariffId] = useState('');
  const [items, setItems] = useState<ItemForm[]>([]);
  const [discount, setDiscount] = useState('');
  const [paymentNote, setPaymentNote] = useState('');
  const [planNotes, setPlanNotes] = useState('');
  const [doctorFilter, setDoctorFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [itemFilter, setItemFilter] = useState<'all' | 'remaining' | 'completed'>('all');
  const [waTarget, setWaTarget] = useState<WhatsAppSendTarget | null>(null);

  const canManage = ['ADMIN', 'SALES', 'DENTIST', 'BANKO'].includes(user?.role || '');

  const { data: plans = [], isLoading } = useQuery({
    queryKey: ['treatment-plans', { doctorFilter, statusFilter }],
    queryFn: async () =>
      (
        await api.get('/treatment', {
          params: {
            ...(doctorFilter ? { doctorId: doctorFilter } : {}),
            ...(statusFilter ? { status: statusFilter } : {}),
          },
        })
      ).data.data as any[],
  });

  const { data: services = [] } = useQuery({
    queryKey: ['catalog-services'],
    queryFn: async () => (await api.get('/catalog/services')).data.data as any[],
  });

  const { data: patients = [] } = useQuery({
    queryKey: ['patients'],
    queryFn: async () => (await api.get('/patients')).data.data as any[],
  });

  const serviceOptions = useMemo(
    () => [
      { value: '', label: 'Hizmet Seçin' },
      ...(services || []).map((s: any) => ({
        value: s.id,
        label: `${s.category} - ${s.name} (${String(s.price)})`,
      })),
    ],
    [services]
  );

  const { data: doctors = [] } = useQuery({
    queryKey: ['catalog-dentists'],
    queryFn: async () => (await api.get('/catalog/dentists')).data.data as any[],
  });

  const { data: tariffs = [] } = useQuery({
    queryKey: ['catalog-tariffs'],
    queryFn: async () => (await api.get('/catalog/tariffs')).data.data as any[],
  });

  const { data: detail } = useQuery({
    queryKey: ['treatment-plan', detailId],
    enabled: !!detailId,
    queryFn: async () => (await api.get(`/treatment/${detailId}`)).data.data as any,
  });

  const validItems = useMemo(
    () => items.filter((item) => item.treatment.trim() && item.price !== ''),
    [items]
  );

  const editorColorSummary = useMemo(() => buildTreatmentColorSummary(items), [items]);
  const detailColorSummary = useMemo(
    () => buildTreatmentColorSummary(detail?.items || []),
    [detail?.items]
  );

  const subtotal = useMemo(
    () => validItems.reduce((acc, item) => acc + (Number(item.price) || 0) * item.quantity, 0),
    [validItems]
  );

  const total = useMemo(
    () => Math.max(0, subtotal - (Number(discount) || 0)),
    [subtotal, discount]
  );

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['treatment-plans'] });
    queryClient.invalidateQueries({ queryKey: ['treatment-plan'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    queryClient.invalidateQueries({ queryKey: ['patient'] });
  };

  const resetForm = () => {
    setPatientId('');
    setDoctorId('');
    setTariffId('');
    setItems([]);
    setDiscount('');
    setPaymentNote('');
    setPlanNotes('');
    setEditingPlan(null);
  };

  const closeForm = () => {
    setCreateOpen(false);
    resetForm();
  };

  const openCreate = () => {
    resetForm();
    setCreateOpen(true);
  };

  useEffect(() => {
    const patientIdParam = searchParams.get('patientId');
    if (!patientIdParam) return;
    resetForm();
    setPatientId(patientIdParam);
    setCreateOpen(true);
    setSearchParams({}, { replace: true });
  }, [searchParams, setSearchParams]);

  const openEdit = (plan: any) => {
    setEditingPlan(plan);
    setPatientId(plan.patientId);
    setDoctorId(plan.doctorId || '');
    setTariffId(plan.tariffId || '');
    setDiscount(plan.discount !== null && plan.discount !== undefined ? String(plan.discount) : '');
    setPaymentNote(plan.paymentPlan?.note || '');
    setPlanNotes(plan.notes || '');
    const nextItems = (plan.items || []).map((item: any) => ({
      toothNo: item.toothNo || '',
      serviceId: item.serviceId || '',
      tariffItemId: item.tariffItemId || '',
      code: item.code || '',
      treatment: item.treatment || '',
      price: String(item.price ?? ''),
      quantity: item.quantity || 1,
      vatRate: item.vatRate !== null && item.vatRate !== undefined ? String(item.vatRate) : '',
      visualType: item.service?.visualType || '',
    }));
    setItems(nextItems);
    setCreateOpen(true);
  };

  const buildPayloadItems = () =>
    validItems.map((item, index) => ({
      toothNo: item.toothNo.trim() || undefined,
      serviceId: item.serviceId || undefined,
      tariffItemId: item.tariffItemId || undefined,
      code: item.code || undefined,
      treatment: item.treatment.trim(),
      price: String(item.price),
      quantity: item.quantity,
      vatRate: item.vatRate !== '' ? Number(item.vatRate) : undefined,
      stepOrder: index + 1,
    }));

  const buildItemFromService = (toothNo: string, service: CatalogServiceOption): ItemForm => ({
    toothNo,
    serviceId: service.id,
    tariffItemId: service.tariffItemId || '',
    code: service.code || '',
    treatment: `${service.category} - ${service.name}`,
    price: String(service.price ?? ''),
    quantity: 1,
    vatRate: service.vatRate !== null && service.vatRate !== undefined ? String(service.vatRate) : '',
    visualType: service.visualType || '',
  });

  const handleAddServiceForTooth = (toothNo: string, service: CatalogServiceOption) => {
    const nextEntry = buildItemFromService(toothNo, service);
    setItems((prev) => {
      if (prev.length === 1 && isEmptyItem(prev[0])) {
        return [nextEntry];
      }
      return [...prev, nextEntry];
    });
  };

  const handleAddServiceForTeeth = (toothNos: string[], service: CatalogServiceOption) => {
    if (toothNos.length === 0) return;
    setItems((prev) => {
      const base = prev.length === 1 && isEmptyItem(prev[0]) ? [] : prev;
      const existingKeys = new Set(
        base.map((i) => `${i.toothNo.trim()}::${i.serviceId || i.treatment.trim().toLowerCase()}`)
      );
      const additions: ItemForm[] = [];
      toothNos.forEach((toothNo) => {
        const key = `${toothNo}::${service.id}`;
        if (!existingKeys.has(key)) {
          additions.push(buildItemFromService(toothNo, service));
          existingKeys.add(key);
        }
      });
      return additions.length > 0 ? [...base, ...additions] : base;
    });
  };

  const handleAddCustomForTooth = (toothNo: string, treatment: string, price: string) => {
    const nextEntry: ItemForm = {
      toothNo,
      serviceId: '',
      tariffItemId: '',
      code: '',
      treatment,
      price,
      quantity: 1,
      vatRate: '',
      visualType: '',
    };
    setItems((prev) => {
      if (prev.length === 1 && isEmptyItem(prev[0])) {
        return [nextEntry];
      }
      return [...prev, nextEntry];
    });
  };

  const handleAddCustomForTeeth = (
    toothNos: string[],
    treatment: string,
    price: string,
    visualType?: TreatmentVisualType
  ) => {
    if (toothNos.length === 0) return;
    setItems((prev) => {
      const base = prev.length === 1 && isEmptyItem(prev[0]) ? [] : prev;
      const additions: ItemForm[] = toothNos.map((toothNo) => ({
        toothNo,
        serviceId: '',
        tariffItemId: '',
        code: '',
        treatment,
        price,
        quantity: 1,
        vatRate: '',
        visualType: visualType || '',
      }));
      return [...base, ...additions];
    });
  };

  const handleRemoveItem = (index: number) => {
    setItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleRemoveItemFromTooth = (index: number, toothNo: string) => {
    setItems((prev) => {
      const target = prev[index];
      if (!target) return prev;
      const parsed = parseToothNumbers(target.toothNo);
      if (parsed.length <= 1) {
        return prev.filter((_, i) => i !== index);
      }
      const remaining = parsed.filter((t) => t !== toothNo);
      const next = [...prev];
      next[index] = { ...target, toothNo: remaining.join(', ') };
      return next;
    });
  };

  const toggleFavoriteMutation = useMutation({
    mutationFn: async (service: CatalogServiceOption) =>
      (
        await api.patch(`/catalog/services/${service.id}/favorite`, {
          isFavorite: !service.isFavorite,
        })
      ).data.data,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['catalog-services'] });
      queryClient.invalidateQueries({ queryKey: ['services'] });
    },
    onError: (err) => alert(apiError(err)),
  });

  const buildCurrentPrintable = (): PrintableTreatmentPlan => {
    const patientObj =
      editingPlan?.patient ||
      patients.find((p: any) => p.id === patientId) ||
      null;
    const doctorObj = doctors.find((d: any) => d.id === doctorId);
    const tariffObj = tariffs.find((t: any) => t.id === tariffId);
    return {
      id: editingPlan?.id,
      status: editingPlan?.status || 'DRAFT',
      createdAt: editingPlan?.createdAt || new Date().toISOString(),
      approvedAt: editingPlan?.approvedAt || null,
      patient: patientObj,
      doctorName: doctorObj?.name || editingPlan?.doctor?.name || undefined,
      createdByName: editingPlan?.createdBy?.name || user?.name || undefined,
      tariffName: tariffObj
        ? `${tariffObj.year} · ${tariffObj.name}`
        : editingPlan?.tariff
          ? `${editingPlan.tariff.year} · ${editingPlan.tariff.name}`
          : undefined,
      channel: editingPlan?.channel || undefined,
      campaignName: editingPlan?.campaign?.name || undefined,
      items: validItems.map((item, idx) => ({
        stepOrder: idx + 1,
        toothNo: item.toothNo || null,
        serviceId: item.serviceId || null,
        code: item.code || null,
        treatment: item.treatment,
        price: item.price,
        quantity: item.quantity,
        vatRate: item.vatRate || null,
        visualType: item.visualType || null,
      })),
      discount: Number(discount) || 0,
      totalPrice: total,
      paymentNote: paymentNote.trim() || undefined,
      notes: planNotes.trim() || undefined,
    };
  };

  const createMutation = useMutation({
    mutationFn: async () =>
      (
        await api.post('/treatment', {
          patientId,
          doctorId: doctorId || undefined,
          tariffId: tariffId || undefined,
          totalPrice: String(total),
          discount: String(Number(discount) || 0),
          notes: planNotes.trim() || undefined,
          paymentPlan: paymentNote ? { note: paymentNote } : undefined,
          items: buildPayloadItems(),
        })
      ).data.data as any,
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err) => alert(apiError(err)),
  });

  const updateMutation = useMutation({
    mutationFn: async () => {
      if (!editingPlan) return null;
      return (
        await api.patch(`/treatment/${editingPlan.id}`, {
          doctorId: doctorId || undefined,
          tariffId: tariffId || undefined,
          totalPrice: String(total),
          discount: String(Number(discount) || 0),
          notes: planNotes.trim() || null,
          paymentPlan: paymentNote ? { note: paymentNote } : undefined,
          items: buildPayloadItems(),
        })
      ).data.data as any;
    },
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (err) => alert(apiError(err)),
  });

  const handleSaveAndPrint = async () => {
    try {
      const saved = editingPlan
        ? await updateMutation.mutateAsync()
        : await createMutation.mutateAsync();
      if (saved) {
        setPrintState({ plan: savedPlanToPrintable(saved), mode: 'print' });
      }
    } catch {
      // onError already displays the error
    }
  };

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/treatment/${id}`);
    },
    onSuccess: (_data, id) => {
      invalidate();
      if (detailId === id) setDetailId(null);
      if (editingPlan?.id === id) closeForm();
    },
    onError: (err) => alert(apiError(err)),
  });

  const approveMutation = useMutation({
    mutationFn: async (id: string) => {
      await api.patch(`/treatment/${id}/approve`);
    },
    onSuccess: invalidate,
    onError: (err) => alert(apiError(err)),
  });

  const statusMutation = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      await api.patch(`/treatment/${id}/status`, { status });
    },
    onSuccess: invalidate,
    onError: (err) => alert(apiError(err)),
  });

  const toggleItemMutation = useMutation({
    mutationFn: async ({ planId, itemId, isCompleted }: { planId: string; itemId: string; isCompleted: boolean }) => {
      return (await api.patch(`/treatment/${planId}/items/${itemId}/toggle`, { isCompleted })).data.data;
    },
    onSuccess: invalidate,
    onError: (err) => alert(apiError(err)),
  });

  const saveDisabled =
    !patientId ||
    !doctorId ||
    validItems.length === 0 ||
    createMutation.isPending ||
    updateMutation.isPending;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Tedavi Planları"
        subtitle="Diş şeması üzerinden hizmet seçimi, renkli planlama, onay ve yazıcı çıktısı"
        action={canManage ? <Button onClick={openCreate}>+ Yeni Tedavi Planı</Button> : undefined}
      />

      <Card className="p-4 flex flex-wrap gap-3">
        <Select value={doctorFilter} onChange={(e) => setDoctorFilter(e.target.value)} className="max-w-[220px]">
          <option value="">Tüm Doktorlar</option>
          {doctors.map((d: any) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
        <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="max-w-[180px]">
          <option value="">Tüm Durumlar</option>
          {Object.entries(PLAN_STATUS_LABEL).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </Select>
      </Card>

      <Card>
        {isLoading ? (
          <LoadingText />
        ) : plans.length === 0 ? (
          <Empty title="Tedavi planı bulunamadı" />
        ) : (
          <Table head={['Hasta', 'Doktor', 'Kanal', 'Satışı Yapan', 'Durum', 'İlerleme', 'Toplam', 'Tarih', 'İşlem']}>
            {plans.map((plan: any) => {
              const pItems = plan.items || [];
              const pDone = pItems.filter((i: any) => i.isCompleted).length;
              const pPct = pItems.length ? Math.round((pDone / pItems.length) * 100) : 0;
              return (
              <tr key={plan.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <button className="text-left" onClick={() => setDetailId(plan.id)}>
                    <p className="font-semibold text-slate-900">
                      {plan.patient?.name} {plan.patient?.surname}
                    </p>
                    <p className="text-xs text-slate-400">{plan.patient?.hastaNo}</p>
                  </button>
                </td>
                <td className="px-4 py-3 text-slate-700">{plan.doctor?.name || '-'}</td>
                <td className="px-4 py-3">
                  <p className="text-slate-700">{plan.channel || 'Bilinmiyor'}</p>
                  <p className="text-xs text-slate-400">{plan.campaign?.name || '-'}</p>
                </td>
                <td className="px-4 py-3 text-slate-600">{plan.createdBy?.name || '-'}</td>
                <td className="px-4 py-3">
                  <Badge tone={statusTone(plan.status)}>{PLAN_STATUS_LABEL[plan.status]}</Badge>
                </td>
                <td className="px-4 py-3 min-w-[110px]">
                  <div className="flex items-center justify-between text-[11px] font-medium text-slate-600">
                    <span>{pDone} / {pItems.length}</span>
                    <span>%{pPct}</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pPct}%` }} />
                  </div>
                </td>
                <td className="px-4 py-3 font-semibold">{money(plan.totalPrice)}</td>
                <td className="px-4 py-3 text-slate-500">{dateOnly(plan.createdAt)}</td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {canManage && plan.status === 'DRAFT' && (
                      <>
                        <Button size="sm" variant="success" onClick={() => approveMutation.mutate(plan.id)}>
                          Onayla
                        </Button>
                        <Button size="sm" variant="secondary" onClick={() => openEdit(plan)}>
                          Düzenle
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => {
                            if (confirm('Bu taslak planı silmek istediğinize emin misiniz?')) {
                              deleteMutation.mutate(plan.id);
                            }
                          }}
                          disabled={deleteMutation.isPending}
                        >
                          Sil
                        </Button>
                      </>
                    )}
                    {canManage && (
                      <Select
                        value={plan.status}
                        onChange={(e) => statusMutation.mutate({ id: plan.id, status: e.target.value })}
                        className="text-xs py-1 max-w-[150px]"
                      >
                        {Object.entries(PLAN_STATUS_LABEL).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </Select>
                    )}
                    <Button
                      size="sm"
                      variant="success"
                      onClick={() =>
                        setWaTarget({
                          kind: 'plan',
                          id: plan.id,
                          label: `${plan.patient?.name || ''} ${plan.patient?.surname || ''}`.trim(),
                        })
                      }
                    >
                      WhatsApp
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setPrintState({ plan: savedPlanToPrintable(plan), mode: 'presentation' })
                      }
                    >
                      Hasta Sunumu
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        setPrintState({ plan: savedPlanToPrintable(plan), mode: 'print' })
                      }
                    >
                      Yazdır
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => setDetailId(plan.id)}>
                      Detay
                    </Button>
                  </div>
                </td>
              </tr>
              );
            })}
          </Table>
        )}
      </Card>

      <Modal
        open={createOpen}
        onClose={closeForm}
        title={editingPlan ? 'Tedavi Planını Düzenle' : 'Yeni Tedavi Planı'}
        extraWide
        footer={
          <div className="flex flex-wrap items-center justify-end gap-2 w-full">
            <Button variant="secondary" onClick={closeForm}>
              Vazgeç
            </Button>
            <Button
              variant="secondary"
              disabled={validItems.length === 0}
              onClick={() =>
                setPrintState({ plan: buildCurrentPrintable(), mode: 'presentation' })
              }
            >
              Hasta Sunumu
            </Button>
            <Button
              variant="secondary"
              disabled={validItems.length === 0}
              onClick={() =>
                setPrintState({ plan: buildCurrentPrintable(), mode: 'print' })
              }
            >
              Yazdır / Önizle
            </Button>
            <Button
              onClick={() => (editingPlan ? updateMutation.mutate() : createMutation.mutate())}
              disabled={saveDisabled}
            >
              {editingPlan
                ? updateMutation.isPending
                  ? 'Güncelleniyor...'
                  : 'Değişiklikleri Kaydet'
                : createMutation.isPending
                  ? 'Kaydediliyor...'
                  : 'Planı Kaydet'}
            </Button>
            <Button
              variant="success"
              onClick={handleSaveAndPrint}
              disabled={saveDisabled}
            >
              {createMutation.isPending || updateMutation.isPending
                ? 'Kaydediliyor...'
                : 'Kaydet ve Yazdır'}
            </Button>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {editingPlan ? (
            <Field label="Hasta">
              <Input
                readOnly
                value={`${editingPlan.patient?.name || ''} ${editingPlan.patient?.surname || ''}${
                  editingPlan.patient?.hastaNo ? ` · ${editingPlan.patient.hastaNo}` : ''
                }`}
              />
            </Field>
          ) : (
            <Field
              label="Hasta *"
              hint="Ad, telefon veya TC ile arayın. Kayıtlı değilse aynı ekrandan yeni hasta oluşturabilirsiniz."
            >
              <PatientPicker value={patientId} onChange={setPatientId} />
            </Field>
          )}
          <Field label="Doktor *">
            <Select value={doctorId} onChange={(e) => setDoctorId(e.target.value)}>
              <option value="">Doktor seçin</option>
              {doctors.map((d: any) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Tarife" hint="TDB tarifesinden aktarılan hizmetler bu tarifeye bağlanır.">
            <Select value={tariffId} onChange={(e) => setTariffId(e.target.value)}>
              <option value="">Tarife seçin</option>
              {tariffs.map((t: any) => (
                <option key={t.id} value={t.id}>
                  {t.year} · {t.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {/* Interactive Graphic Dental Chart */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-3 sm:p-4">
          <TreatmentDentalChart
            items={items}
            services={services}
            onAddServiceForTooth={handleAddServiceForTooth}
            onAddServiceForTeeth={handleAddServiceForTeeth}
            onAddCustomForTooth={handleAddCustomForTooth}
            onAddCustomForTeeth={handleAddCustomForTeeth}
            onRemoveItem={handleRemoveItem}
            onRemoveItemFromTooth={handleRemoveItemFromTooth}
            onToggleFavorite={(service) => toggleFavoriteMutation.mutate(service)}
          />
        </div>

        {/* Itemized Services List */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-slate-800">
                Seçilen Hizmetler / Tedavi Kalemleri ({validItems.length})
              </p>
              <p className="text-xs text-slate-500">
                Her renk yukarıdaki diş şemasındaki ilgili tedavi kalemini temsil eder.
              </p>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setItems([...items, newItem()])}>
              + Genel Hizmet Ekle (Dişsiz)
            </Button>
          </div>

          {items.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 px-4 py-6 text-center text-sm text-slate-500">
              Henüz hizmet eklenmedi. Yukarıdaki diş şemasından bir dişe tıklayarak hizmet seçebilir veya
              &quot;+ Genel Hizmet Ekle (Dişsiz)&quot; butonunu kullanabilirsiniz.
            </div>
          ) : (
            <div className="space-y-2">
              {items.map((item, index) => {
                const color = editorColorSummary.colorByKey.get(getItemColorKey(item));
                const vType = detectTreatmentVisualType(item.treatment, item.visualType || null);
                const rowTotal = (Number(item.price) || 0) * (Math.max(1, item.quantity) || 1);
                return (
                  <div
                    key={index}
                    className="grid grid-cols-12 gap-2 items-center rounded-lg border border-slate-200 bg-white p-2"
                    style={color ? { borderLeftWidth: 4, borderLeftColor: color.hex } : undefined}
                  >
                    <div className="col-span-3 sm:col-span-1 flex items-center gap-1.5">
                      <span
                        className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-slate-200 bg-slate-50"
                        title={item.treatment || 'Atanmadı'}
                      >
                        <VisualTreatmentMiniIcon
                          visualType={vType}
                          size={18}
                          accentColor={color?.hex}
                        />
                      </span>
                      <Input
                        placeholder="Diş"
                        value={item.toothNo}
                        onChange={(e) => {
                          const next = [...items];
                          next[index] = { ...item, toothNo: e.target.value };
                          setItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-9 sm:col-span-4">
                      <SearchSelect
                        value={item.serviceId}
                        onChange={(serviceId) => {
                          const next = [...items];
                          const service = (services || []).find((s: any) => s.id === serviceId);
                          next[index] = {
                            ...item,
                            serviceId,
                            tariffItemId: service?.tariffItemId || '',
                            code: service?.code || '',
                            vatRate: service?.vatRate !== undefined ? String(service.vatRate) : item.vatRate,
                            treatment: service ? `${service.category} - ${service.name}` : item.treatment,
                            price: service ? String(service.price) : item.price,
                            visualType: service?.visualType || '',
                          };
                          setItems(next);
                        }}
                        options={serviceOptions}
                        placeholder={item.treatment || 'Hizmet Seçin'}
                      />
                    </div>
                    <div className="col-span-4 sm:col-span-2">
                      <Input
                        type="number"
                        placeholder="Fiyat"
                        value={item.price}
                        onChange={(e) => {
                          const next = [...items];
                          next[index] = { ...item, price: e.target.value };
                          setItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-2 sm:col-span-1">
                      <Input
                        type="number"
                        min={1}
                        placeholder="Adet"
                        value={item.quantity}
                        onChange={(e) => {
                          const next = [...items];
                          next[index] = { ...item, quantity: Math.max(1, Number(e.target.value) || 1) };
                          setItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-3 sm:col-span-1">
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        placeholder="KDV%"
                        value={item.vatRate}
                        onChange={(e) => {
                          const next = [...items];
                          next[index] = { ...item, vatRate: e.target.value };
                          setItems(next);
                        }}
                      />
                    </div>
                    <div className="col-span-6 sm:col-span-2 text-right text-xs font-bold text-slate-800 pr-1">
                      {money(rowTotal)}
                    </div>
                    <div className="col-span-6 sm:col-span-1">
                      <Button
                        variant="danger"
                        size="sm"
                        className="w-full"
                        onClick={() => handleRemoveItem(index)}
                      >
                        Sil
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Field label="İndirim (TL)">
            <Input type="number" value={discount} onChange={(e) => setDiscount(e.target.value)} />
          </Field>
          <Field label="Ödeme Planı Notu">
            <Input value={paymentNote} onChange={(e) => setPaymentNote(e.target.value)} placeholder="örn. 3 taksit" />
          </Field>
          <Field label="Plan Notu" className="md:col-span-2">
            <Textarea
              rows={2}
              value={planNotes}
              onChange={(e) => setPlanNotes(e.target.value)}
              placeholder="Yazıcı çıktısında görünecek hekim / tedavi notu..."
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-6 border-t border-slate-200 pt-3 text-right">
          {Number(discount) > 0 && (
            <>
              <span className="text-sm text-slate-500">Ara Toplam: {money(subtotal)}</span>
              <span className="text-sm text-emerald-700">İndirim: - {money(Number(discount) || 0)}</span>
            </>
          )}
          <span className="text-lg font-bold text-slate-900">Toplam: {money(total)}</span>
        </div>
      </Modal>

      <Modal
        open={!!detailId}
        onClose={() => setDetailId(null)}
        title="Tedavi Planı Detayı"
        extraWide
        footer={
          detail ? (
            <>
              <Button variant="secondary" onClick={() => setDetailId(null)}>
                Kapat
              </Button>
              <Button
                variant="success"
                onClick={() =>
                  setWaTarget({
                    kind: 'plan',
                    id: detail.id,
                    label: `${detail.patient?.name || ''} ${detail.patient?.surname || ''}`.trim(),
                  })
                }
              >
                WhatsApp&apos;tan Gönder
              </Button>
              <Button
                variant="secondary"
                onClick={() =>
                  setPrintState({ plan: savedPlanToPrintable(detail), mode: 'presentation' })
                }
              >
                Hasta Sunumu
              </Button>
              <Button
                onClick={() =>
                  setPrintState({ plan: savedPlanToPrintable(detail), mode: 'print' })
                }
              >
                Yazdır / PDF
              </Button>
            </>
          ) : undefined
        }
      >
        {!detail ? (
          <LoadingText />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <Badge tone={statusTone(detail.status)}>{PLAN_STATUS_LABEL[detail.status]}</Badge>
              <span className="text-sm text-slate-500">
                {detail.patient?.name} {detail.patient?.surname} · {detail.patient?.hastaNo}
              </span>
              <span className="text-sm font-semibold">{money(detail.totalPrice)}</span>
              {Number(detail.discount) > 0 && (
                <span className="text-xs text-slate-400">indirim {money(detail.discount)}</span>
              )}
              {canManage && detail.status === 'DRAFT' && (
                <div className="ml-auto flex gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setDetailId(null);
                      openEdit(detail);
                    }}
                  >
                    Düzenle
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      if (confirm('Bu taslak planı silmek istediğinize emin misiniz?')) {
                        deleteMutation.mutate(detail.id);
                      }
                    }}
                    disabled={deleteMutation.isPending}
                  >
                    Sil
                  </Button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-4 text-sm text-slate-500">
              <span>Doktor: <strong className="text-slate-700">{detail.doctor?.name || '-'}</strong></span>
              <span>Kanal: <strong className="text-slate-700">{detail.channel || 'Bilinmiyor'}</strong></span>
              <span>Kampanya: <strong className="text-slate-700">{detail.campaign?.name || '-'}</strong></span>
              <span>Satışı Yapan: <strong className="text-slate-700">{detail.createdBy?.name || '-'}</strong></span>
            </div>
            {detail.paymentPlan?.note && (
              <p className="text-sm text-slate-500">Ödeme planı: {detail.paymentPlan.note}</p>
            )}
            {detail.notes && (
              <p className="text-sm text-slate-500">Plan notu: {detail.notes}</p>
            )}

            <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
              <TreatmentDentalChart items={detail.items || []} readOnly />
            </div>

            {(() => {
              const allItems = detail.items || [];
              const doneCount = allItems.filter((i: any) => i.isCompleted).length;
              const remainingCount = allItems.length - doneCount;
              const pct = allItems.length ? Math.round((doneCount / allItems.length) * 100) : 0;
              const filteredItems = allItems.filter((i: any) =>
                itemFilter === 'all' ? true : itemFilter === 'completed' ? Boolean(i.isCompleted) : !i.isCompleted
              );
              return (
                <>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-slate-700">
                      <span>
                        İlerleme: <strong>%{pct}</strong> ·{' '}
                        <span className="text-emerald-700 font-semibold">{doneCount} yapılan</span> ·{' '}
                        <span className="text-amber-700 font-semibold">{remainingCount} kalan</span>
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        <Button size="sm" variant={itemFilter === 'all' ? 'primary' : 'secondary'} onClick={() => setItemFilter('all')}>
                          Tümü ({allItems.length})
                        </Button>
                        <Button size="sm" variant={itemFilter === 'remaining' ? 'primary' : 'secondary'} onClick={() => setItemFilter('remaining')}>
                          Kalanlar ({remainingCount})
                        </Button>
                        <Button size="sm" variant={itemFilter === 'completed' ? 'primary' : 'secondary'} onClick={() => setItemFilter('completed')}>
                          Yapılanlar ({doneCount})
                        </Button>
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div className="h-full bg-emerald-500 transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <Table head={['Yapıldı', 'Sıra', 'Görsel', 'Diş', 'Tedavi', 'Adet', 'Birim Fiyat', 'Toplam']}>
                    {filteredItems.map((item: any) => {
                      const color = detailColorSummary.colorByKey.get(getItemColorKey(item));
                      const vType = detectTreatmentVisualType(
                        item.treatment,
                        item.service?.visualType || null
                      );
                      return (
                        <tr key={item.id} className={item.isCompleted ? 'bg-emerald-50/40' : ''}>
                          <td className="px-4 py-2">
                            <input
                              type="checkbox"
                              checked={Boolean(item.isCompleted)}
                              disabled={!canManage || toggleItemMutation.isPending}
                              onChange={(e) =>
                                toggleItemMutation.mutate({
                                  planId: detail.id,
                                  itemId: item.id,
                                  isCompleted: e.target.checked,
                                })
                              }
                            />
                          </td>
                          <td className="px-4 py-2">{item.stepOrder}</td>
                          <td className="px-4 py-2">
                            <span className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-slate-200 bg-white">
                              <VisualTreatmentMiniIcon
                                visualType={vType}
                                size={20}
                                accentColor={color?.hex}
                              />
                            </span>
                          </td>
                          <td className="px-4 py-2">{item.toothNo || '-'}</td>
                          <td className={`px-4 py-2 font-medium ${item.isCompleted ? 'line-through text-slate-400' : ''}`}>
                            {item.treatment}
                            {item.isCompleted && (
                              <p className="text-[11px] font-normal text-emerald-700 no-underline">
                                ✓ {item.completedBy?.name || 'Tamamlandı'}
                                {item.completedAt ? ` · ${dateOnly(item.completedAt)}` : ''}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-2">{item.quantity}</td>
                          <td className="px-4 py-2">{money(item.price)}</td>
                          <td className="px-4 py-2 font-semibold">{money(Number(item.price) * item.quantity)}</td>
                        </tr>
                      );
                    })}
                  </Table>
                </>
              );
            })()}
            <div>
              <h4 className="font-semibold text-slate-800 mb-2">Faturalar</h4>
              {detail.invoices?.length ? (
                <Table head={['Tutar', 'Ödenen', 'Durum', 'Vade']}>
                  {detail.invoices.map((inv: any) => (
                    <tr key={inv.id}>
                      <td className="px-4 py-2">{money(inv.amount)}</td>
                      <td className="px-4 py-2">{money(inv.paidAmount)}</td>
                      <td className="px-4 py-2">
                        <Badge tone={statusTone(inv.status)}>{INVOICE_STATUS_LABEL[inv.status]}</Badge>
                      </td>
                      <td className="px-4 py-2">{dateOnly(inv.dueDate)}</td>
                    </tr>
                  ))}
                </Table>
              ) : (
                <p className="text-sm text-slate-400">Bu plana ait fatura yok.</p>
              )}
            </div>
          </div>
        )}
      </Modal>

      <TreatmentPlanPrintView
        plan={printState?.plan || null}
        initialMode={printState?.mode || 'presentation'}
        onClose={() => setPrintState(null)}
      />
      <WhatsAppSendModal target={waTarget} onClose={() => setWaTarget(null)} />
    </div>
  );
};
