import { Router, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';

const router = Router();

router.use(authMiddleware);

router.post(
  '/devices',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        expoPushToken: z.string().trim().min(5).max(300).optional().nullable(),
        apnsVoipToken: z.string().trim().min(5).max(300).optional().nullable(),
        fcmToken: z.string().trim().min(5).max(400).optional().nullable(),
        platform: z.enum(['ios', 'android', 'web']).default('android'),
        deviceName: z.string().trim().max(120).optional().nullable(),
        appVersion: z.string().trim().max(40).optional().nullable(),
        locale: z.string().trim().max(10).optional().nullable(),
      })
      .parse(req.body);

    if (!data.expoPushToken && !data.apnsVoipToken && !data.fcmToken) {
      return res.status(400).json({
        success: false,
        message: 'En az bir bildirim token değeri (expoPushToken, apnsVoipToken veya fcmToken) gereklidir.',
      });
    }

    let device;
    if (data.expoPushToken) {
      device = await prisma.userDevice.upsert({
        where: { expoPushToken: data.expoPushToken },
        create: {
          userId: req.user!.id,
          expoPushToken: data.expoPushToken,
          apnsVoipToken: data.apnsVoipToken || null,
          fcmToken: data.fcmToken || null,
          platform: data.platform,
          deviceName: data.deviceName || null,
          appVersion: data.appVersion || null,
          locale: data.locale || 'tr',
          isActive: true,
          lastSeenAt: new Date(),
        },
        update: {
          userId: req.user!.id,
          ...(data.apnsVoipToken !== undefined ? { apnsVoipToken: data.apnsVoipToken || null } : {}),
          ...(data.fcmToken !== undefined ? { fcmToken: data.fcmToken || null } : {}),
          platform: data.platform,
          ...(data.deviceName !== undefined ? { deviceName: data.deviceName || null } : {}),
          ...(data.appVersion !== undefined ? { appVersion: data.appVersion || null } : {}),
          ...(data.locale !== undefined ? { locale: data.locale || 'tr' } : {}),
          isActive: true,
          lastSeenAt: new Date(),
        },
      });
    } else {
      const existing = data.apnsVoipToken
        ? await prisma.userDevice.findFirst({ where: { userId: req.user!.id, apnsVoipToken: data.apnsVoipToken } })
        : null;
      device = existing
        ? await prisma.userDevice.update({
            where: { id: existing.id },
            data: {
              ...(data.fcmToken !== undefined ? { fcmToken: data.fcmToken || null } : {}),
              platform: data.platform,
              ...(data.deviceName !== undefined ? { deviceName: data.deviceName || null } : {}),
              ...(data.appVersion !== undefined ? { appVersion: data.appVersion || null } : {}),
              ...(data.locale !== undefined ? { locale: data.locale || 'tr' } : {}),
              isActive: true,
              lastSeenAt: new Date(),
            },
          })
        : await prisma.userDevice.create({
            data: {
              userId: req.user!.id,
              expoPushToken: null,
              apnsVoipToken: data.apnsVoipToken || null,
              fcmToken: data.fcmToken || null,
              platform: data.platform,
              deviceName: data.deviceName || null,
              appVersion: data.appVersion || null,
              locale: data.locale || 'tr',
              isActive: true,
              lastSeenAt: new Date(),
            },
          });
    }

    res.status(201).json({ success: true, data: device });
  })
);

router.delete(
  '/devices',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        expoPushToken: z.string().trim().optional(),
        apnsVoipToken: z.string().trim().optional(),
      })
      .parse(req.body || {});

    if (data.expoPushToken || data.apnsVoipToken) {
      await prisma.userDevice.updateMany({
        where: {
          userId: req.user!.id,
          OR: [
            ...(data.expoPushToken ? [{ expoPushToken: data.expoPushToken }] : []),
            ...(data.apnsVoipToken ? [{ apnsVoipToken: data.apnsVoipToken }] : []),
          ],
        },
        data: { isActive: false },
      });
    } else {
      await prisma.userDevice.updateMany({
        where: { userId: req.user!.id },
        data: { isActive: false },
      });
    }

    res.json({ success: true, data: { removed: true } });
  })
);

router.get(
  '/',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const limit = Math.min(100, Math.max(1, Number(req.query.limit || 50)));
    const unreadOnly = req.query.unreadOnly === '1' || req.query.unreadOnly === 'true';

    const where = {
      userId: req.user!.id,
      ...(unreadOnly ? { readAt: null } : {}),
    };

    const [items, unreadCount] = await Promise.all([
      prisma.notification.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
      prisma.notification.count({
        where: { userId: req.user!.id, readAt: null },
      }),
    ]);

    res.json({
      success: true,
      data: items,
      meta: { unreadCount, count: items.length },
    });
  })
);

router.post(
  '/:id/read',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const updated = await prisma.notification.updateMany({
      where: { id: req.params.id, userId: req.user!.id },
      data: { readAt: new Date() },
    });
    if (updated.count === 0) {
      return res.status(404).json({ success: false, message: 'Bildirim bulunamadı' });
    }
    res.json({ success: true, data: { read: true } });
  })
);

router.post(
  '/read-all',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const updated = await prisma.notification.updateMany({
      where: { userId: req.user!.id, readAt: null },
      data: { readAt: new Date() },
    });
    res.json({ success: true, data: { updated: updated.count } });
  })
);

export default router;
