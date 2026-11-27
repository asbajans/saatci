import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { MessagingChannelType, MessageStatus } from '../types';

export const CHANNEL_LABEL: Record<MessagingChannelType, string> = {
  WHATSAPP: 'WhatsApp',
  MESSENGER: 'Messenger',
  INSTAGRAM: 'Instagram',
};

export const CHANNEL_ICON: Record<MessagingChannelType, string> = {
  WHATSAPP: '🟢',
  MESSENGER: '🔵',
  INSTAGRAM: '🟣',
};

export const CHANNEL_TONE: Record<MessagingChannelType, string> = {
  WHATSAPP: 'bg-emerald-100 text-emerald-700',
  MESSENGER: 'bg-blue-100 text-blue-700',
  INSTAGRAM: 'bg-violet-100 text-violet-700',
};

export const MESSAGE_STATUS_LABEL: Record<MessageStatus, string> = {
  RECEIVED: 'Alındı',
  QUEUED: 'Kuyrukta',
  SENT: 'Gönderildi',
  DELIVERED: 'Teslim edildi',
  READ: 'Okundu',
  FAILED: 'Başarısız',
};

export const CONVERSATION_STATUS_LABEL: Record<string, string> = {
  OPEN: 'Açık',
  PENDING: 'Beklemede',
  CLOSED: 'Kapalı',
};

export const useMessagingStatus = () =>
  useQuery({
    queryKey: ['messaging', 'status'],
    queryFn: async () => {
      const response = await api.get('/messaging/status');
      return Boolean(response.data?.data?.enabled);
    },
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

export const useMessagingEnabled = () => {
  const { data } = useMessagingStatus();
  return Boolean(data);
};
