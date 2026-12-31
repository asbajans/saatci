import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard } from '../middleware/auth';
import { prisma } from '../lib/prisma';

const router = Router();

router.use(authMiddleware);

router.get(
  '/services',
  asyncHandler(async (req: Request, res: Response) => {
    const where: Record<string, unknown> = { isActive: true };
    if (req.query.category) where.category = String(req.query.category);

    const services = await prisma.service.findMany({
      where,
      orderBy: [{ isFavorite: 'desc' }, { category: 'asc' }, { name: 'asc' }],
    });
    res.json({ success: true, data: services });
  })
);

router.patch(
  '/services/:id/favorite',
  roleGuard('ADMIN', 'SALES', 'DENTIST', 'BANKO'),
  asyncHandler(async (req: Request, res: Response) => {
    const data = z
      .object({
        isFavorite: z.boolean().optional(),
        visualType: z.string().max(40).nullable().optional(),
      })
      .parse(req.body || {});

    const existing = await prisma.service.findUnique({ where: { id: req.params.id } });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Hizmet bulunamadı' });
    }

    const service = await prisma.service.update({
      where: { id: req.params.id },
      data: {
        ...(data.isFavorite !== undefined ? { isFavorite: data.isFavorite } : {}),
        ...(data.visualType !== undefined ? { visualType: data.visualType || null } : {}),
      },
    });
    res.json({ success: true, data: service });
  })
);

router.get(
  '/tariffs',
  asyncHandler(async (_req: Request, res: Response) => {
    const tariffs = await prisma.tariff.findMany({
      where: { isActive: true },
      select: {
        id: true,
        name: true,
        year: true,
        type: true,
        effectiveDate: true,
        _count: { select: { items: true } },
      },
      orderBy: [{ year: 'desc' }, { effectiveDate: 'desc' }],
    });
    res.json({ success: true, data: tariffs });
  })
);

router.get(
  '/dentists',
  asyncHandler(async (_req: Request, res: Response) => {
    const dentists = await prisma.user.findMany({
      where: { role: 'DENTIST' },
      select: {
        id: true,
        name: true,
        email: true,
        dentistProfile: true,
      },
      orderBy: { name: 'asc' },
    });
    res.json({ success: true, data: dentists });
  })
);

router.get(
  '/service-categories',
  asyncHandler(async (_req: Request, res: Response) => {
    const categories = await prisma.service.findMany({
      where: { isActive: true },
      select: { category: true },
      distinct: ['category'],
      orderBy: { category: 'asc' },
    });
    res.json({ success: true, data: categories.map((item) => item.category) });
  })
);

export default router;
