import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { money } from '../lib/format';

export type TreatmentColor = {
  hex: string;
  light: string;
  border: string;
  text: string;
};

export const TREATMENT_COLORS: TreatmentColor[] = [
  { hex: '#2563EB', light: '#EFF6FF', border: '#93C5FD', text: '#1E40AF' },
  { hex: '#059669', light: '#ECFDF5', border: '#6EE7B7', text: '#065F46' },
  { hex: '#D97706', light: '#FFFBEB', border: '#FCD34D', text: '#92400E' },
  { hex: '#7C3AED', light: '#F5F3FF', border: '#C4B5FD', text: '#5B21B6' },
  { hex: '#E11D48', light: '#FFF1F2', border: '#FDA4AF', text: '#9F1239' },
  { hex: '#0891B2', light: '#ECFEFF', border: '#67E8F9', text: '#155E75' },
  { hex: '#EA580C', light: '#FFF7ED', border: '#FDBA74', text: '#9A3412' },
  { hex: '#4F46E5', light: '#EEF2FF', border: '#A5B4FC', text: '#3730A3' },
  { hex: '#0D9488', light: '#F0FDFA', border: '#5EEAD4', text: '#115E59' },
  { hex: '#C026D3', light: '#FDF4FF', border: '#F0ABFC', text: '#86198F' },
  { hex: '#65A30D', light: '#F7FEE7', border: '#BEF264', text: '#3F6212' },
  { hex: '#DC2626', light: '#FEF2F2', border: '#FCA5A5', text: '#991B1B' },
  { hex: '#0284C7', light: '#F0F9FF', border: '#7DD3FC', text: '#075985' },
  { hex: '#9333EA', light: '#FAF5FF', border: '#D8B4FE', text: '#6B21A8' },
  { hex: '#B45309', light: '#FFFBEB', border: '#FDE68A', text: '#78350F' },
  { hex: '#475569', light: '#F8FAFC', border: '#CBD5E1', text: '#1E293B' },
];

export const UPPER_TEETH = [
  '18', '17', '16', '15', '14', '13', '12', '11',
  '21', '22', '23', '24', '25', '26', '27', '28',
];

export const LOWER_TEETH = [
  '48', '47', '46', '45', '44', '43', '42', '41',
  '31', '32', '33', '34', '35', '36', '37', '38',
];

const VALID_TEETH = new Set([...UPPER_TEETH, ...LOWER_TEETH]);

export type ChartPlanItem = {
  toothNo?: string | null;
  serviceId?: string | null;
  treatment: string;
  price: string | number;
  quantity: number;
};

export type TreatmentColorLegendEntry = {
  key: string;
  treatment: string;
  color: TreatmentColor;
  teeth: string[];
  count: number;
  totalPrice: number;
};

export type ToothAssignment = {
  color: TreatmentColor;
  treatment: string;
  itemIndex: number;
  price: number;
  quantity: number;
};

export type CatalogServiceOption = {
  id: string;
  category: string;
  name: string;
  code?: string | null;
  price: string | number;
  vatRate?: string | number | null;
  tariffItemId?: string | null;
};

export function getItemColorKey(item: { serviceId?: string | null; treatment?: string | null }): string {
  const sid = (item.serviceId || '').trim();
  if (sid) return sid;
  return (item.treatment || '').trim().toLowerCase();
}

export function parseToothNumbers(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(/[\s,;/]+/)
    .map((part) => part.trim())
    .filter((code) => VALID_TEETH.has(code));
}

