import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CLINIC_NAME } from '../lib/constants';
import { PLAN_STATUS_LABEL, dateOnly, dateTime, money } from '../lib/format';
import {
  TreatmentDentalChart,
  buildTreatmentColorSummary,
  getItemColorKey,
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

      {/* Colored Dental Chart */}
      <div>
        <p className="mb-2 text-xs font-bold uppercase tracking-wide text-slate-600">
          Diş Şeması ve Hizmet Dağılımı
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
              <th className="border border-slate-300 px-2.5 py-2 text-center w-10">Renk</th>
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
              const qty = Math.max(1, Number(item.quantity) || 1);
              const unitPrice = Number(item.price) || 0;
              const rowTotal = qty * unitPrice;
              return (
                <tr key={idx}>
                  <td className="border border-slate-200 px-2.5 py-2 text-center text-slate-500">
                    {item.stepOrder || idx + 1}
                  </td>
                  <td className="border border-slate-200 px-2.5 py-2 text-center">
                    <span
                      className="inline-block h-3.5 w-3.5 rounded"
                      style={{ backgroundColor: color?.hex || '#CBD5E1' }}
                    />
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
  onClose: () => void;
}> = ({ plan, onClose }) => {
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
      <div className="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-slate-900/60 p-4">
        <div className="my-6 w-full max-w-5xl rounded-xl bg-white shadow-2xl overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-6 py-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Yazıcı Önizleme — Tedavi Planı</h2>
              <p className="text-xs text-slate-500">A4 dikey formatta çıktı veya PDF olarak kaydedebilirsiniz.</p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handlePrint}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
              >
                Yazdır / PDF Kaydet
              </button>
              <button
                type="button"
                onClick={handleClose}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Kapat
              </button>
            </div>
          </div>

          <div className="max-h-[78vh] overflow-y-auto bg-slate-100 p-4">
            <div className="mx-auto max-w-[210mm] rounded-lg border border-slate-200 shadow-sm overflow-hidden">
              <PrintSheet plan={plan} />
            </div>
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
