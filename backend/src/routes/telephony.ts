import { Router, Response } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { asyncHandler } from '../middleware/asyncHandler';
import { authMiddleware, roleGuard, AuthRequest } from '../middleware/auth';
import { prisma } from '../lib/prisma';
import { asteriskAmi, ingestPbxEvent } from '../services/pbxService';
import { analyzeCallWithAi, resolveAiConfig, transcribeCallAudio } from '../services/aiAgent';
import { getLicenseState } from '../services/oklivaLicense';
import { decryptConfig, encryptConfig } from '../lib/secrets';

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
        whisperConfigured: Boolean(aiConfig),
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

// ==========================================
// VoIP / SIP Softphone Config Endpoints
// ==========================================

async function resolveDefaultSipSettings() {
  const integration = await prisma.integration.findFirst({
    where: { type: 'PBX_ASTERISK' as any, isActive: true },
    orderBy: { createdAt: 'desc' },
  });
  const cfg = integration ? decryptConfig(integration.config) : {};
  const wssUrl = String(cfg.wsServerUrl || process.env.PBX_WS_SERVER_URL || '').trim() || null;
  const sipDomain = String(cfg.sipDomain || cfg.host || cfg.amiHost || process.env.ASTERISK_AMI_HOST || '').trim() || null;
  const iceServers = Array.isArray(cfg.iceServers)
    ? cfg.iceServers
    : [{ urls: 'stun:stun.l.google.com:19302' }];
  return { wssUrl, sipDomain, iceServers };
}

router.get(
  '/sip-config',
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const [account, defaults] = await Promise.all([
      prisma.userSipAccount.findUnique({ where: { userId: req.user!.id } }),
      resolveDefaultSipSettings(),
    ]);
    const amiStatus = asteriskAmi.getStatus();

    if (!account || !account.isActive) {
      return res.json({
        success: true,
        data: {
          configured: false,
          sipExtension: null,
          sipUsername: null,
          sipPassword: null,
          sipDomain: defaults.sipDomain,
          wssUrl: defaults.wssUrl,
          displayName: null,
          iceServers: defaults.iceServers,
          fallbackClickToCall: Boolean(amiStatus.connected),
        },
      });
    }

    let sipPassword: string | null = null;
    if (account.sipPasswordEnc) {
      try {
        const decrypted = decryptConfig({ __encrypted: account.sipPasswordEnc });
        sipPassword = String(decrypted.password || '').trim() || null;
      } catch {
        sipPassword = null;
      }
    }

    res.json({
      success: true,
      data: {
        configured: Boolean(account.sipExtension && (account.wssUrl || defaults.wssUrl)),
        sipExtension: account.sipExtension,
        sipUsername: account.sipUsername || account.sipExtension,
        sipPassword,
        sipDomain: account.sipDomain || defaults.sipDomain,
        wssUrl: account.wssUrl || defaults.wssUrl,
        displayName: account.displayName || account.sipExtension,
        iceServers: Array.isArray(account.iceServers) ? account.iceServers : defaults.iceServers,
        fallbackClickToCall: Boolean(amiStatus.connected),
      },
    });
  })
);

router.get(
  '/users/sip',
  roleGuard('ADMIN'),
  asyncHandler(async (_req: AuthRequest, res: Response) => {
    const users = await prisma.user.findMany({
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        sipAccount: {
          select: {
            id: true,
            sipExtension: true,
            sipUsername: true,
            sipDomain: true,
            wssUrl: true,
            displayName: true,
            iceServers: true,
            isActive: true,
            sipPasswordEnc: true,
            updatedAt: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    });

    res.json({
      success: true,
      data: users.map((u) => ({
        userId: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        sip: u.sipAccount
          ? {
              id: u.sipAccount.id,
              sipExtension: u.sipAccount.sipExtension,
              sipUsername: u.sipAccount.sipUsername,
              sipDomain: u.sipAccount.sipDomain,
              wssUrl: u.sipAccount.wssUrl,
              displayName: u.sipAccount.displayName,
              iceServers: u.sipAccount.iceServers,
              isActive: u.sipAccount.isActive,
              hasPassword: Boolean(u.sipAccount.sipPasswordEnc),
              updatedAt: u.sipAccount.updatedAt,
            }
          : null,
      })),
    });
  })
);

router.put(
  '/users/:userId/sip',
  roleGuard('ADMIN'),
  asyncHandler(async (req: AuthRequest, res: Response) => {
    const targetUser = await prisma.user.findUnique({ where: { id: req.params.userId }, select: { id: true, name: true } });
    if (!targetUser) {
      return res.status(404).json({ success: false, message: 'Kullanıcı bulunamadı' });
    }

    const data = z
      .object({
        sipExtension: z.string().trim().min(1).max(40),
        sipUsername: z.string().trim().max(80).nullable().optional(),
        sipPassword: z.string().max(200).nullable().optional(),
        sipDomain: z.string().trim().max(200).nullable().optional(),
        wssUrl: z.string().trim().max(300).nullable().optional(),
        displayName: z.string().trim().max(120).nullable().optional(),
        iceServers: z.any().optional(),
        isActive: z.boolean().optional(),
      })
      .parse(req.body);

    const existing = await prisma.userSipAccount.findUnique({ where: { userId: targetUser.id } });
    const nextPasswordEnc =
      data.sipPassword !== undefined
        ? data.sipPassword
          ? encryptConfig({ password: data.sipPassword }).__encrypted
          : null
        : existing?.sipPasswordEnc ?? null;

    const saved = await prisma.userSipAccount.upsert({
      where: { userId: targetUser.id },
      create: {
        userId: targetUser.id,
        sipExtension: data.sipExtension,
        sipUsername: data.sipUsername || data.sipExtension,
        sipPasswordEnc: nextPasswordEnc,
        sipDomain: data.sipDomain || null,
        wssUrl: data.wssUrl || null,
        displayName: data.displayName || targetUser.name,
        iceServers: data.iceServers ?? undefined,
        isActive: data.isActive ?? true,
      },
      update: {
        sipExtension: data.sipExtension,
        ...(data.sipUsername !== undefined ? { sipUsername: data.sipUsername || null } : {}),
        ...(data.sipPassword !== undefined ? { sipPasswordEnc: nextPasswordEnc } : {}),
        ...(data.sipDomain !== undefined ? { sipDomain: data.sipDomain || null } : {}),
        ...(data.wssUrl !== undefined ? { wssUrl: data.wssUrl || null } : {}),
        ...(data.displayName !== undefined ? { displayName: data.displayName || null } : {}),
        ...(data.iceServers !== undefined ? { iceServers: data.iceServers ?? null } : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      select: {
        id: true,
        userId: true,
        sipExtension: true,
        sipUsername: true,
        sipDomain: true,
        wssUrl: true,
        displayName: true,
        iceServers: true,
        isActive: true,
        updatedAt: true,
      },
    });

    res.json({ success: true, data: { ...saved, hasPassword: Boolean(nextPasswordEnc) } });
  })
);

export default router;