export function buildTreatmentColorSummary(items: ChartPlanItem[]) {
  const colorByKey = new Map<string, TreatmentColor>();
  const legendMap = new Map<string, TreatmentColorLegendEntry>();
  const teethMap = new Map<string, ToothAssignment[]>();
  let nextColorIndex = 0;

  items.forEach((item, itemIndex) => {
    const label = (item.treatment || '').trim();
    const key = getItemColorKey(item);
    if (!key || !label) return;

    let color = colorByKey.get(key);
    if (!color) {
      color = TREATMENT_COLORS[nextColorIndex % TREATMENT_COLORS.length];
      nextColorIndex += 1;
      colorByKey.set(key, color);
    }

    const teeth = parseToothNumbers(item.toothNo);
    const qty = Math.max(1, Number(item.quantity) || 1);
    const unitPrice = Number(item.price) || 0;
    const subtotal = unitPrice * qty;

    const existing = legendMap.get(key);
    if (existing) {
      existing.count += qty;
      existing.totalPrice += subtotal;
      teeth.forEach((t) => {
        if (!existing.teeth.includes(t)) existing.teeth.push(t);
      });
    } else {
      legendMap.set(key, {
        key,
        treatment: label,
        color,
        teeth: [...teeth],
        count: qty,
        totalPrice: subtotal,
      });
    }

    teeth.forEach((toothNo) => {
      const list = teethMap.get(toothNo) || [];
      list.push({
        color,
        treatment: label,
        itemIndex,
        price: unitPrice,
        quantity: qty,
      });
      teethMap.set(toothNo, list);
    });
  });

  const legend = Array.from(legendMap.values()).map((entry) => ({
    ...entry,
    teeth: entry.teeth.sort((a, b) => Number(a) - Number(b)),
  }));

  return { colorByKey, legend, teethMap };
}

type ToothPosition = {
  toothNo: string;
  x: number;
  y: number;
  rotation: number;
  kind: 'molar' | 'premolar' | 'canine' | 'incisor';
};

function toothKind(toothNo: string): ToothPosition['kind'] {
  const digit = toothNo.slice(1);
  if (digit === '6' || digit === '7' || digit === '8') return 'molar';
  if (digit === '4' || digit === '5') return 'premolar';
  if (digit === '3') return 'canine';
  return 'incisor';
}

function computeArchPositions(teeth: string[], isUpper: boolean): ToothPosition[] {
  const cx = 190;
  const cy = isUpper ? 222 : 43;
  const rx = 148;
  const ry = 172;

  return teeth.map((toothNo, index) => {
    const angleDeg =
      index < 8
        ? 182 - (index / 7) * 86
        : 84 - ((index - 8) / 7) * 86;
    const rad = (angleDeg * Math.PI) / 180;
    const x = cx + rx * Math.cos(rad);
    const y = isUpper ? cy - ry * Math.sin(rad) : cy + ry * Math.sin(rad);
    // Gentle tangent rotation so crowns curve naturally along the jaw arch
    const tangentOffset = (90 - angleDeg) * 0.6;
    const rotation = isUpper ? tangentOffset : -tangentOffset;

    return {
      toothNo,
      x,
      y,
      rotation,
      kind: toothKind(toothNo),
    };
  });
}

const UPPER_POSITIONS = computeArchPositions(UPPER_TEETH, true);
const LOWER_POSITIONS = computeArchPositions(LOWER_TEETH, false);

function toothCrownPath(kind: ToothPosition['kind']): string {
  switch (kind) {
    case 'molar':
      return 'M -13 -8 C -13 -14 -7 -15 0 -13 C 7 -15 13 -14 13 -8 L 13 8 C 13 14 7 15 0 13 C -7 15 -13 14 -13 8 Z';
    case 'premolar':
      return 'M -11 -7 C -11 -13 -6 -14 0 -13 C 6 -14 11 -13 11 -7 L 11 7 C 11 13 6 14 0 13 C -6 14 -11 13 -11 7 Z';
    case 'canine':
      return 'M -9.5 -7 C -9.5 -12 -4 -15 0 -15 C 4 -15 9.5 -12 9.5 -7 L 9.5 8 C 9.5 13 5 14 0 14 C -5 14 -9.5 13 -9.5 8 Z';
    case 'incisor':
    default:
      return 'M -9.5 -8 C -9.5 -12 -5 -13 0 -13 C 5 -13 9.5 -12 9.5 -8 L 9.5 8 C 9.5 12 5 13 0 13 C -5 13 -9.5 12 -9.5 8 Z';
  }
}

