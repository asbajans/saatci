import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CLINIC_NAME } from '../lib/constants';
import { PLAN_STATUS_LABEL, dateOnly, dateTime, money } from '../lib/format';
import {
  TOOTH_NAMES_TR,
  VisualTreatmentMiniIcon,
  detectTreatmentVisualType,
} from '../lib/dentalVisuals';
import {
  TreatmentDentalChart,
  buildTreatmentColorSummary,
  getItemColorKey,
  parseToothNumbers,
} from './TreatmentDentalChart';

export type PrintableTreatmentPlan = {
  id?: string;
  status: string;
  createdAt?: string | Date;
  approvedAt?: string | Date | null;
  patient?: {
    name?: string;
    surname?: string;
    hastaNo?: string;
    tc?: string;
    phone?: string;
    email?: string;
  } | null;
  doctorName?: string;
  createdByName?: string;
  tariffName?: string;
  channel?: string;
  campaignName?: string;
  items: Array<{
    stepOrder?: number;
    toothNo?: string | null;
    serviceId?: string | null;
    code?: string | null;
    treatment: string;
    price: string | number;
    quantity: number;
    vatRate?: string | number | null;
    discount?: string | number | null;
    isCompleted?: boolean;
    completedAt?: string | Date | null;
    visualType?: string | null;
    service?: { visualType?: string | null } | null;
  }>;
  discount: number;
  totalPrice: number;
  paymentNote?: string;
  notes?: string;
};

function resolveClinicLogo(): string {
  const normalized = CLINIC_NAME.toLowerCase();
  if (normalized.includes('saatçi') || normalized.includes('saatci')) {
    return '/saatci-logo.svg';
  }
  return '/okliva-logo.svg';
}

