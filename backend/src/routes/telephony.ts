import { Router, Response } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { asteriskAmi, ingestPbxEvent } from '../services/pbxService';
import { analyzeCallWithAi, resolveAiConfig, transcribeCallAudio } from '../services/aiAgent';
import { getLicenseState } from '../services/oklivaLicense';

const router = Router();

router.use(authMiddleware);

router.get(
  '/status',
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const [aiConfig, license, pbxIntegrations, totalCalls, analyzedCalls, transcribedCalls] = await Promise.all([
      resolveAiConfig(),
      getLicenseState(),
      prisma.integration.findMany({
        where: { type: { in: ['PBX_ASTERISK', 'PBX_TWILIO', 'PBX_ZADARMA', 'AI_PROVIDER'] as any }, isActive: true },
        select: { id: true, name: true, type: true, isActive: true, lastEventAt: true },
      }),
      prisma.callLog.count(),
      prisma.callLog.count({ where: { aiAnalyzedAt: { not: null } } }),
      prisma.callLog.count({ where: { transcriptStatus: 'COMPLETED' } }),
    ]);

    res.json({
      success: true,
      data: {
        asteriskAmi: asteriskAmi.getStatus(),
        aiConfigured: Boolean(aiConfig),
        aiProvider: aiConfig?.provider || null,
        aiModel: aiConfig?.model || null,
        whisperConfigured: Boolean(aiConfig?.whisperUrl || process.env.WHISPER_SERVER_URL || aiConfig?.provider === 'openai' || process.env.OPENAI_API_KEY),
        integrations: pbxIntegrations,
        stats: { totalCalls, transcribedCalls, analyzedCalls },
        license: {
          status: license.status,
          pbxAllowed: license.entitlements.pbxIntegration,
          transcriptAllowed: license.entitlements.aiTranscript,
          aiAnalysisAllowed: license.entitlements.aiAnalysis,
          voiceAiAllowed: license.entitlements.voiceAiAgent,
        },
      },
    });
  })
);

router.get(
  '/calls',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const params = z
      .object({
        q: z.string().trim().optional(),
        status: z.enum(['RINGING', 'IN_PROGRESS', 'COMPLETED', 'MISSED', 'FAILED', 'VOICEMAIL']).optional(),
        direction: z.enum(['INBOUND', 'OUTBOUND']).optional(),
        sentiment: z.string().trim().optional(),
        page: z.coerce.number().int().min(1).optional(),
        pageSize: z.coerce.number().int().min(1).max(100).optional(),
      })
      .parse(req.query);

    const where: Prisma.CallLogWhereInput = {};
    if (params.status) where.status = params.status;
    if (params.direction) where.direction = params.direction;
    if (params.sentiment) where.aiSentiment = params.sentiment;
    if (params.q) {
      where.OR = [
        { fromNumber: { contains: params.q, mode: 'insensitive' } },
        { toNumber: { contains: params.q, mode: 'insensitive' } },
        { transcriptText: { contains: params.q, mode: 'insensitive' } },
        { aiSummary: { contains: params.q, mode: 'insensitive' } },
        { patient: { is: { name: { contains: params.q, mode: 'insensitive' } } } },
        { patient: { is: { surname: { contains: params.q, mode: 'insensitive' } } } },
        { lead: { is: { name: { contains: params.q, mode: 'insensitive' } } } },
      ];
    }

    const page = params.page ?? 1;
    const pageSize = params.pageSize ?? 30;

    const [total, calls] = await Promise.all([
      prisma.callLog.count({ where }),
      prisma.callLog.findMany({
        where,
        include: {
          patient: { select: { id: true, hastaNo: true, name: true, surname: true, phone: true } },
          lead: { select: { id: true, name: true, phone: true, status: true, source: true } },
          handledBy: { select: { id: true, name: true, role: true } },
        },
        orderBy: { startedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    res.json({
      success: true,
      data: calls,
      meta: { total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
    });
  })
);

router.get(
  '/calls/:id',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const call = await prisma.callLog.findUnique({
      where: { id: req.params.id },
      include: {
        patient: { select: { id: true, hastaNo: true, name: true, surname: true, phone: true } },
        lead: { select: { id: true, name: true, phone: true, status: true, source: true } },
        handledBy: { select: { id: true, name: true, role: true } },
      },
    });
    if (!call) return res.status(404).json({ success: false, message: 'Çağrı kaydı bulunamadı' });
    res.json({ success: true, data: call });
  })
);

router.post(
  '/calls',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        fromNumber: z.string().trim().min(3),
        toNumber: z.string().trim().optional().nullable(),
        direction: z.enum(['INBOUND', 'OUTBOUND']).default('INBOUND'),
        status: z.enum(['RINGING', 'IN_PROGRESS', 'COMPLETED', 'MISSED', 'FAILED', 'VOICEMAIL']).default('COMPLETED'),
        provider: z.string().trim().default('MANUAL'),
        routingMode: z.enum(['pbx', 'ai']).default('pbx'),
        durationSec: z.coerce.number().int().min(0).default(0),
        recordingUrl: z.string().trim().url().optional().nullable().or(z.literal('')),
        transcriptText: z.string().trim().optional().nullable(),
        notes: z.string().trim().optional().nullable(),
        autoAnalyze: z.boolean().optional(),
      })
      .parse(req.body);

    const call = await ingestPbxEvent({
      provider: data.provider,
      event: data.status === 'COMPLETED' ? 'completed' : 'newchannel',
      externalCallId: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      fromNumber: data.fromNumber,
      toNumber: data.toNumber || null,
      direction: data.direction,
      routingMode: data.routingMode,
      status: data.status,
      durationSec: data.durationSec,
      recordingUrl: data.recordingUrl || null,
      transcriptText: data.transcriptText || null,
    });

    if (call && (data.notes || req.user?.id)) {
      await prisma.callLog.update({
        where: { id: call.id },
        data: {
          handledById: req.user?.id || null,
          ...(data.notes ? { notes: data.notes } : {}),
        },
      });
    }

    let analysis = null;
    if (call && data.autoAnalyze && data.transcriptText) {
      try {
        analysis = await analyzeCallWithAi(call.id);
      } catch {
        // return call even if AI key not configured yet
      }
    }

    const fresh = call
      ? await prisma.callLog.findUnique({
          where: { id: call.id },
          include: {
            patient: { select: { id: true, hastaNo: true, name: true, surname: true, phone: true } },
            lead: { select: { id: true, name: true, phone: true, status: true } },
            handledBy: { select: { id: true, name: true, role: true } },
          },
        })
      : null;

    res.status(201).json({ success: true, data: fresh, analysis });
  })
);

