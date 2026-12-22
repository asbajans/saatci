import * as net from 'node:net';
import { CallDirection, CallStatus } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { decryptConfig } from '../lib/secrets';
import { findPatientByPhone, lastTenDigits, normalizePhoneForCrm } from '../lib/messaging';
import { assertFeatureAllowed, recordUsage } from './oklivaLicense';
import { analyzeCallWithAi, transcribeCallAudio } from './aiAgent';
import { notifyRoles } from './pushNotifications';

export type AsteriskAmiConfig = {
  host: string;
  port: number;
  username: string;
  secret: string;
  context?: string;
  wsServerUrl?: string;
};

async function resolveAmiConfig(): Promise<AsteriskAmiConfig | null> {
  const integration = await prisma.integration.findFirst({
    where: { type: 'PBX_ASTERISK' as any, isActive: true },
    orderBy: { createdAt: 'desc' },
  });
  if (integration) {
    const cfg = decryptConfig(integration.config);
    const host = String(cfg.host || cfg.amiHost || '').trim();
    const username = String(cfg.username || cfg.amiUser || '').trim();
    const secret = String(cfg.secret || cfg.amiSecret || '').trim();
    const port = Number(cfg.port || cfg.amiPort || 5038);
    if (host && username && secret) {
      return {
        host,
        port: Number.isFinite(port) ? port : 5038,
        username,
        secret,
        context: cfg.context ? String(cfg.context) : 'from-internal',
        wsServerUrl: cfg.wsServerUrl ? String(cfg.wsServerUrl).trim().replace(/\/+$/, '') : undefined,
      };
    }
  }

  const host = String(process.env.ASTERISK_AMI_HOST || '').trim();
  const username = String(process.env.ASTERISK_AMI_USER || '').trim();
  const secret = String(process.env.ASTERISK_AMI_SECRET || '').trim();
  const port = Number(process.env.ASTERISK_AMI_PORT || 5038);
  if (host && username && secret) {
    return {
      host,
      port: Number.isFinite(port) ? port : 5038,
      username,
      secret,
      context: process.env.ASTERISK_CONTEXT || 'from-internal',
      wsServerUrl: process.env.PBX_WS_SERVER_URL?.trim().replace(/\/+$/, '') || undefined,
    };
  }
  return null;
}

async function matchPatientAndLead(phone?: string | null) {
  const normalized = normalizePhoneForCrm(phone);
  const last10 = lastTenDigits(normalized);
  if (!last10) return { patientId: null, leadId: null };

  const [patient, lead] = await Promise.all([
    findPatientByPhone(normalized),
    prisma.lead.findFirst({
      where: { phone: { contains: last10 } },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    }),
  ]);
  return { patientId: patient?.id || null, leadId: lead?.id || null };
}