const PatientPresentationView: React.FC<{
  plan: PrintableTreatmentPlan;
  groupBy: 'tooth' | 'service';
  showPrices: boolean;
}> = ({ plan, groupBy, showPrices }) => {
  const [logoVisible, setLogoVisible] = useState(true);
  const [highlightedTooth, setHighlightedTooth] = useState<string | null>(null);
  const logoSrc = resolveClinicLogo();
  const summary = useMemo(() => buildTreatmentColorSummary(plan.items), [plan.items]);

  const subtotal = useMemo(
    () =>
      plan.items.reduce(
        (sum, item) => sum + (Number(item.price) || 0) * (Math.max(1, Number(item.quantity) || 1)),
        0
      ),
    [plan.items]
  );

  const discount = Number(plan.discount) || 0;
  const grandTotal =
    plan.totalPrice !== undefined && !Number.isNaN(Number(plan.totalPrice))
      ? Number(plan.totalPrice)
      : Math.max(0, subtotal - discount);

  const statusLabel = PLAN_STATUS_LABEL[plan.status] || plan.status;

  // Group items by tooth number for WhitePlan-style chairside explanation
  const groupedByTooth = useMemo(() => {
    const map = new Map<
      string,
      Array<{
        treatment: string;
        price: number;
        quantity: number;
        visualType: ReturnType<typeof detectTreatmentVisualType>;
        colorHex: string;
        colorLight: string;
        colorBorder: string;
        colorText: string;
        isCompleted: boolean;
        stepOrder: number;
      }>
    >();
    const generalItems: typeof plan.items = [];

    plan.items.forEach((item, idx) => {
      const teeth = parseToothNumbers(item.toothNo);
      const visualType = detectTreatmentVisualType(
        item.treatment,
        item.visualType || item.service?.visualType || null
      );
      const color = summary.colorByKey.get(getItemColorKey(item));
      if (teeth.length === 0) {
        generalItems.push(item);
        return;
      }
      teeth.forEach((toothNo) => {
        const list = map.get(toothNo) || [];
        list.push({
          treatment: item.treatment,
          price: Number(item.price) || 0,
          quantity: Math.max(1, Number(item.quantity) || 1),
          visualType,
          colorHex: color?.hex || '#475569',
          colorLight: color?.light || '#F8FAFC',
          colorBorder: color?.border || '#CBD5E1',
          colorText: color?.text || '#1E293B',
          isCompleted: Boolean(item.isCompleted),
          stepOrder: item.stepOrder || idx + 1,
        });
        map.set(toothNo, list);
      });
    });

    const teethEntries = Array.from(map.entries()).sort((a, b) => Number(a[0]) - Number(b[0]));
    return { teethEntries, generalItems };
  }, [plan.items, summary.colorByKey]);

  const patientFullName = `${plan.patient?.name || ''} ${plan.patient?.surname || ''}`.trim() || 'Hasta';

  return (
    <div className="mx-auto max-w-6xl space-y-5 rounded-2xl border border-slate-200 bg-white p-5 sm:p-7 shadow-lg">
      {/* Chairside Presentation Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-800 to-sky-900 p-5 text-white shadow-sm">
        <div className="flex items-center gap-4">
          {logoVisible && (
            <div className="rounded-xl bg-white p-2 shadow-sm">
              <img
                src={logoSrc}
                alt={CLINIC_NAME}
                className="h-10 w-auto object-contain"
                onError={() => setLogoVisible(false)}
              />
            </div>
          )}
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-sky-300">
              {CLINIC_NAME} · Tedavi Sunumu
            </p>
            <h3 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              {patientFullName}
            </h3>
            <p className="text-xs text-slate-300 mt-0.5">
              {plan.patient?.hastaNo ? `Hasta No: ${plan.patient.hastaNo} · ` : ''}
              {plan.doctorName ? `Hekim: Dr. ${plan.doctorName} · ` : ''}
              {dateOnly(plan.createdAt || new Date())}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-full bg-white/15 border border-white/25 px-3 py-1 text-xs font-bold text-white backdrop-blur">
            {statusLabel}
          </span>
          {showPrices && (
            <div className="rounded-xl bg-white/10 border border-white/20 px-4 py-2 text-right backdrop-blur">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-sky-200">
                Toplam Tedavi Tutarı
              </p>
              <p className="text-xl font-extrabold text-white">{money(grandTotal)}</p>
            </div>
          )}
        </div>
      </div>

      {/* Interactive Full-Width Horizontal Anatomical Odontogram */}
      <TreatmentDentalChart
        items={plan.items}
        readOnly
        highlightedTooth={highlightedTooth}
        onToothHover={setHighlightedTooth}
      />

      {/* Breakdown Section */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-extrabold uppercase tracking-wide text-slate-700">
            {groupBy === 'tooth'
              ? `Diş Bazlı Tedavi Dağılımı (${groupedByTooth.teethEntries.length} diş)`
              : `Hizmet Bazlı Tedavi Özeti (${summary.legend.length} hizmet)`}
          </h4>
          {highlightedTooth && (
            <span className="text-xs font-semibold text-sky-700">
              Vurgulanan: Diş {highlightedTooth} — {TOOTH_NAMES_TR[highlightedTooth] || ''}
            </span>
          )}
        </div>

        {groupBy === 'tooth' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {groupedByTooth.teethEntries.map(([toothNo, steps]) => {
              const toothTotal = steps.reduce((s, st) => s + st.price * st.quantity, 0);
              const isHighlighted = highlightedTooth === toothNo;
              return (
                <div
                  key={toothNo}
                  onMouseEnter={() => setHighlightedTooth(toothNo)}
                  onMouseLeave={() => setHighlightedTooth(null)}
                  className={`rounded-xl border p-3.5 transition ${
                    isHighlighted
                      ? 'border-sky-500 bg-sky-50/70 shadow-md ring-2 ring-sky-200'
                      : 'border-slate-200 bg-slate-50/50 hover:border-slate-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 mb-2.5">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`inline-flex h-8 min-w-[34px] items-center justify-center rounded-lg px-2 font-mono text-sm font-extrabold ${
                          isHighlighted ? 'bg-sky-600 text-white' : 'bg-slate-900 text-white'
                        }`}
                      >
                        {toothNo}
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {TOOTH_NAMES_TR[toothNo] || `Diş ${toothNo}`}
                        </p>
                        <p className="text-[11px] text-slate-500">{steps.length} işlem adımı</p>
                      </div>
                    </div>
                    {showPrices && (
                      <span className="shrink-0 text-xs font-extrabold text-slate-900">
                        {money(toothTotal)}
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    {steps.map((step, idx) => (
                      <div
                        key={`${toothNo}-${idx}`}
                        className="flex items-center justify-between gap-2 rounded-lg border bg-white px-2.5 py-1.5 text-xs"
                        style={{ borderColor: step.colorBorder }}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <VisualTreatmentMiniIcon
                            visualType={step.visualType}
                            size={20}
                            accentColor={step.colorHex}
                          />
                          <span
                            className={`truncate font-semibold ${
                              step.isCompleted ? 'line-through text-slate-400' : 'text-slate-800'
                            }`}
                          >
                            {step.treatment}
                          </span>
                        </div>
                        {showPrices && (
                          <span className="shrink-0 font-semibold text-slate-700">
                            {money(step.price * step.quantity)}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {summary.legend.map((entry) => (
              <div
                key={entry.key}
                className="flex items-start justify-between gap-3 rounded-xl border bg-white p-4 shadow-sm"
                style={{ borderColor: entry.color.border }}
              >
                <div className="flex items-start gap-3 min-w-0">
                  <span
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
                    style={{
                      backgroundColor: entry.color.light,
                      borderColor: entry.color.border,
                    }}
                  >
                    <VisualTreatmentMiniIcon
                      visualType={entry.visualType}
                      size={30}
                      accentColor={entry.color.hex}
                    />
                  </span>
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 text-sm">{entry.treatment}</p>
                    <p className="text-xs text-slate-500 mt-0.5">{entry.count} adet</p>
                    {entry.teeth.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-2">
                        {entry.teeth.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onMouseEnter={() => setHighlightedTooth(t)}
                            onMouseLeave={() => setHighlightedTooth(null)}
                            className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold transition ${
                              highlightedTooth === t
                                ? 'bg-sky-600 text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-sky-100 hover:text-sky-800'
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {showPrices && (
                  <p className="shrink-0 text-sm font-extrabold text-slate-900">
                    {money(entry.totalPrice)}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* General (non-tooth) items when viewing by tooth */}
        {groupBy === 'tooth' && groupedByTooth.generalItems.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-2">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
              Genel / Çene Bazlı Hizmetler
            </p>
            <div className="space-y-1.5">
              {groupedByTooth.generalItems.map((item, idx) => {
                const vType = detectTreatmentVisualType(
                  item.treatment,
                  item.visualType || item.service?.visualType || null
                );
                const qty = Math.max(1, Number(item.quantity) || 1);
                return (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <VisualTreatmentMiniIcon visualType={vType} size={22} />
                      <span className="font-semibold text-slate-800 truncate">
                        {item.treatment} {qty > 1 ? `(${qty} adet)` : ''}
                      </span>
                    </div>
                    {showPrices && (
                      <span className="font-bold text-slate-900 shrink-0">
                        {money((Number(item.price) || 0) * qty)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Investment Summary & Notes */}
      {(showPrices || plan.paymentNote || plan.notes) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200">
          <div className="space-y-2">
            {plan.paymentNote && (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 text-xs">
                <p className="font-bold text-emerald-800 mb-1">Ödeme Seçeneği / Notu</p>
                <p className="text-emerald-950 whitespace-pre-wrap">{plan.paymentNote}</p>
              </div>
            )}
            {plan.notes && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs">
                <p className="font-bold text-slate-700 mb-1">Hekim Notu</p>
                <p className="text-slate-800 whitespace-pre-wrap">{plan.notes}</p>
              </div>
            )}
          </div>

          {showPrices && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 md:ml-auto md:w-full md:max-w-sm">
              <div className="flex justify-between text-sm text-slate-600">
                <span>Ara Toplam</span>
                <span className="font-semibold">{money(subtotal)}</span>
              </div>
              {discount > 0 && (
                <div className="flex justify-between text-sm text-emerald-700">
                  <span>İndirim</span>
                  <span className="font-semibold">- {money(discount)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-slate-300 pt-2.5 text-lg font-extrabold text-slate-900">
                <span>Genel Toplam</span>
                <span>{money(grandTotal)}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

const PrintSheet: React.FC<{ plan: PrintableTreatmentPlan }> = ({ plan }) => {
  const [logoVisible, setLogoVisible] = useState(true);
  const logoSrc = resolveClinicLogo();
  const colorSummary = useMemo(() => buildTreatmentColorSummary(plan.items), [plan.items]);

  const subtotal = useMemo(
    () =>
      plan.items.reduce(
        (sum, item) => sum + (Number(item.price) || 0) * (Math.max(1, Number(item.quantity) || 1)),
        0
      ),
    [plan.items]
  );

  const discount = Number(plan.discount) || 0;
  const grandTotal =
    plan.totalPrice !== undefined && !Number.isNaN(Number(plan.totalPrice))
      ? Number(plan.totalPrice)
      : Math.max(0, subtotal - discount);

  const refCode = plan.id ? plan.id.slice(0, 8).toUpperCase() : 'TASLAK';
  const statusLabel = PLAN_STATUS_LABEL[plan.status] || plan.status;
  const hasProgress = plan.items.some((item) => item.isCompleted);

  return (
    <div className="bg-white text-slate-900 space-y-5 p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-slate-800 pb-4">
        <div className="flex items-center gap-3">
          {logoVisible && (
            <img
              src={logoSrc}
              alt={CLINIC_NAME}
              className="h-12 w-auto object-contain"
              onError={() => setLogoVisible(false)}
            />
          )}
          <div>
            <p className="text-lg font-extrabold tracking-tight text-slate-900">{CLINIC_NAME}</p>
            <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">
              Diş Kliniği Tedavi Planı Formu
            </p>
          </div>
        </div>
        <div className="text-right text-xs space-y-1">
          <div className="inline-flex items-center gap-2">
            <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 font-mono font-bold text-slate-700">
              #{refCode}
            </span>
            <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-bold text-blue-800">
              {statusLabel}
            </span>
          </div>
          <p className="text-slate-600">
            Tarih: <strong>{dateTime(plan.createdAt || new Date())}</strong>
          </p>
        </div>
      </div>

      {/* Patient & Plan Info */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
        <div className="rounded-lg border border-slate-200 p-3 space-y-1.5">
          <p className="border-b border-slate-100 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Hasta Bilgileri
          </p>
          <div className="grid grid-cols-3 gap-1">
            <span className="text-slate-500">Ad Soyad:</span>
            <span className="col-span-2 font-semibold text-slate-900">
              {plan.patient?.name || '-'} {plan.patient?.surname || ''}
            </span>
            <span className="text-slate-500">Hasta No:</span>
            <span className="col-span-2 font-mono text-slate-800">{plan.patient?.hastaNo || '-'}</span>
            <span className="text-slate-500">TC Kimlik:</span>
            <span className="col-span-2 text-slate-800">{plan.patient?.tc || '-'}</span>
            <span className="text-slate-500">Telefon:</span>
            <span className="col-span-2 text-slate-800">{plan.patient?.phone || '-'}</span>
            <span className="text-slate-500">E-posta:</span>
            <span className="col-span-2 text-slate-800">{plan.patient?.email || '-'}</span>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 p-3 space-y-1.5">
          <p className="border-b border-slate-100 pb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Plan Bilgileri
          </p>
          <div className="grid grid-cols-3 gap-1">
            <span className="text-slate-500">Doktor:</span>
            <span className="col-span-2 font-semibold text-slate-900">{plan.doctorName || '-'}</span>
            <span className="text-slate-500">Hazırlayan:</span>
            <span className="col-span-2 text-slate-800">{plan.createdByName || '-'}</span>
            <span className="text-slate-500">Tarife:</span>
            <span className="col-span-2 text-slate-800">{plan.tariffName || '-'}</span>
            <span className="text-slate-500">Kanal:</span>
            <span className="col-span-2 text-slate-800">
              {plan.channel || 'Bilinmiyor'}
              {plan.campaignName ? ` · ${plan.campaignName}` : ''}
            </span>
            <span className="text-slate-500">Onay Tarihi:</span>
            <span className="col-span-2 text-slate-800">
              {plan.approvedAt ? dateOnly(plan.approvedAt) : '-'}
            </span>
          </div>
        </div>
      </div>

      {/* Horizontal Anatomical Dental Chart */}
      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">
          Diş Şeması ve Planlanan İşlemler
        </p>
        <TreatmentDentalChart items={plan.items} readOnly printMode />
      </div>

      {/* Itemized Table */}
      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">
          Hizmet ve Fiyat Dökümü
        </p>
        <table className="w-full border-collapse border border-slate-300 text-xs">
          <thead>
            <tr className="bg-slate-100 text-left text-[11px] uppercase text-slate-600">
              <th className="border border-slate-300 px-2.5 py-2 text-center w-10">Sıra</th>
              <th className="border border-slate-300 px-2.5 py-2 text-center w-10">Görsel</th>
              <th className="border border-slate-300 px-2.5 py-2 text-center w-16">Diş No</th>
              <th className="border border-slate-300 px-2.5 py-2">Tedavi / Hizmet</th>
              <th className="border border-slate-300 px-2.5 py-2 text-center w-12">Adet</th>
              <th className="border border-slate-300 px-2.5 py-2 text-right w-24">Birim Fiyat</th>
              <th className="border border-slate-300 px-2.5 py-2 text-center w-14">KDV %</th>
              {hasProgress && <th className="border border-slate-300 px-2.5 py-2 text-center w-20">Durum</th>}
              <th className="border border-slate-300 px-2.5 py-2 text-right w-24">Toplam</th>
            </tr>
          </thead>
          <tbody>
            {plan.items.map((item, idx) => {
              const color = colorSummary.colorByKey.get(getItemColorKey(item));
              const vType = detectTreatmentVisualType(
                item.treatment,
                item.visualType || item.service?.visualType || null
              );
              const qty = Math.max(1, Number(item.quantity) || 1);
              const unitPrice = Number(item.price) || 0;
              const rowTotal = qty * unitPrice;
              return (
                <tr key={idx}>
                  <td className="border border-slate-200 px-2.5 py-2 text-center text-slate-500">
                    {item.stepOrder || idx + 1}
                  </td>
                  <td className="border border-slate-200 px-2 py-1.5 text-center">
                    <span className="inline-flex items-center justify-center">
                      <VisualTreatmentMiniIcon
                        visualType={vType}
                        size={20}
                        accentColor={color?.hex}
                      />
                    </span>
                  </td>
                  <td className="border border-slate-200 px-2.5 py-2 text-center font-bold text-slate-800">
                    {item.toothNo || 'Genel'}
                  </td>
                  <td className="border border-slate-200 px-2.5 py-2">
                    <p className="font-medium text-slate-900">{item.treatment}</p>
                    {item.code && <p className="text-[10px] font-mono text-slate-400">{item.code}</p>}
                  </td>
                  <td className="border border-slate-200 px-2.5 py-2 text-center">{qty}</td>
                  <td className="border border-slate-200 px-2.5 py-2 text-right">{money(unitPrice)}</td>
                  <td className="border border-slate-200 px-2.5 py-2 text-center">
                    {item.vatRate !== undefined && item.vatRate !== null && item.vatRate !== ''
                      ? `%${item.vatRate}`
                      : '-'}
                  </td>
                  {hasProgress && (
                    <td className="border border-slate-200 px-2.5 py-2 text-center font-semibold">
                      {item.isCompleted ? (
                        <span className="text-emerald-700">✓ Yapıldı</span>
                      ) : (
                        <span className="text-amber-700">Bekliyor</span>
                      )}
                    </td>
                  )}
                  <td className="border border-slate-200 px-2.5 py-2 text-right font-semibold text-slate-900">
                    {money(rowTotal)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Financial Summary & Notes */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-1">
        <div className="space-y-2 text-xs">
          {plan.paymentNote && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="font-bold text-slate-600 mb-0.5">Ödeme Planı Notu</p>
              <p className="text-slate-800 whitespace-pre-wrap">{plan.paymentNote}</p>
            </div>
          )}
          {plan.notes && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="font-bold text-slate-600 mb-0.5">Plan Notu</p>
              <p className="text-slate-800 whitespace-pre-wrap">{plan.notes}</p>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 text-sm space-y-1.5 sm:ml-auto sm:w-full sm:max-w-xs">
          <div className="flex justify-between text-slate-600">
            <span>Ara Toplam</span>
            <span className="font-medium">{money(subtotal)}</span>
          </div>
          {discount > 0 && (
            <div className="flex justify-between text-emerald-700">
              <span>İndirim</span>
              <span className="font-medium">- {money(discount)}</span>
            </div>
          )}
          <div className="flex justify-between border-t border-slate-300 pt-2 text-base font-extrabold text-slate-900">
            <span>Genel Toplam</span>
            <span>{money(grandTotal)}</span>
          </div>
        </div>
      </div>

      {/* Signature Blocks */}
      <div className="grid grid-cols-2 gap-6 pt-6 text-xs">
        <div className="rounded-lg border border-dashed border-slate-300 p-4 min-h-[90px] flex flex-col justify-between">
          <p className="font-bold text-slate-700">Hasta / Veli Onayı</p>
          <p className="text-[11px] text-slate-400">Ad Soyad / Tarih / İmza</p>
        </div>
        <div className="rounded-lg border border-dashed border-slate-300 p-4 min-h-[90px] flex flex-col justify-between">
          <p className="font-bold text-slate-700">Hekim / Klinik Onayı</p>
          <p className="text-[11px] text-slate-400">
            {plan.doctorName ? `Dr. ${plan.doctorName} / İmza` : 'Hekim Ad Soyad / İmza'}
          </p>
        </div>
      </div>

      <p className="border-t border-slate-200 pt-3 text-[10px] leading-relaxed text-slate-500">
        Bu tedavi planı klinik muayene bulgularına göre bilgilendirme amacıyla hazırlanmıştır. Tedavi sürecinde hekim değerlendirmesine göre değişiklik yapılabilir.
      </p>
    </div>
  );
};

export const TreatmentPlanPrintView: React.FC<{
  plan: PrintableTreatmentPlan | null;
  initialMode?: 'presentation' | 'print';
  onClose: () => void;
}> = ({ plan, initialMode = 'presentation', onClose }) => {
  const [mode, setMode] = useState<'presentation' | 'print'>(initialMode);
  const [groupBy, setGroupBy] = useState<'tooth' | 'service'>('tooth');
  const [showPrices, setShowPrices] = useState(true);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode, plan]);

  useEffect(() => {
    const cleanup = () => {
      document.body.classList.remove('printing-treatment-plan');
    };
    window.addEventListener('afterprint', cleanup);
    return () => {
      window.removeEventListener('afterprint', cleanup);
      cleanup();
    };
  }, []);

  if (!plan) return null;

  const handlePrint = () => {
    document.body.classList.add('printing-treatment-plan');
    setTimeout(() => {
      window.print();
    }, 60);
  };

  const handleClose = () => {
    document.body.classList.remove('printing-treatment-plan');
    onClose();
  };

  return (
    <>
      <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/70 p-2 sm:p-4 backdrop-blur-sm">
        <div className="my-2 sm:my-4 w-full max-w-7xl rounded-2xl bg-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
          {/* Studio Top Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 py-3 shrink-0">
            <div className="flex flex-wrap items-center gap-3">
              {/* Mode Switcher */}
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setMode('presentation')}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                    mode === 'presentation'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Hasta Sunumu
                </button>
                <button
                  type="button"
                  onClick={() => setMode('print')}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-bold transition ${
                    mode === 'print'
                      ? 'bg-slate-900 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  A4 Çıktı / PDF
                </button>
              </div>

              {mode === 'presentation' && (
                <>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                    <button
                      type="button"
                      onClick={() => setGroupBy('tooth')}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                        groupBy === 'tooth'
                          ? 'bg-sky-100 text-sky-800'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Diş Bazlı
                    </button>
                    <button
                      type="button"
                      onClick={() => setGroupBy('service')}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                        groupBy === 'service'
                          ? 'bg-sky-100 text-sky-800'
                          : 'text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      Hizmet Bazlı
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowPrices((prev) => !prev)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                      showPrices
                        ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                        : 'border-amber-300 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {showPrices ? 'Fiyatları Gizle' : 'Fiyatları Göster'}
                  </button>
                </>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-blue-700"
              >
                Yazdır / PDF Kaydet
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs sm:text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Kapat
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5">
            {mode === 'presentation' ? (
              <PatientPresentationView
                plan={plan}
                groupBy={groupBy}
                showPrices={showPrices}
              />
            ) : (
              <div className="mx-auto max-w-[210mm] rounded-lg border border-slate-200 shadow-sm overflow-hidden">
                <PrintSheet plan={plan} />
              </div>
            )}
          </div>
        </div>
      </div>

      {createPortal(
        <div className="treatment-print-root">
          <PrintSheet plan={plan} />
        </div>,
        document.body
      )}
    </>
  );
};

export default TreatmentPlanPrintView;