function gumArcPath(positions: ToothPosition[]): string {
  if (positions.length === 0) return '';
  return positions
    .map((pos, idx) => `${idx === 0 ? 'M' : 'L'} ${pos.x.toFixed(1)} ${pos.y.toFixed(1)}`)
    .join(' ');
}

const UPPER_GUM_PATH = gumArcPath(UPPER_POSITIONS);
const LOWER_GUM_PATH = gumArcPath(LOWER_POSITIONS);

const DentalArchSvg: React.FC<{
  title: string;
  rightLabel: string;
  leftLabel: string;
  isUpper: boolean;
  positions: ToothPosition[];
  teethMap: Map<string, ToothAssignment[]>;
  activeTooth: string | null;
  readOnly: boolean;
  printMode: boolean;
  idPrefix: string;
  onSelectTooth?: (toothNo: string) => void;
}> = ({
  title,
  rightLabel,
  leftLabel,
  isUpper,
  positions,
  teethMap,
  activeTooth,
  readOnly,
  printMode,
  idPrefix,
  onSelectTooth,
}) => {
  const plannedCount = positions.filter((p) => (teethMap.get(p.toothNo) || []).length > 0).length;

  return (
    <div
      className={`rounded-xl border border-slate-200 bg-gradient-to-b from-slate-50/70 to-white ${
        printMode ? 'p-2' : 'p-3'
      }`}
    >
      <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-500">
        <span>{rightLabel}</span>
        <span className="font-bold tracking-wide text-slate-700">{title}</span>
        <span>{leftLabel}</span>
      </div>

      <svg viewBox="0 0 380 265" className="mx-auto h-auto w-full max-w-[400px] select-none">
        <defs>
          {positions.map((pos) => {
            const assigned = teethMap.get(pos.toothNo) || [];
            if (assigned.length < 2) return null;
            const uniqueColors = Array.from(new Set(assigned.map((a) => a.color.hex)));
            if (uniqueColors.length < 2) return null;
            const step = 100 / uniqueColors.length;
            return (
              <linearGradient
                key={pos.toothNo}
                id={`${idPrefix}-grad-${pos.toothNo}`}
                x1="0%"
                y1="0%"
                x2="100%"
                y2="100%"
              >
                {uniqueColors.map((hex, i) => (
                  <React.Fragment key={`${hex}-${i}`}>
                    <stop offset={`${(i * step).toFixed(1)}%`} stopColor={hex} />
                    <stop offset={`${((i + 1) * step).toFixed(1)}%`} stopColor={hex} />
                  </React.Fragment>
                ))}
              </linearGradient>
            );
          })}
        </defs>

        {/* Soft gingival (gum) arch band */}
        <path
          d={isUpper ? UPPER_GUM_PATH : LOWER_GUM_PATH}
          fill="none"
          stroke="#FCE7F3"
          strokeWidth={30}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Midline divider */}
        <line
          x1={190}
          y1={isUpper ? 20 : 24}
          x2={190}
          y2={isUpper ? 245 : 245}
          stroke="#CBD5E1"
          strokeWidth={1}
          strokeDasharray="4 4"
        />

        {/* Center arch label */}
        <text
          x={190}
          y={isUpper ? 168 : 104}
          textAnchor="middle"
          fontSize={12}
          fontWeight={700}
          fill="#64748B"
          letterSpacing={1.2}
        >
          {title}
        </text>
        <text
          x={190}
          y={isUpper ? 186 : 122}
          textAnchor="middle"
          fontSize={10}
          fill="#94A3B8"
        >
          {plannedCount > 0 ? `${plannedCount} diş planlandı` : readOnly ? 'Planlanan diş yok' : 'Seçmek için dişe tıklayın'}
        </text>

        {/* Anatomical teeth */}
        {positions.map((pos) => {
          const assigned = teethMap.get(pos.toothNo) || [];
          const uniqueColors = Array.from(new Set(assigned.map((a) => a.color.hex)));
          const isSelected = activeTooth === pos.toothNo;
          const hasTreatment = assigned.length > 0;

          const fill =
            uniqueColors.length === 0
              ? '#FFFFFF'
              : uniqueColors.length === 1
                ? uniqueColors[0]
                : `url(#${idPrefix}-grad-${pos.toothNo})`;

          const stroke = isSelected
            ? '#0F172A'
            : hasTreatment
              ? '#1E293B'
              : '#94A3B8';

          const strokeWidth = isSelected ? 2.5 : hasTreatment ? 1.4 : 1.1;
          const textColor = hasTreatment ? '#FFFFFF' : '#334155';
          const tooltip = hasTreatment
            ? `Diş ${pos.toothNo}: ${assigned.map((a) => a.treatment).join(', ')}`
            : `Diş ${pos.toothNo} (İşlem eklemek için tıklayın)`;

          return (
            <g
              key={pos.toothNo}
              transform={`translate(${pos.x.toFixed(1)}, ${pos.y.toFixed(1)})`}
              onClick={readOnly ? undefined : () => onSelectTooth?.(pos.toothNo)}
              className={readOnly ? '' : 'cursor-pointer group'}
            >
              <title>{tooltip}</title>
              {isSelected && (
                <circle
                  r={18.5}
                  fill="none"
                  stroke="#2563EB"
                  strokeWidth={2.5}
                  strokeDasharray="3 2"
                />
              )}
              <g transform={`rotate(${pos.rotation.toFixed(1)})`}>
                <path
                  d={toothCrownPath(pos.kind)}
                  fill={fill}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  className={readOnly ? '' : 'transition-opacity group-hover:opacity-85'}
                />
                {pos.kind === 'molar' && !hasTreatment && (
                  <path
                    d="M -5 0 L 5 0 M 0 -4 L 0 4"
                    stroke="#CBD5E1"
                    strokeWidth={0.9}
                    strokeLinecap="round"
                  />
                )}
              </g>
              <text
                x={0}
                y={0.5}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={10.5}
                fontWeight={800}
                fill={textColor}
                style={{
                  textShadow: hasTreatment ? '0 1px 2px rgba(15, 23, 42, 0.55)' : undefined,
                  pointerEvents: 'none',
                }}
              >
                {pos.toothNo}
              </text>
              {assigned.length > 1 && (
                <g transform="translate(11, -11)">
                  <circle r={6.5} fill="#0F172A" stroke="#FFFFFF" strokeWidth={1.2} />
                  <text
                    x={0}
                    y={0.5}
                    textAnchor="middle"
                    dominantBaseline="central"
                    fontSize={8}
                    fontWeight={700}
                    fill="#FFFFFF"
                  >
                    {assigned.length}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export type TreatmentDentalChartProps = {
  items: ChartPlanItem[];
  services?: CatalogServiceOption[];
  readOnly?: boolean;
  printMode?: boolean;
  onAddServiceForTooth?: (toothNo: string, service: CatalogServiceOption) => void;
  onAddCustomForTooth?: (toothNo: string, treatment: string, price: string) => void;
  onRemoveItem?: (itemIndex: number) => void;
};

export const TreatmentDentalChart: React.FC<TreatmentDentalChartProps> = ({
  items,
  services = [],
  readOnly = false,
  printMode = false,
  onAddServiceForTooth,
  onAddCustomForTooth,
  onRemoveItem,
}) => {
  const rawId = useId();
  const idPrefix = useMemo(() => rawId.replace(/[^a-zA-Z0-9_-]/g, ''), [rawId]);
  const [activeTooth, setActiveTooth] = useState<string | null>(null);
  const [serviceQuery, setServiceQuery] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');
  const searchInputRef = useRef<HTMLInputElement>(null);

  const summary = useMemo(() => buildTreatmentColorSummary(items), [items]);

  useEffect(() => {
    if (activeTooth && !readOnly) {
      setServiceQuery('');
      setShowCustom(false);
      setCustomName('');
      setCustomPrice('');
      const timer = setTimeout(() => searchInputRef.current?.focus(), 40);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [activeTooth, readOnly]);

  const handleSelectTooth = (toothNo: string) => {
    setActiveTooth((prev) => (prev === toothNo ? null : toothNo));
  };

  const filteredServices = useMemo(() => {
    const q = serviceQuery.trim().toLowerCase();
    if (!q) return services;
    return services.filter((s) =>
      `${s.category || ''} ${s.name || ''} ${s.code || ''} ${s.price ?? ''}`
        .toLowerCase()
        .includes(q)
    );
  }, [services, serviceQuery]);

  const activeAssignments = activeTooth ? summary.teethMap.get(activeTooth) || [] : [];

  const submitCustom = () => {
    if (!activeTooth || !customName.trim() || customPrice === '' || !onAddCustomForTooth) return;
    onAddCustomForTooth(activeTooth, customName.trim(), customPrice);
    setCustomName('');
    setCustomPrice('');
    setShowCustom(false);
  };

  return (
    <div className={printMode ? 'space-y-2' : 'space-y-3'}>
      {!printMode && !readOnly && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-slate-800">Diş Şeması Üzerinden Tedavi Seçimi</p>
            <p className="text-xs text-slate-500">
              İşlem atamak istediğiniz dişin üzerine tıklayın; açılan listeden hizmet seçtiğinizde diş renklenir ve aşağıdaki listeye eklenir.
            </p>
          </div>
          {summary.legend.length > 0 && (
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600">
              {summary.teethMap.size} diş · {summary.legend.length} farklı hizmet
            </span>
          )}
        </div>
      )}

      <div className={`grid gap-4 ${printMode ? 'grid-cols-2' : 'grid-cols-1 lg:grid-cols-2'}`}>
        <DentalArchSvg
          title="ÜST ÇENE"
          rightLabel="Sağ (18-11)"
          leftLabel="Sol (21-28)"
          isUpper
          positions={UPPER_POSITIONS}
          teethMap={summary.teethMap}
          activeTooth={readOnly ? null : activeTooth}
          readOnly={readOnly}
          printMode={printMode}
          idPrefix={`${idPrefix}-u`}
          onSelectTooth={handleSelectTooth}
        />
        <DentalArchSvg
          title="ALT ÇENE"
          rightLabel="Sağ (48-41)"
          leftLabel="Sol (31-38)"
          isUpper={false}
          positions={LOWER_POSITIONS}
          teethMap={summary.teethMap}
          activeTooth={readOnly ? null : activeTooth}
          readOnly={readOnly}
          printMode={printMode}
          idPrefix={`${idPrefix}-l`}
          onSelectTooth={handleSelectTooth}
        />
      </div>

      {/* Inline Service Picker Dropdown when a tooth is clicked */}
      {!readOnly && activeTooth && (
        <div className="rounded-xl border border-blue-200 bg-blue-50/40 p-4 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-sm font-bold text-white">
                {activeTooth}
              </span>
              <div>
                <p className="text-sm font-bold text-slate-900">
                  Diş {activeTooth} — Hizmet Seç ve Ata
                </p>
                <p className="text-xs text-slate-500">
                  Aynı dişe birden fazla hizmet ekleyebilirsiniz.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setActiveTooth(null)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Kapat
            </button>
          </div>

          {activeAssignments.length > 0 && (
            <div className="space-y-1">
              <p className="text-xs font-medium text-slate-600">Bu dişe atanan hizmetler:</p>
              <div className="flex flex-wrap gap-2">
                {activeAssignments.map((assignment) => (
                  <span
                    key={`${assignment.itemIndex}-${assignment.treatment}`}
                    className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold"
                    style={{
                      backgroundColor: assignment.color.light,
                      borderColor: assignment.color.border,
                      color: assignment.color.text,
                    }}
                  >
                    <span
                      className="inline-block h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: assignment.color.hex }}
                    />
                    {assignment.treatment} ({money(assignment.price * assignment.quantity)})
                    {onRemoveItem && (
                      <button
                        type="button"
                        onClick={() => onRemoveItem(assignment.itemIndex)}
                        className="ml-0.5 rounded-full px-1 font-bold hover:bg-black/10"
                        title="Bu hizmet atamasını kaldır"
                      >
                        ×
                      </button>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-center gap-2 border-b border-slate-200 px-3 py-2">
              <input
                ref={searchInputRef}
                value={serviceQuery}
                onChange={(e) => setServiceQuery(e.target.value)}
                placeholder={`Diş ${activeTooth} için hizmet ara (ad, kategori, kod, fiyat)...`}
                className="w-full text-sm outline-none placeholder:text-slate-400"
              />
              {serviceQuery && (
                <button
                  type="button"
                  onClick={() => setServiceQuery('')}
                  className="text-xs text-slate-400 hover:text-slate-600"
                >
                  Temizle
                </button>
              )}
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
              {filteredServices.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-slate-400">
                  Aramaya uygun katalog hizmeti bulunamadı.
                </div>
              ) : (
                filteredServices.map((service) => {
                  const key = getItemColorKey({
                    serviceId: service.id,
                    treatment: `${service.category} - ${service.name}`,
                  });
                  const assignedColor = summary.colorByKey.get(key);
                  return (
                    <button
                      key={service.id}
                      type="button"
                      onClick={() => onAddServiceForTooth?.(activeTooth, service)}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-blue-50 transition"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="h-3 w-3 shrink-0 rounded-full border border-black/10"
                          style={{ backgroundColor: assignedColor?.hex || '#E2E8F0' }}
                        />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-800">
                            {service.category} - {service.name}
                          </p>
                          {service.code && (
                            <p className="text-[11px] text-slate-400 font-mono">{service.code}</p>
                          )}
                        </div>
                      </div>
                      <span className="shrink-0 font-semibold text-slate-700">
                        {money(service.price)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {onAddCustomForTooth && (
            <div>
              {!showCustom ? (
                <button
                  type="button"
                  onClick={() => setShowCustom(true)}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  + Katalog dışı özel işlem ekle
                </button>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end rounded-lg border border-slate-200 bg-white p-3">
                  <div className="sm:col-span-6">
                    <label className="block text-xs font-medium text-slate-600 mb-1">İşlem Adı</label>
                    <input
                      value={customName}
                      onChange={(e) => setCustomName(e.target.value)}
                      placeholder="örn. Özel Estetik Dolgu"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Fiyat (TL)</label>
                    <input
                      type="number"
                      min={0}
                      value={customPrice}
                      onChange={(e) => setCustomPrice(e.target.value)}
                      placeholder="0"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm outline-none focus:border-blue-500"
                    />
                  </div>
                  <div className="sm:col-span-3 flex gap-1.5">
                    <button
                      type="button"
                      onClick={submitCustom}
                      disabled={!customName.trim() || customPrice === ''}
                      className="flex-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                    >
                      Ekle
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCustom(false)}
                      className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
                    >
                      İptal
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Color Legend Bar */}
      {summary.legend.length > 0 && (
        <div
          className={`rounded-xl border border-slate-200 bg-slate-50/70 ${
            printMode ? 'p-2.5' : 'p-3'
          }`}
        >
          <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Renk Göstergesi (Hizmet Dağılımı)
          </p>
          <div className="flex flex-wrap gap-2">
            {summary.legend.map((entry) => (
              <div
                key={entry.key}
                className="inline-flex items-center gap-2 rounded-lg border bg-white px-2.5 py-1.5 text-xs"
                style={{ borderColor: entry.color.border }}
              >
                <span
                  className="inline-block h-3.5 w-3.5 shrink-0 rounded"
                  style={{ backgroundColor: entry.color.hex }}
                />
                <div className="leading-tight">
                  <span className="font-semibold text-slate-800">{entry.treatment}</span>
                  <span className="ml-1.5 text-slate-500">
                    {entry.teeth.length > 0 ? `Diş: ${entry.teeth.join(', ')}` : 'Genel'}
                  </span>
                  <span className="ml-1.5 font-semibold text-slate-700">
                    · {entry.count} adet · {money(entry.totalPrice)}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default TreatmentDentalChart;
