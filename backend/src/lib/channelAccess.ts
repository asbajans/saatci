import { prisma } from './prisma';

/**
 * Returns null for ADMIN (unrestricted access to all channels),
 * or an array of accessible MessagingChannel IDs for non-ADMIN staff.
 */
export async function getAccessibleChannelIds(user: {
  id: string;
  role: string;
}): Promise<string[] | null> {
  if (user.role === 'ADMIN') return null;
  const rows = await prisma.messagingChannel.findMany({
    where: {
      isActive: true,
      OR: [
        { accessMode: 'ALL_STAFF' },
        { assignments: { some: { userId: user.id } } },
      ],
    },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export async function assertChannelAccess(
  user: { id: string; role: string },
  channelId: string
): Promise<void> {
  if (user.role === 'ADMIN') return;
  const ids = await getAccessibleChannelIds(user);
  if (!ids || !ids.includes(channelId)) {
    const err = new Error('Bu mesajlaşma kanalına erişim yetkiniz yok.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
}