export async function ingestPbxEvent(params: {
  provider: string;
  event: string;
  externalCallId: string;
  fromNumber: string;
  toNumber?: string | null;
  extension?: string | null;
  direction?: CallDirection;
  routingMode?: string;
  status?: CallStatus;
  durationSec?: number;
  recordingUrl?: string | null;
  transcriptText?: string | null;
  rawPayload?: unknown;
}) {
  const externalCallId = String(params.externalCallId || '').trim();
  if (!externalCallId) return null;

  const ev = String(params.event || '').toLowerCase();
  const from = normalizePhoneForCrm(params.fromNumber) || params.fromNumber || 'Bilinmiyor';
  const to = params.toNumber ? normalizePhoneForCrm(params.toNumber) || params.toNumber : null;

  const existing = await prisma.callLog.findUnique({ where: { externalCallId } });
  const matchPhone = params.direction === 'OUTBOUND' ? to || from : from;
  const matched = existing?.patientId || existing?.leadId ? { patientId: existing.patientId, leadId: existing.leadId } : await matchPatientAndLead(matchPhone);

  let nextStatus: CallStatus = params.status || existing?.status || 'RINGING';
  const now = new Date();
  let answeredAt = existing?.answeredAt || null;
  let endedAt = existing?.endedAt || null;

  if (ev.includes('hangup') || ev.includes('completed') || ev.includes('end') || ev === 'notify_end') {
    endedAt = now;
    nextStatus = params.status || (answeredAt || (params.durationSec && params.durationSec > 0) ? 'COMPLETED' : 'MISSED');
  } else if (ev.includes('answer') || ev.includes('bridge') || ev.includes('in-progress') || ev === 'newstate_up') {
    answeredAt = answeredAt || now;
    nextStatus = 'IN_PROGRESS';
  } else if (ev.includes('fail') || ev.includes('busy') || ev.includes('no-answer')) {
    endedAt = now;
    nextStatus = ev.includes('no-answer') ? 'MISSED' : 'FAILED';
  }

  const computedDuration =
    typeof params.durationSec === 'number' && params.durationSec >= 0
      ? Math.round(params.durationSec)
      : endedAt && (answeredAt || existing?.startedAt)
        ? Math.max(0, Math.round((endedAt.getTime() - (answeredAt || existing!.startedAt).getTime()) / 1000))
        : existing?.durationSec || 0;

  const call = await prisma.callLog.upsert({
    where: { externalCallId },
    create: {
      externalCallId,
      provider: params.provider.toUpperCase(),
      direction: params.direction || 'INBOUND',
      status: nextStatus,
      fromNumber: from,
      toNumber: to,
      extension: params.extension || null,
      routingMode: params.routingMode || 'pbx',
      startedAt: now,
      answeredAt,
      endedAt,
      durationSec: computedDuration,
      recordingUrl: params.recordingUrl || null,
      transcriptText: params.transcriptText || null,
      transcriptStatus: params.transcriptText ? 'COMPLETED' : 'NONE',
      patientId: matched.patientId,
      leadId: matched.leadId,
      rawPayload: (params.rawPayload as any) ?? undefined,
    },
    update: {
      status: nextStatus,
      ...(to && !existing?.toNumber ? { toNumber: to } : {}),
      ...(params.extension ? { extension: params.extension } : {}),
      ...(params.routingMode ? { routingMode: params.routingMode } : {}),
      ...(answeredAt ? { answeredAt } : {}),
      ...(endedAt ? { endedAt } : {}),
      durationSec: computedDuration,
      ...(params.recordingUrl ? { recordingUrl: params.recordingUrl } : {}),
      ...(params.transcriptText ? { transcriptText: params.transcriptText, transcriptStatus: 'COMPLETED' } : {}),
      ...(matched.patientId && !existing?.patientId ? { patientId: matched.patientId } : {}),
      ...(matched.leadId && !existing?.leadId ? { leadId: matched.leadId } : {}),
      rawPayload: (params.rawPayload as any) ?? undefined,
    },
  });

  // Push notifications for inbound ringing & missed calls
  if (!existing && call.direction === 'INBOUND' && call.status === 'RINGING') {
    void notifyRoles({
      roles: ['ADMIN', 'CALL_CENTER', 'SALES'],
      type: 'INCOMING_CALL',
      title: 'Gelen Çağrı',
      body: `${from}${params.extension ? ` · Dahili ${params.extension}` : ''}`,
      data: {
        screen: 'call',
        callId: call.id,
        fromNumber: from,
        patientId: call.patientId || undefined,
        leadId: call.leadId || undefined,
      },
    });
  } else if (call.status === 'MISSED' && existing?.status !== 'MISSED') {
    void notifyRoles({
      roles: ['ADMIN', 'CALL_CENTER', 'SALES'],
      type: 'MISSED_CALL',
      title: 'Cevapsız Çağrı',
      body: `${from} cevapsız kaldı`,
      data: {
        screen: 'call',
        callId: call.id,
        fromNumber: from,
        patientId: call.patientId || undefined,
        leadId: call.leadId || undefined,
      },
    });
  }

  // Meter PBX usage when call completes
  if (endedAt && !existing?.endedAt && computedDuration > 0) {
    const minutes = Math.max(0.25, Number((computedDuration / 60).toFixed(2)));
    void recordUsage({
      metric: 'PBX_CALL_MINUTES',
      quantity: minutes,
      unit: 'minutes',
      referenceType: 'CallLog',
      referenceId: call.id,
      metadata: { provider: call.provider, direction: call.direction },
    });
  }

  // Auto-transcribe + AI analyze in background if recording or transcript arrived
  if (params.recordingUrl && call.transcriptStatus === 'NONE') {
    void transcribeCallAudio({ callLogId: call.id, recordingUrl: params.recordingUrl })
      .then(() => analyzeCallWithAi(call.id))
      .catch((err) => console.warn('[pbx] otomatik transkript/analiz atlandı:', err instanceof Error ? err.message : String(err)));
  } else if (params.transcriptText && !call.aiAnalyzedAt) {
    void analyzeCallWithAi(call.id).catch((err) =>
      console.warn('[pbx] otomatik çağrı analizi atlandı:', err instanceof Error ? err.message : String(err))
    );
  }

  return call;
}

class AsteriskAmiManager {
  private socket: net.Socket | null = null;
  private connected = false;
  private lastError: string | null = null;
  private buffer = '';
  private reconnectAttempts = 0;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private manualStop = false;
  private activeConfig: AsteriskAmiConfig | null = null;

  getStatus() {
    return {
      configured: Boolean(this.activeConfig),
      connected: this.connected,
      host: this.activeConfig?.host || null,
      port: this.activeConfig?.port || null,
      wsServerUrl: this.activeConfig?.wsServerUrl || process.env.PBX_WS_SERVER_URL || null,
      lastError: this.lastError,
      reconnectAttempts: this.reconnectAttempts,
    };
  }

  async start() {
    const cfg = await resolveAmiConfig();
    this.activeConfig = cfg;
    if (!cfg) {
      this.connected = false;
      this.lastError = null;
      return;
    }

    const gate = await assertFeatureAllowed('pbxIntegration');
    if (!gate.allowed) {
      this.lastError = gate.reason || 'Santral modülü lisans kapsamında değil';
      this.connected = false;
      return;
    }

    this.manualStop = false;
    this.openSocket(cfg);
  }

