import { Router, Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import {
  getAutomationSettings,
  metaHubCompleteWhatsAppEmbeddedSignup,
  metaHubCreateDataset,
  metaHubDiagnose,
  metaHubDisconnect,
  metaHubFetchDatasets,
  metaHubGetDeliveries,
  metaHubGetStatus,
  metaHubSelectAssets,
  metaHubStartOAuth,
  metaHubSyncLeadsToLocal,
  metaHubSyncMessagesToLocal,
  saveAutomationSettings,
  syncMetaHubChannelsFromConnection,
} from '../services/metaHubClient';
import {
  applyAdRecommendation,
  generateAiAdsRecommendations,
  getCombinedAdsPerformanceReport,
} from '../services/aiAdsManager';

const router = Router();
router.use(authMiddleware);
router.use(roleGuard('ADMIN'));

router.get(
  '/status',
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const settings = await getAutomationSettings(true);
    let hub: any = null;
    let hubError: string | null = null;
    try {
      hub = await metaHubGetStatus();
      if (hub?.connection?.status === 'CONNECTED') {
        await syncMetaHubChannelsFromConnection(hub.connection).catch(() => {});
      }
    } catch (err) {
      hubError = err instanceof Error ? err.message : String(err);
    }
    res.json({ success: true, data: { settings, hub, hubError } });
  })
);

router.put(
  '/settings',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        metaHubMode: z.enum(['LOCAL', 'DUAL', 'HUB']).optional(),
        metaHubTestEventCode: z.string().trim().max(80).nullable().optional(),
        aiDebounceSeconds: z.coerce.number().int().min(0).max(30).optional(),
        aiTakeoverHours: z.coerce.number().int().min(0).max(72).optional(),
        aiWorkingHoursStart: z.string().trim().max(5).optional(),
        aiWorkingHoursEnd: z.string().trim().max(5).optional(),
        aiAfterHoursPrompt: z.string().max(1000).nullable().optional(),
        aiAdsMaxDailyBudget: z.coerce.number().min(100).max(1000000).optional(),
        aiAdsMaxBudgetStepPct: z.coerce.number().int().min(5).max(100).optional(),
      })
      .parse(req.body || {});
    const updated = await saveAutomationSettings(data);
    res.json({ success: true, data: updated });
  })
);

router.post(
  '/oauth/start',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        returnUrl: z.string().url().optional(),
        includeAdsManagement: z.boolean().optional(),
      })
      .parse(req.body || {});
    const data = await metaHubStartOAuth(body);
    res.json({ success: true, data });
  })
);

router.post(
  '/oauth/select-assets',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        pageId: z.string().trim().optional(),
        pageIds: z.array(z.string().trim()).optional(),
        igAccountId: z.string().trim().nullable().optional(),
        igAccountIds: z.array(z.string().trim()).optional(),
        adAccountId: z.string().trim().nullable().optional(),
        pixelId: z.string().trim().nullable().optional(),
        autoCreateDataset: z.boolean().optional(),
      })
      .parse(req.body || {});
    const data = await metaHubSelectAssets(body);
    res.json({ success: true, data });
  })
);

router.get(
  '/datasets',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const adAccountId = typeof req.query.adAccountId === 'string' ? req.query.adAccountId : undefined;
    const data = await metaHubFetchDatasets(adAccountId);
    res.json({ success: true, data });
  })
);

router.post(
  '/datasets/create',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        adAccountId: z.string().trim().nullable().optional(),
        name: z.string().trim().max(120).optional(),
      })
      .parse(req.body || {});
    const data = await metaHubCreateDataset(body);
    res.json({ success: true, data });
  })
);

router.get(
  '/diagnose',
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const data = await metaHubDiagnose();
    res.json({ success: true, data });
  })
);

router.post(
  '/messages/sync',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        platform: z.enum(['instagram', 'messenger', 'all']).default('all'),
        limit: z.coerce.number().int().min(3).max(25).optional(),
      })
      .parse(req.body || {});
    const data = await metaHubSyncMessagesToLocal(body);
    res.json({ success: true, data });
  })
);

router.post(
  '/whatsapp/embedded-signup',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        code: z.string().trim().optional(),
        wabaId: z.string().trim().min(3),
        phoneNumberId: z.string().trim().min(3),
        displayPhoneNumber: z.string().trim().optional(),
      })
      .parse(req.body || {});
    const data = await metaHubCompleteWhatsAppEmbeddedSignup(body);
    res.json({ success: true, data });
  })
);

router.post(
  '/disconnect',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z.object({ scope: z.enum(['all', 'whatsapp', 'page', 'ads']).default('all') }).parse(req.body || {});
    const data = await metaHubDisconnect(body.scope);
    res.json({ success: true, data });
  })
);

router.post(
  '/leads/sync',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z
      .object({
        since: z.string().optional(),
        limit: z.coerce.number().int().min(10).max(200).optional(),
      })
      .parse(req.body || {});
    const data = await metaHubSyncLeadsToLocal(body);
    res.json({ success: true, data });
  })
);

router.get(
  '/deliveries',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const limit = Math.min(100, Math.max(5, Number(req.query.limit || 25)));
    const data = await metaHubGetDeliveries(limit);
    res.json({ success: true, data });
  })
);

// AI Ads Manager
router.get(
  '/ads/report',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const datePreset = typeof req.query.datePreset === 'string' ? req.query.datePreset : 'last_30d';
    const since = typeof req.query.since === 'string' ? req.query.since : undefined;
    const until = typeof req.query.until === 'string' ? req.query.until : undefined;
    const data = await getCombinedAdsPerformanceReport({ datePreset, since, until });
    res.json({ success: true, data });
  })
);

router.get(
  '/ads/recommendations',
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const data = await prisma.adRecommendation.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    res.json({ success: true, data });
  })
);

router.post(
  '/ads/analyze',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const body = z.object({ datePreset: z.string().optional() }).parse(req.body || {});
    const data = await generateAiAdsRecommendations({ datePreset: body.datePreset || 'last_30d' });
    res.json({ success: true, data });
  })
);

router.post(
  '/ads/recommendations/:id/apply',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await applyAdRecommendation(req.params.id, req.user?.id);
    res.json({ success: true, data });
  })
);

router.post(
  '/ads/recommendations/:id/dismiss',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = await prisma.adRecommendation.update({
      where: { id: req.params.id },
      data: { status: 'DISMISSED' },
    });
    res.json({ success: true, data });
  })
);

export default router;
