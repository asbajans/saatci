import { Router, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import {
  getLicenseState,
  saveLicenseConfig,
  syncUsageToOkliva,
  verifyLicenseWithOkliva,
} from '../services/oklivaLicense';

const router = Router();

router.use(authMiddleware);

router.get(
  '/',
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const state = await getLicenseState();
    if (state.configured && !state.clinicCode) {
      void verifyLicenseWithOkliva().catch(() => {});
    }
    const envClinicCode = String(process.env.MOBILE_CLINIC_CODE || '').trim().toUpperCase() || null;
    res.json({
      success: true,
      data: {
        ...state,
        clinicCode: state.clinicCode || envClinicCode,
      },
    });
  })
);

router.put(
  '/config',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        clientKey: z.string().trim().optional(),
        panelUrl: z.string().trim().url().optional(),
        apiBaseUrl: z.string().trim().url().optional(),
        productCode: z.string().trim().min(2).max(40).optional(),
        clientName: z.string().trim().max(200).optional(),
        planName: z.string().trim().max(200).optional(),
        entitlements: z.record(z.boolean()).optional(),
        quotas: z
          .object({
            aiTokensLimit: z.number().int().min(0).nullable().optional(),
            aiRepliesLimit: z.number().int().min(0).nullable().optional(),
            transcriptMinutesLimit: z.number().int().min(0).nullable().optional(),
            callMinutesLimit: z.number().int().min(0).nullable().optional(),
            whatsappSessionsLimit: z.number().int().min(0).nullable().optional(),
          })
          .optional(),
      })
      .parse(req.body);

    const state = await saveLicenseConfig(data);
    res.json({ success: true, data: state });
  })
);

router.post(
  '/verify',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const state = await verifyLicenseWithOkliva();
    res.json({ success: true, data: state });
  })
);

router.post(
  '/sync-usage',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const result = await syncUsageToOkliva();
    const state = await getLicenseState(true);
    res.json({ success: true, data: { ...result, license: state } });
  })
);

router.get(
  '/usage',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit || 50)));
    const events = await prisma.usageMeterEvent.findMany({
      orderBy: { createdAt: 'desc' },
      take: limit,
    });
    const state = await getLicenseState();
    res.json({
      success: true,
      data: {
        monthlyTotals: state.localMonthlyUsage,
        quotas: state.quotas,
        unsyncedCount: state.unsyncedEventCount,
        events,
      },
    });
  })
);

export default router;