  stop() {
    this.manualStop = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.connected = false;
  }

  async originate(params: { toNumber: string; extension: string; callerId?: string }) {
    const gate = await assertFeatureAllowed('pbxIntegration', 'PBX_CALL_MINUTES');
    if (!gate.allowed) {
      const err = new Error(gate.reason || 'Santral arama yetkisi kapalı');
      (err as Error & { statusCode?: number }).statusCode = 403;
      throw err;
    }

    const cfg = await resolveAmiConfig();
    if (!cfg) {
      const err = new Error('Santral (Asterisk AMI / Twilio / Zadarma) yapılandırılmamış.');
      (err as Error & { statusCode?: number }).statusCode = 400;
      throw err;
    }

    if (this.socket && this.connected) {
      const actionId = `saatci-${Date.now()}`;
      const context = cfg.context || 'from-internal';
      const cmd = [
        'Action: Originate',
        `ActionID: ${actionId}`,
        `Channel: PJSIP/${params.extension}`,
        `Exten: ${params.toNumber.replace(/\D/g, '')}`,
        `Context: ${context}`,
        'Priority: 1',
        `CallerID: ${params.callerId || params.extension}`,
        'Async: true',
        '',
        '',
      ].join('\r\n');
      this.socket.write(cmd);
      return { actionId, provider: 'ASTERISK', status: 'RINGING' };
    }

    throw new Error('Asterisk AMI bağlantısı aktif değil. Bağlantı ayarlarını kontrol edin.');
  }

  private openSocket(cfg: AsteriskAmiConfig) {
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.buffer = '';
    const socket = new net.Socket();
    this.socket = socket;
    socket.setTimeout(30_000);

    socket.connect(cfg.port, cfg.host, () => {
      socket.write(
        `Action: Login\r\nUsername: ${cfg.username}\r\nSecret: ${cfg.secret}\r\nEvents: on\r\n\r\n`
      );
    });

    socket.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      if (!this.connected && this.buffer.includes('Message: Authentication accepted')) {
        this.connected = true;
        this.lastError = null;
        this.reconnectAttempts = 0;
        console.log(`[PBX/AMI] Asterisk AMI bağlandı (${cfg.host}:${cfg.port})`);
      }
      this.processBuffer();
    });

    socket.on('error', (err) => {
      this.connected = false;
      this.lastError = err.message;
      console.warn('[PBX/AMI] bağlantı hatası:', err.message);
    });

    socket.on('close', () => {
      this.connected = false;
      if (!this.manualStop) {
        this.scheduleReconnect();
      }
    });

    socket.on('timeout', () => {
      // Send AMI Ping keepalive
      if (this.connected && this.socket) {
        this.socket.write('Action: Ping\r\n\r\n');
      } else {
        socket.destroy();
      }
    });
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.manualStop || !this.activeConfig) return;
    this.reconnectAttempts += 1;
    const delay = Math.min(60_000, 3000 * Math.pow(2, Math.min(this.reconnectAttempts, 5)));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualStop && this.activeConfig) {
        this.openSocket(this.activeConfig);
      }
    }, delay);
  }

  private processBuffer() {
    const blocks = this.buffer.split(/\r\n\r\n|\n\n/);
    this.buffer = blocks.pop() || '';
    for (const block of blocks) {
      const fields: Record<string, string> = {};
      for (const line of block.split(/\r?\n/)) {
        const idx = line.indexOf(': ');
        if (idx > 0) {
          fields[line.slice(0, idx).toLowerCase()] = line.slice(idx + 2).trim();
        }
      }
      if (!fields.event) continue;
      const ev = fields.event;
      if (!['Newchannel', 'Newstate', 'Hangup', 'BridgeEnter'].includes(ev)) continue;

      const uniqueId = fields.uniqueid || fields.linkedid || '';
      const from = fields.calleridnum || fields.connectedlinenum || '';
      const to = fields.exten || fields.dnid || '';
      if (!uniqueId || !from) continue;

      const normalizedEvent =
        ev === 'Newstate' && fields.channelstatedesc?.toLowerCase() === 'up'
          ? 'newstate_up'
          : ev;

      void ingestPbxEvent({
        provider: 'ASTERISK',
        event: normalizedEvent,
        externalCallId: uniqueId,
        fromNumber: from,
        toNumber: to || null,
        extension: fields.exten || null,
        durationSec: fields.duration ? Number(fields.duration) : undefined,
        rawPayload: fields,
      }).catch((err) => {
        console.error('[PBX/AMI] olay işlenemedi:', err);
      });
    }
  }
}

export const asteriskAmi = new AsteriskAmiManager();

export async function startPbxListeners() {
  try {
    await asteriskAmi.start();
  } catch (err) {
    console.warn('[PBX] başlatılamadı:', err instanceof Error ? err.message : String(err));
  }
}
