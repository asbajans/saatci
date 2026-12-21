import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { Badge, Button, Card, Empty, Field, Input, LoadingText, Select, Table, Textarea } from '../ui';
import { apiError, dateTime } from '../../lib/format';

export const MetaHubPanel: React.FC = () => {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<{ tone: 'green' | 'red' | 'amber'; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [waForm, setWaForm] = useState({ wabaId: '', phoneNumberId: '', displayPhoneNumber: '', code: '' });
  const [assetForm, setAssetForm] = useState<{
    pageIds: string[];
    adAccountId: string;
    pixelId: string;
    manualPixelId: string;
  }>({ pageIds: [], adAccountId: '', pixelId: '', manualPixelId: '' });
  const [liveDatasets, setLiveDatasets] = useState<{ adAccountId: string | null; items: any[] } | null>(null);
  const [diagnoseResult, setDiagnoseResult] = useState<{ ok: boolean; checks: any[] } | null>(null);
  const [settingsForm, setSettingsForm] = useState({
    metaHubMode: 'LOCAL',
    metaHubTestEventCode: '',
    aiDebounceSeconds: 5,
    aiTakeoverHours: 4,
    aiWorkingHoursStart: '09:00',
    aiWorkingHoursEnd: '19:00',
    aiAfterHoursPrompt: '',
    aiAdsMaxDailyBudget: 5000,
    aiAdsMaxBudgetStepPct: 30,
  });

  const statusQuery = useQuery({
    queryKey: ['meta-hub-status'],
    queryFn: async () => (await api.get('/meta-hub/status')).data.data as any,
  });

  const deliveriesQuery = useQuery({
    queryKey: ['meta-hub-deliveries'],
    queryFn: async () => (await api.get('/meta-hub/deliveries?limit=20')).data.data as any[],
    enabled: Boolean(statusQuery.data?.hub?.hubConfigured),
  });

  const data = statusQuery.data;
  const hub = data?.hub;
  const conn = hub?.connection;
  const settings = data?.settings;
  const assets = conn?.availableAssets || { pages: [], adAccounts: [], pixels: [] };
  const connectedPages: any[] =
    Array.isArray(conn?.connectedPages) && conn.connectedPages.length > 0
      ? conn.connectedPages
      : conn?.pageId
        ? [{ id: conn.pageId, name: conn.pageName || conn.pageId }]
        : [];
  const connectedIgAccounts: any[] =
    Array.isArray(conn?.connectedIgAccounts) && conn.connectedIgAccounts.length > 0
      ? conn.connectedIgAccounts
      : conn?.igAccountId
        ? [{ id: conn.igAccountId, username: conn.igUsername || null, pageName: conn.pageName || null }]
        : [];

  // STRICT: Only display datasets that belong to the currently selected Ad Account (or its portfolio)!
  const selectedAdObj = assets.adAccounts.find((a: any) => a.id === assetForm.adAccountId) || null;
  const scopedPixels: any[] =
    liveDatasets && liveDatasets.adAccountId === (assetForm.adAccountId || null)
      ? liveDatasets.items
      : (assets.pixels || []).filter((p: any) => {
          if (!assetForm.adAccountId) return false;
          if (p.adAccountId === assetForm.adAccountId) return true;
          if (selectedAdObj?.businessId && p.businessId === selectedAdObj.businessId) return true;
          return false;
        });

  useEffect(() => {
    if (settings) {
      setSettingsForm({
        metaHubMode: settings.metaHubMode || 'LOCAL',
        metaHubTestEventCode: settings.metaHubTestEventCode || '',
        aiDebounceSeconds: settings.aiDebounceSeconds ?? 5,
        aiTakeoverHours: settings.aiTakeoverHours ?? 4,
        aiWorkingHoursStart: settings.aiWorkingHoursStart || '09:00',
        aiWorkingHoursEnd: settings.aiWorkingHoursEnd || '19:00',
        aiAfterHoursPrompt: settings.aiAfterHoursPrompt || '',
        aiAdsMaxDailyBudget: settings.aiAdsMaxDailyBudget ?? 5000,
        aiAdsMaxBudgetStepPct: settings.aiAdsMaxBudgetStepPct ?? 30,
      });
    }
  }, [settings]);

  useEffect(() => {
    if (conn) {
      const nextPageIds: string[] =
        Array.isArray(conn.selectedPageIds) && conn.selectedPageIds.length > 0
          ? conn.selectedPageIds
          : conn.pageId
            ? [conn.pageId]
            : [];
      setAssetForm((prev) => ({
        ...prev,
        pageIds: nextPageIds,
        adAccountId: conn.adAccountId || '',
        pixelId: conn.pixelId || '',
      }));
    }
  }, [conn?.pageId, conn?.adAccountId, conn?.pixelId, JSON.stringify(conn?.selectedPageIds || [])]);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['meta-hub-status'] });
    queryClient.invalidateQueries({ queryKey: ['meta-hub-deliveries'] });
    queryClient.invalidateQueries({ queryKey: ['meta-leads'] });
    queryClient.invalidateQueries({ queryKey: ['messaging'] });
  };

  const togglePageSelection = (id: string) => {
    setAssetForm((prev) => ({
      ...prev,
      pageIds: prev.pageIds.includes(id) ? prev.pageIds.filter((x) => x !== id) : [...prev.pageIds, id],
    }));
  };

  const fetchDatasetsForAccount = async (adAccountId?: string) => {
    if (!adAccountId) {
      setLiveDatasets({ adAccountId: null, items: [] });
      return;
    }
    setBusy('datasets');
    setNotice(null);
    try {
      const res = await api.get(`/meta-hub/datasets?adAccountId=${encodeURIComponent(adAccountId)}`);
      const d = res.data?.data;
      const items = d?.matchingDatasets || [];
      setLiveDatasets({ adAccountId, items });
      setAssetForm((prev) => ({
        ...prev,
        pixelId: items.some((p: any) => p.id === prev.pixelId) ? prev.pixelId : items[0]?.id || '',
      }));
      setNotice({
        tone: items.length > 0 ? 'green' : 'amber',
        text:
          items.length > 0
            ? `Bu reklam hesabı / portfolyoda ${items.length} yetkili veri seti bulundu.`
            : 'Bu reklam hesabı / portfolyoda veri seti bulunamadı. "+ Otomatik CRM Veri Seti Oluştur" butonunu kullanabilir veya Events Manager ID yapıştırabilirsiniz.',
      });
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const createDataset = async () => {
    setBusy('createDataset');
    setNotice(null);
    try {
      const res = await api.post('/meta-hub/datasets/create', {
        adAccountId: assetForm.adAccountId || undefined,
      });
      const created = res.data?.data?.dataset;
      if (created?.id) {
        setAssetForm((prev) => ({ ...prev, pixelId: created.id, manualPixelId: '' }));
        setLiveDatasets({ adAccountId: assetForm.adAccountId || null, items: [created, ...scopedPixels.filter((p) => p.id !== created.id)] });
        setNotice({
          tone: 'green',
          text: `Yeni CRM veri seti oluşturuldu ve bağlandı: ${created.name} (${created.id})`,
        });
      }
      refresh();
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const runDiagnose = async () => {
    setBusy('diagnose');
    setNotice(null);
    try {
      const res = await api.get('/meta-hub/diagnose');
      setDiagnoseResult(res.data?.data || null);
      setNotice({
        tone: res.data?.data?.ok ? 'green' : 'amber',
        text: res.data?.data?.ok
          ? 'Tüm canlı bağlantı kontrolleri başarılı.'
          : 'Bazı kontroller dikkat gerektiriyor; aşağıdaki listeyi inceleyin.',
      });
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const syncMessages = async () => {
    setBusy('messages');
    setNotice(null);
    try {
      const res = await api.post('/meta-hub/messages/sync', { platform: 'all', limit: 15 });
      const d = res.data?.data;
      setNotice({
        tone: 'green',
        text: `Tüm bağlı hesaplardan senkronizasyon tamamlandı: ${d?.conversations || 0} konuşma, ${d?.ingested || 0} yeni mesaj (${d?.duplicates || 0} zaten kayıtlı).`,
      });
      refresh();
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const startOAuth = async (includeAdsManagement = false) => {
    setBusy('oauth');
    setNotice(null);
    try {
      const returnUrl = `${window.location.origin}/integrations`;
      const res = await api.post('/meta-hub/oauth/start', { returnUrl, includeAdsManagement });
      const oauthUrl = res.data?.data?.oauthUrl;
      if (oauthUrl) {
        window.location.href = oauthUrl;
      } else {
        setNotice({ tone: 'red', text: 'OAuth URL üretilemedi.' });
      }
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const saveAssets = async () => {
    setBusy('assets');
    setNotice(null);
    try {
      const manual = assetForm.manualPixelId.trim();
      const chosenPixel = manual || assetForm.pixelId || null;
      const res = await api.post('/meta-hub/oauth/select-assets', {
        pageIds: assetForm.pageIds,
        adAccountId: assetForm.adAccountId || null,
        pixelId: chosenPixel,
        autoCreateDataset: !chosenPixel,
      });
      const warning = res.data?.data?.datasetWarning;
      const newConn = res.data?.data?.connection;
      if (newConn) {
        setAssetForm((prev) => ({
          ...prev,
          pixelId: newConn.pixelId || '',
          manualPixelId: '',
        }));
        if (assetForm.adAccountId) {
          const updatedPixels = (newConn.availableAssets?.pixels || []).filter(
            (p: any) => p.adAccountId === assetForm.adAccountId || p.id === newConn.pixelId
          );
          setLiveDatasets({ adAccountId: assetForm.adAccountId, items: updatedPixels });
        }
      }
      setNotice({
        tone: warning ? 'amber' : 'green',
        text: warning
          ? `Seçilen ${assetForm.pageIds.length} sayfa kaydedildi ancak veri seti uyarısı var: ${warning}`
          : `${assetForm.pageIds.length} sayfa ve bağlı Instagram hesapları kaydedildi, webhook abonelikleri kuruldu.`,
      });
      refresh();
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const connectWhatsApp = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('wa');
    setNotice(null);
    try {
      await api.post('/meta-hub/whatsapp/embedded-signup', {
        wabaId: waForm.wabaId.trim(),
        phoneNumberId: waForm.phoneNumberId.trim(),
        displayPhoneNumber: waForm.displayPhoneNumber.trim() || undefined,
        code: waForm.code.trim() || undefined,
      });
      setWaForm({ wabaId: '', phoneNumberId: '', displayPhoneNumber: '', code: '' });
      setNotice({ tone: 'green', text: 'WhatsApp Cloud API numarası Okliva Meta Hub üzerinden bağlandı.' });
      refresh();
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const syncLeads = async () => {
    setBusy('leads');
    setNotice(null);
    try {
      const res = await api.post('/meta-hub/leads/sync', { limit: 50 });
      const d = res.data?.data;
      setNotice({
        tone: 'green',
        text: `Hub lead senkronizasyonu tamamlandı: ${d?.created || 0} yeni lead (${d?.fetched || 0} kontrol edildi, ${d?.skipped || 0} mükerrer atlandı).`,
      });
      refresh();
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const disconnect = async (scope: 'all' | 'whatsapp' | 'page' | 'ads') => {
    if (!confirm('Bu Meta Hub bağlantısını kesmek istediğinizden emin misiniz?')) return;
    setBusy('disconnect');
    try {
      await api.post('/meta-hub/disconnect', { scope });
      setNotice({ tone: 'amber', text: 'Bağlantı kesildi.' });
      setDiagnoseResult(null);
      setLiveDatasets(null);
      refresh();
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('settings');
    setNotice(null);
    try {
      await api.put('/meta-hub/settings', {
        metaHubMode: settingsForm.metaHubMode,
        metaHubTestEventCode: settingsForm.metaHubTestEventCode.trim() || null,
        aiDebounceSeconds: Number(settingsForm.aiDebounceSeconds),
        aiTakeoverHours: Number(settingsForm.aiTakeoverHours),
        aiWorkingHoursStart: settingsForm.aiWorkingHoursStart,
        aiWorkingHoursEnd: settingsForm.aiWorkingHoursEnd,
        aiAfterHoursPrompt: settingsForm.aiAfterHoursPrompt.trim() || null,
        aiAdsMaxDailyBudget: Number(settingsForm.aiAdsMaxDailyBudget),
        aiAdsMaxBudgetStepPct: Number(settingsForm.aiAdsMaxBudgetStepPct),
      });
      setNotice({ tone: 'green', text: 'İkili mod ve AI otomasyon ayarları kaydedildi.' });
      refresh();
    } catch (err) {
      setNotice({ tone: 'red', text: apiError(err) });
    } finally {
      setBusy(null);
    }
  };

  if (statusQuery.isLoading) return <LoadingText text="Okliva Meta Hub durumu yükleniyor..." />;

  return (
    <div className="space-y-6">
      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm ${
            notice.tone === 'green'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : notice.tone === 'amber'
                ? 'border-amber-200 bg-amber-50 text-amber-800'
                : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      {data?.hubError && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          Okliva Hub erişim uyarısı: {data.hubError}
        </div>
      )}

      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">Tek Tıkla Okliva Meta Hub Bağlantısı</h3>
            <p className="text-xs text-slate-500 mt-1">
              Yetkilendirdiğiniz <strong>tüm Facebook Sayfaları ve Instagram hesapları</strong> otomatik olarak ayrı kanal
              halinde bağlanır; izin vermediğiniz diğer portfolyo varlıkları listelenmez.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button onClick={() => startOAuth(false)} disabled={busy !== null}>
              {busy === 'oauth' ? 'Yönlendiriliyor...' : 'Meta ile Bağlan (Dalga 1)'}
            </Button>
            <Button variant="secondary" onClick={() => startOAuth(true)} disabled={busy !== null}>
              + Reklam Yönetimi İzni (Dalga 2)
            </Button>
            <Button variant="secondary" onClick={runDiagnose} disabled={busy !== null}>
              {busy === 'diagnose' ? 'Test Ediliyor...' : 'Bağlantıyı Canlı Test Et'}
            </Button>
            <Button variant="secondary" onClick={syncMessages} disabled={busy !== null || connectedPages.length === 0}>
              {busy === 'messages' ? 'Çekiliyor...' : 'IG & Messenger Mesajlarını Çek'}
            </Button>
            <Button variant="secondary" onClick={syncLeads} disabled={busy !== null || connectedPages.length === 0}>
              {busy === 'leads' ? 'Çekiliyor...' : 'Hub Lead Çek'}
            </Button>
            {conn?.status && conn.status !== 'DISCONNECTED' && (
              <Button variant="secondary" onClick={() => disconnect('all')} disabled={busy !== null}>
                Bağlantıyı Kes
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-xl border border-slate-200 p-3 text-xs">
            <div className="text-slate-500">WhatsApp Cloud</div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {conn?.phoneNumberId ? (
                <Badge tone="green">{conn.displayPhoneNumber || 'Bağlı'}</Badge>
              ) : (
                <Badge tone="slate">Bağlı Değil</Badge>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 text-xs">
            <div className="text-slate-500">Facebook Sayfaları ({connectedPages.length})</div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {connectedPages.length > 0 ? (
                connectedPages.map((p: any) => (
                  <Badge key={p.id} tone="green">
                    {p.name}
                  </Badge>
                ))
              ) : (
                <Badge tone="slate">Bağlı Değil</Badge>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 text-xs">
            <div className="text-slate-500">Instagram DM ({connectedIgAccounts.length})</div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {connectedIgAccounts.length > 0 ? (
                connectedIgAccounts.map((ig: any) => (
                  <Badge key={ig.id} tone="green">
                    {ig.username ? `@${ig.username}` : ig.pageName || ig.id}
                  </Badge>
                ))
              ) : (
                <Badge tone="slate">Bağlı Değil</Badge>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 text-xs">
            <div className="text-slate-500">CAPI Pixel / Veri Seti</div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {conn?.pixelId ? (
                <Badge tone="green">
                  {conn.pixelName || conn.pixelId} ({conn.pixelId})
                </Badge>
              ) : (
                <Badge tone="slate">Seçilmedi</Badge>
              )}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 p-3 text-xs">
            <div className="text-slate-500">Reklam Hesabı</div>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {conn?.adAccountId ? (
                <Badge tone="green">
                  {conn.adAccountName || conn.adAccountId} {conn.hasAdsManagement ? '(Yönetim)' : '(Okuma)'}
                </Badge>
              ) : (
                <Badge tone="slate">Bağlı Değil</Badge>
              )}
            </div>
          </div>
        </div>

        {diagnoseResult && (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-slate-900">Canlı Bağlantı Tanılama Sonuçları</h4>
              <Badge tone={diagnoseResult.ok ? 'green' : 'amber'}>
                {diagnoseResult.ok ? 'Tüm Kontroller Yeşil' : 'Kontrol Gerekli'}
              </Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {diagnoseResult.checks.map((c: any) => (
                <div key={c.key} className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800">{c.label}</span>
                    <Badge tone={c.ok ? 'green' : 'red'}>{c.ok ? 'OK' : 'EKSİK'}</Badge>
                  </div>
                  <p className="mt-1 text-slate-600">{c.detail}</p>
                </div>
              ))}
            </div>
          </div>
        )}

        {(assets.pages.length > 0 || assets.adAccounts.length > 0) && (
          <div className="rounded-xl border border-blue-200 bg-blue-50/50 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-semibold text-slate-900">Yetkili Varlıklar & Veri Seti Yönetimi</h4>
                <p className="text-xs text-slate-600">
                  Birden fazla sayfa / Instagram hesabı seçebilirsiniz; hepsi ayrı kanal etiketiyle gelen kutusuna düşer.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => fetchDatasetsForAccount(assetForm.adAccountId)}
                  disabled={busy !== null || !assetForm.adAccountId}
                >
                  {busy === 'datasets' ? 'Taranıyor...' : 'Veri Setlerini Yenile'}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={createDataset}
                  disabled={busy !== null || !assetForm.adAccountId}
                >
                  {busy === 'createDataset' ? 'Oluşturuluyor...' : '+ Otomatik CRM Veri Seti Oluştur'}
                </Button>
                <Button size="sm" onClick={saveAssets} disabled={busy !== null}>
                  Seçimi Kaydet & Tümüne Abone Ol
                </Button>
              </div>
            </div>

            {assets.pages.length > 0 && (
              <div>
                <div className="text-xs font-semibold text-slate-700 mb-2">
                  Bağlı Facebook Sayfaları & Instagram Hesapları ({assetForm.pageIds.length}/{assets.pages.length} seçili)
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {assets.pages.map((p: any) => {
                    const checked = assetForm.pageIds.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className={`flex items-start gap-2 rounded-lg border px-3 py-2 text-xs cursor-pointer transition ${
                          checked ? 'border-blue-400 bg-white shadow-sm' : 'border-slate-200 bg-white/60 hover:bg-white'
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={checked}
                          onChange={() => togglePageSelection(p.id)}
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">{p.name}</div>
                          <div className="text-slate-500 truncate">
                            {p.igUsername ? `IG: @${p.igUsername}` : p.igAccountId ? `IG ID: ${p.igAccountId}` : 'Bağlı IG yok'}
                            {p.businessName ? ` · ${p.businessName}` : ''}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Field label="Yetkili Meta Reklam Hesabı">
                <Select
                  value={assetForm.adAccountId}
                  onChange={(e) => {
                    const nextAd = e.target.value;
                    setAssetForm((prev) => ({ ...prev, adAccountId: nextAd, pixelId: '', manualPixelId: '' }));
                    void fetchDatasetsForAccount(nextAd);
                  }}
                >
                  <option value="">Seçiniz...</option>
                  {assets.adAccounts.map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.name} {a.businessName ? `[${a.businessName}]` : ''} ({a.currency || 'TRY'})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label={`Seçili Hesap Veri Setleri (${scopedPixels.length})`}>
                <Select
                  value={assetForm.pixelId}
                  onChange={(e) => setAssetForm({ ...assetForm, pixelId: e.target.value, manualPixelId: '' })}
                >
                  <option value="">{scopedPixels.length > 0 ? 'Veri seti seçin...' : 'Bu hesapta veri seti bulunamadı'}</option>
                  {scopedPixels.map((px: any) => (
                    <option key={px.id} value={px.id}>
                      {px.name} ({px.id})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Manuel Veri Seti / Pixel ID (opsiyonel)">
                <Input
                  value={assetForm.manualPixelId}
                  onChange={(e) => setAssetForm({ ...assetForm, manualPixelId: e.target.value })}
                  placeholder="Events Manager ID yapıştırın"
                />
              </Field>
            </div>
          </div>
        )}

        <form onSubmit={connectWhatsApp} className="rounded-xl border border-slate-200 p-4 space-y-3">
          <div>
            <h4 className="text-sm font-semibold text-slate-900">WhatsApp Cloud API (Embedded Signup Bağlantısı)</h4>
            <p className="text-xs text-slate-500">
              Meta Embedded Signup tamamlandığında dönen WABA ID, Phone Number ID ve (varsa) tek kullanımlık kodu girerek
              numarayı Hub'a bağlayın.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Field label="WABA ID *">
              <Input
                required
                value={waForm.wabaId}
                onChange={(e) => setWaForm({ ...waForm, wabaId: e.target.value })}
                placeholder="1234567890"
              />
            </Field>
            <Field label="Phone Number ID *">
              <Input
                required
                value={waForm.phoneNumberId}
                onChange={(e) => setWaForm({ ...waForm, phoneNumberId: e.target.value })}
                placeholder="1098765432"
              />
            </Field>
            <Field label="Görünen Numara">
              <Input
                value={waForm.displayPhoneNumber}
                onChange={(e) => setWaForm({ ...waForm, displayPhoneNumber: e.target.value })}
                placeholder="+90 532 ..."
              />
            </Field>
            <Field label="OAuth Code (opsiyonel)">
              <Input
                value={waForm.code}
                onChange={(e) => setWaForm({ ...waForm, code: e.target.value })}
                placeholder="Embedded Signup code"
              />
            </Field>
          </div>
          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={busy !== null}>
              {busy === 'wa' ? 'Bağlanıyor...' : 'WhatsApp Cloud Bağla'}
            </Button>
          </div>
        </form>
      </Card>

      <Card className="p-6">
        <form onSubmit={saveSettings} className="space-y-4">
          <div>
            <h3 className="text-lg font-semibold text-slate-900">Sıfır Kesintili Geçiş Modu & AI Otomasyon Ayarları</h3>
            <p className="text-xs text-slate-500 mt-1">
              Aktif reklamlarınız varsa önce <strong>İkili Geçiş (DUAL)</strong> modunda doğrulama yapıp ardından{' '}
              <strong>Okliva Hub (HUB)</strong> moduna geçin.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Field label="Meta Çalışma Modu">
              <Select
                value={settingsForm.metaHubMode}
                onChange={(e) => setSettingsForm({ ...settingsForm, metaHubMode: e.target.value })}
              >
                <option value="LOCAL">LOCAL — Sadece Mevcut Yerel Token</option>
                <option value="DUAL">DUAL — İkili Geçiş (Yerel + Hub)</option>
                <option value="HUB">HUB — Sadece Okliva Meta Hub</option>
              </Select>
            </Field>
            <Field label="CAPI Test Event Code (opsiyonel)">
              <Input
                value={settingsForm.metaHubTestEventCode}
                onChange={(e) => setSettingsForm({ ...settingsForm, metaHubTestEventCode: e.target.value })}
                placeholder="TEST12345"
              />
            </Field>
            <Field label="AI Yazışma Bekleme (sn)">
              <Input
                type="number"
                min={0}
                max={30}
                value={settingsForm.aiDebounceSeconds}
                onChange={(e) => setSettingsForm({ ...settingsForm, aiDebounceSeconds: Number(e.target.value) })}
              />
            </Field>
            <Field label="İnsan Devralma Süresi (saat)">
              <Input
                type="number"
                min={0}
                max={72}
                value={settingsForm.aiTakeoverHours}
                onChange={(e) => setSettingsForm({ ...settingsForm, aiTakeoverHours: Number(e.target.value) })}
              />
            </Field>
            <Field label="Mesai Başlangıç">
              <Input
                value={settingsForm.aiWorkingHoursStart}
                onChange={(e) => setSettingsForm({ ...settingsForm, aiWorkingHoursStart: e.target.value })}
                placeholder="09:00"
              />
            </Field>
            <Field label="Mesai Bitiş">
              <Input
                value={settingsForm.aiWorkingHoursEnd}
                onChange={(e) => setSettingsForm({ ...settingsForm, aiWorkingHoursEnd: e.target.value })}
                placeholder="19:00"
              />
            </Field>
            <Field label="AI Reklam Maks Günlük Bütçe (₺)">
              <Input
                type="number"
                min={100}
                value={settingsForm.aiAdsMaxDailyBudget}
                onChange={(e) => setSettingsForm({ ...settingsForm, aiAdsMaxDailyBudget: Number(e.target.value) })}
              />
            </Field>
            <Field label="AI Reklam Maks Adım Değişimi (%)">
              <Input
                type="number"
                min={5}
                max={100}
                value={settingsForm.aiAdsMaxBudgetStepPct}
                onChange={(e) => setSettingsForm({ ...settingsForm, aiAdsMaxBudgetStepPct: Number(e.target.value) })}
              />
            </Field>
          </div>
          <Field label="Mesai Dışı Ek AI Talimatı (opsiyonel)">
            <Textarea
              rows={2}
              value={settingsForm.aiAfterHoursPrompt}
              onChange={(e) => setSettingsForm({ ...settingsForm, aiAfterHoursPrompt: e.target.value })}
              placeholder="Örn: Şu an kliniğimiz kapalıdır, sabah 09:00'dan itibaren randevunuzu teyit edeceğiz."
            />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" disabled={busy !== null}>
              {busy === 'settings' ? 'Kaydediliyor...' : 'Ayarları Kaydet'}
            </Button>
          </div>
        </form>
      </Card>

      <Card>
        <div className="px-6 py-4 border-b border-slate-200">
          <h3 className="font-semibold text-slate-900">Son Hub Webhook Teslimatları</h3>
          <p className="text-xs text-slate-500 mt-1">okliva.com.tr üzerinden bu kliniğe yönlendirilen olaylar</p>
        </div>
        <div className="overflow-x-auto">
          <Table head={['Tarih', 'Nesne', 'Varlık ID', 'Durum', 'HTTP', 'Hata']}>
            {(deliveriesQuery.data || []).map((row: any) => (
              <tr key={row.id}>
                <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{dateTime(row.createdAt)}</td>
                <td className="px-4 py-3 text-slate-700">{row.objectType}</td>
                <td className="px-4 py-3 text-xs text-slate-500">{row.assetId || '-'}</td>
                <td className="px-4 py-3">
                  <Badge tone={row.status === 'DELIVERED' ? 'green' : row.status === 'FAILED' ? 'red' : 'amber'}>
                    {row.status}
                  </Badge>
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">{row.httpStatus || '-'}</td>
                <td className="px-4 py-3 text-xs text-red-600 max-w-xs truncate">{row.error || '-'}</td>
              </tr>
            ))}
          </Table>
        </div>
        {(deliveriesQuery.data || []).length === 0 && <Empty title="Henüz Hub webhook teslimatı yok" />}
      </Card>
    </div>
  );
};