router.post(
  '/calls/outbound',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        toNumber: z.string().trim().min(5),
        extension: z.string().trim().min(1),
        callerId: z.string().trim().optional(),
      })
      .parse(req.body);

    const result = await asteriskAmi.originate(data);
    const call = await ingestPbxEvent({
      provider: result.provider,
      event: 'newchannel',
      externalCallId: result.actionId,
      fromNumber: data.extension,
      toNumber: data.toNumber,
      extension: data.extension,
      direction: 'OUTBOUND',
      status: 'RINGING',
    });
    if (call && req.user?.id) {
      await prisma.callLog.update({ where: { id: call.id }, data: { handledById: req.user.id } });
    }
    res.status(201).json({ success: true, data: { ...result, call } });
  })
);

router.post(
  '/calls/:id/transcribe',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        recordingUrl: z.string().trim().url().optional(),
        language: z.string().trim().max(10).optional(),
        autoAnalyze: z.boolean().optional(),
      })
      .parse(req.body || {});

    const transcript = await transcribeCallAudio({
      callLogId: req.params.id,
      recordingUrl: data.recordingUrl,
      language: data.language,
    });

    let analysis = null;
    if (data.autoAnalyze) {
      analysis = await analyzeCallWithAi(req.params.id).catch(() => null);
    }

    res.json({ success: true, data: { ...transcript, analysis } });
  })
);

router.post(
  '/calls/:id/analyze',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const analysis = await analyzeCallWithAi(req.params.id);
    res.json({ success: true, data: analysis });
  })
);

router.patch(
  '/calls/:id',
  roleGuard('ADMIN', 'CALL_CENTER', 'SALES'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const data = z
      .object({
        notes: z.string().max(5000).nullable().optional(),
        transcriptText: z.string().max(50000).nullable().optional(),
        recordingUrl: z.string().trim().url().nullable().optional().or(z.literal('')),
        patientId: z.string().uuid().nullable().optional(),
        leadId: z.string().uuid().nullable().optional(),
      })
      .parse(req.body);

    const updated = await prisma.callLog.update({
      where: { id: req.params.id },
      data: {
        ...(data.notes !== undefined ? { notes: data.notes } : {}),
        ...(data.transcriptText !== undefined
          ? {
              transcriptText: data.transcriptText,
              transcriptStatus: data.transcriptText ? 'COMPLETED' : 'NONE',
            }
          : {}),
        ...(data.recordingUrl !== undefined ? { recordingUrl: data.recordingUrl || null } : {}),
        ...(data.patientId !== undefined ? { patientId: data.patientId } : {}),
        ...(data.leadId !== undefined ? { leadId: data.leadId } : {}),
      },
      include: {
        patient: { select: { id: true, hastaNo: true, name: true, surname: true, phone: true } },
        lead: { select: { id: true, name: true, phone: true, status: true } },
        handledBy: { select: { id: true, name: true, role: true } },
      },
    });
    res.json({ success: true, data: updated });
  })
);

router.post(
  '/pbx/reconnect',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    asteriskAmi.stop();
    await asteriskAmi.start();
    res.json({ success: true, data: asteriskAmi.getStatus() });
  })
);

export default router;
