import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useLicense } from '../../lib/license';
import { Button, Modal } from '../ui';
import { apiError } from '../../lib/format';

export const MobileAppQrModal: React.FC<{
  open: boolean;
  onClose: () => void;
  userRole?: string;
}> = ({ open, onClose, userRole }) => {
  const queryClient = useQueryClient();
  const { data: lic } = useLicense();
  const [refreshing, setRefreshing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  const clinicCode = lic?.clinicCode || '';
  const apiBase = (lic?.apiBaseUrl || 'https://okliva.com.tr/api/v1').replace(/\/+$/, '');
  const qrUrl = clinicCode ? `${apiBase}/licenses/clinic-qr?code=${encodeURIComponent(clinicCode)}` : '';

  const handleCopy = () => {
    if (!clinicCode) return;
    navigator.clipboard?.writeText(clinicCode);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleVerify = async () => {
    setRefreshing(true);
    setError('');
    try {
      await api.post('/license/verify');
      await queryClient.invalidateQueries({ queryKey: ['license'] });
    } catch (err) {
      setError(apiError(err));
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Okliva Mobil Uygulama"
      footer={<Button onClick={onClose}>Kapat</Button>}
    >
      {clinicCode ? (
        <div className="space-y-4 text-center">
          <p className="text-xs text-slate-500">
            Telefonunuzla aşağıdaki QR kodu tarayın veya klinik kodunu Okliva Mobil uygulamasına girin.
          </p>
          <div className="mx-auto inline-flex items-center justify-center rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
            <img src={qrUrl} alt={`Klinik QR ${clinicCode}`} className="h-56 w-56" />
          </div>
          <div className="flex items-center justify-center gap-2">
            <code className="rounded-lg bg-slate-100 px-4 py-2 font-mono text-lg font-bold tracking-widest text-slate-900">
              {clinicCode}
            </code>
            <Button size="sm" variant="secondary" onClick={handleCopy}>
              {copied ? 'Kopyalandı ✓' : 'Kopyala'}
            </Button>
          </div>
          <div className="rounded-xl bg-slate-50 p-3 text-left text-xs text-slate-600 space-y-1">
            <div>1. Okliva Mobil uygulamasını açın.</div>
            <div>2. <strong>QR Kod Okut</strong> ile bu kodu tarayın veya <strong>{clinicCode}</strong> yazın.</div>
            <div>3. Kendi CRM e-posta ve şifrenizle giriş yapın.</div>
          </div>
        </div>
      ) : (
        <div className="space-y-4 text-center py-2">
          <p className="text-sm text-slate-600">
            Bu klinik için <strong>Mobil Klinik Kodu</strong> henüz tanımlanmamış veya senkronize edilmemiş.
          </p>
          <p className="text-xs text-slate-500">
            Yöneticiniz Okliva Lisans Paneli&apos;nden klinik kodu atadıktan sonra QR kod burada tüm kullanıcılar için otomatik görünecektir.
          </p>
          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </div>
          )}
          {userRole === 'ADMIN' && (
            <Button onClick={handleVerify} disabled={refreshing} variant="secondary">
              {refreshing ? 'Senkronize ediliyor...' : 'Lisansı Yenile'}
            </Button>
          )}
        </div>
      )}
    </Modal>
  );
};
