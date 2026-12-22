import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { LicenseState } from '../types';

export function useLicense() {
  return useQuery({
    queryKey: ['license'],
    queryFn: async () => (await api.get('/license')).data.data as LicenseState,
    staleTime: 60_000,
    retry: false,
  });
}

export function useEntitlements() {
  const { data } = useLicense();
  const active =
    !data || !data.enforced
      ? true
      : data.configured && !['SUSPENDED', 'EXPIRED'].includes(data.status);

  return {
    loaded: Boolean(data),
    configured: Boolean(data?.configured),
    status: data?.status || 'UNCONFIGURED',
    whatsappQr: active && (data?.entitlements?.whatsappQr ?? true),
    messagingApi: active && (data?.entitlements?.messagingApi ?? true),
    aiAutoReply: active && (data?.entitlements?.aiAutoReply ?? true),
    aiTranscript: active && (data?.entitlements?.aiTranscript ?? true),
    aiAnalysis: active && (data?.entitlements?.aiAnalysis ?? true),
    pbxIntegration: active && (data?.entitlements?.pbxIntegration ?? true),
    voiceAiAgent: active && (data?.entitlements?.voiceAiAgent ?? true),
    mobileApp: active && (data?.entitlements?.mobileApp ?? true),
  };
}
