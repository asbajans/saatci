export type UserRole = 'ADMIN' | 'DENTIST' | 'CALL_CENTER' | 'SALES' | 'BANKO';

export type User = {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  demoMode?: boolean;
  demoRestricted?: boolean;
};

export type Campaign = {
  id: string;
  name: string;
  channel: string;
  budget?: number | null;
};

export type Patient = {
  id: string;
  hastaNo: string;
  name: string;
  surname: string;
  tc: string;
  phone: string;
  mobilePhone?: string | null;
  wiredPhone?: string | null;
  email?: string | null;
  birthDate?: string | null;
  gender?: string | null;
  address?: string | null;
  city?: string | null;
  town?: string | null;
  postCode?: string | null;
  nationality?: string | null;
  profession?: string | null;
  bloodGroup?: string | null;
  controlPeriodMonth?: number | null;
  specialCode?: string | null;
  relativeName?: string | null;
  relativePhone?: string | null;
  referenceName?: string | null;
  referencePatientId?: string | null;
  organization?: string | null;
  foreignPatientType?: string | null;
  balance?: number | null;
  notes?: string | null;
  tariffId?: string | null;
  tariff?: { id: string; name: string; year?: number | null } | null;
  dentistId?: string | null;
  dentist?: { id: string; name: string } | null;
  createdAt: string;
};

export type AppointmentType = 'MEETING' | 'EXAMINATION' | 'TREATMENT';
export type AppointmentStatus =
  | 'PENDING'
  | 'CONFIRMED'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'NO_SHOW';

export type SalesStatus = 'SOLD' | 'NEGATIVE' | 'CALLBACK';

export type Appointment = {
  id: string;
  randevuNo: string;
  patientId?: string | null;
  patient?: Patient | null;
  leadId?: string | null;
  lead?: Lead | null;
  userId?: string | null;
  user?: { id: string; name: string; role: UserRole } | null;
  createdById?: string | null;
  createdBy?: { id: string; name: string; role: UserRole } | null;
  type: AppointmentType;
  status: AppointmentStatus;
  salesStatus?: SalesStatus | null;
  channel?: string | null;
  campaignId?: string | null;
  campaign?: Campaign | null;
  appointmentDate: string;
  createdAt: string;
  endDate?: string | null;
  unitNo?: number | null;
  duration?: number | null;
  title?: string | null;
  phone?: string | null;
  procedureType?: string | null;
  notes?: string | null;
  visit?: { id: string; protokolNo: string; status: VisitStatus; visitDate?: string } | null;
};

export type VisitStatus = 'WAITING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';

export type Visit = {
  id: string;
  protokolNo: string;
  appointmentId?: string | null;
  appointment?: Appointment | null;
  patientId?: string | null;
  patient?: Patient | null;
  leadId?: string | null;
  lead?: Lead | null;
  channel?: string | null;
  campaignId?: string | null;
  campaign?: Campaign | null;
  status: VisitStatus;
  visitDate: string;
  notes?: string | null;
  createdAt: string;
};

export type LeadStatus =
  | 'NEW'
  | 'CONTACTED'
  | 'CLINIC_VISIT'
  | 'TREATMENT_APPROVED'
  | 'APPOINTMENT_BOOKED'
  | 'SOLD'
  | 'IRRELEVANT'
  | 'PRICE_HIGH'
  | 'CALLBACK';

export type Lead = {
  id: string;
  name: string;
  phone: string;
  email?: string | null;
  source: string;
  campaignId?: string | null;
  campaign?: Campaign | null;
  status: LeadStatus;
  patientId?: string | null;
  patient?: Patient | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  callbackAt?: string | null;
  callbackNote?: string | null;
  createdAt: string;
  appointments?: Appointment[];
  visits?: Visit[];
};

export type TreatmentPlanStatus = 'DRAFT' | 'APPROVED' | 'IN_PROGRESS' | 'COMPLETED';
export type InvoiceStatus = 'UNPAID' | 'PARTIAL' | 'PAID' | 'OVERDUE';

export type TreatmentItem = {
  id: string;
  toothNo?: string | null;
  treatment: string;
  price: number;
  quantity: number;
  stepOrder: number;
  tariffItemId?: string | null;
  code?: string | null;
  vatRate?: number | null;
  discount?: number | null;
  total?: number | null;
};

export type TreatmentPlan = {
  id: string;
  patientId: string;
  patient?: Patient;
  createdById?: string | null;
  createdBy?: { id: string; name: string; role: UserRole } | null;
  status: TreatmentPlanStatus;
  totalPrice: number;
  discount: number;
  subtotal?: number | null;
  vatAmount?: number | null;
  grandTotal?: number | null;
  currency?: string | null;
  notes?: string | null;
  tariffId?: string | null;
  paymentPlan?: any;
  channel?: string | null;
  campaignId?: string | null;
  campaign?: Campaign | null;
  items: TreatmentItem[];
  invoices: any[];
  createdAt: string;
};

export type InvoiceItem = {
  id: string;
  invoiceId: string;
  serviceId?: string | null;
  tariffItemId?: string | null;
  code?: string | null;
  description: string;
  quantity: number;
  unitPrice: number;
  vatRate: number;
  vatAmount: number;
  discount: number;
  total: number;
  currency: string;
};

export type Invoice = {
  id: string;
  planId: string;
  invoiceNo?: string | null;
  invoiceDate?: string | null;
  invoiceType?: string | null;
  amount: number;
  paidAmount: number;
  subtotal?: number | null;
  vatAmount?: number | null;
  discount?: number | null;
  grandTotal?: number | null;
  currency?: string | null;
  exchangeRate?: number | null;
  description?: string | null;
  status: InvoiceStatus;
  dueDate?: string | null;
  paidAt?: string | null;
  items?: InvoiceItem[];
};

export type Tariff = {
  id: string;
  name: string;
  year?: number | null;
  type: 'TDB' | 'CUSTOM';
  sourceKey?: string | null;
  effectiveDate?: string | null;
  isActive: boolean;
  items?: TariffItem[];
};

export type TariffItem = {
  id: string;
  tariffId: string;
  code: string;
  name: string;
  categoryNo?: number | null;
  categoryName?: string | null;
  priceExclVat: number;
  priceInclVat: number;
  vatRate: number;
  isActive: boolean;
};

export type MessagingChannelType = 'WHATSAPP' | 'MESSENGER' | 'INSTAGRAM' | 'SMS' | 'EMAIL' | 'WEBCHAT';
export type MessagingProvider = 'META_CLOUD' | 'OKLIVA_META_HUB' | 'WA_QR_BRIDGE' | 'TWILIO_SMS' | 'SMTP_EMAIL' | 'CUSTOM_WEBHOOK';
export type ChannelSessionStatus = 'IDLE' | 'QR_READY' | 'CONNECTING' | 'CONNECTED' | 'DISCONNECTED' | 'ERROR';
export type ConversationStatus = 'OPEN' | 'PENDING' | 'CLOSED';
export type MessageStatus = 'RECEIVED' | 'QUEUED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';
export type MessageDirection = 'INBOUND' | 'OUTBOUND';

export type ContactIdentity = {
  id: string;
  contactId: string;
  channelType: MessagingChannelType;
  externalUserId: string;
  profileName?: string | null;
  username?: string | null;
  avatarUrl?: string | null;
  lastSeenAt?: string | null;
};

export type Contact = {
  id: string;
  name: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
  leadId?: string | null;
  patientId?: string | null;
  identities?: ContactIdentity[];
  createdAt: string;
  updatedAt: string;
};

export type MessagingChannel = {
  id: string;
  type: MessagingChannelType;
  provider?: MessagingProvider;
  name: string;
  externalId: string;
  phoneNumber?: string | null;
  sessionId?: string | null;
  sessionStatus?: ChannelSessionStatus;
  lastConnectedAt?: string | null;
  lastDisconnectedAt?: string | null;
  lastSyncAt?: string | null;
  qrCode?: string | null;
  qrUpdatedAt?: string | null;
  aiAutoReply?: boolean;
  aiPrompt?: string | null;
  integrationId?: string | null;
  defaultCampaignId?: string | null;
  autoCreateLead: boolean;
  accessMode?: 'ALL_STAFF' | 'ASSIGNED_ONLY';
  isActive: boolean;
  integration?: { id: string; name: string; type: string; isActive?: boolean } | null;
  defaultCampaign?: { id: string; name: string } | null;
  assignments?: Array<{
    id: string;
    userId: string;
    canReply: boolean;
    user: { id: string; name: string; email?: string; role: string };
  }>;
  unreadConversations?: number;
  unreadMessages?: number;
  _count?: { conversations: number };
  createdAt?: string;
};

export type Conversation = {
  id: string;
  channelId: string;
  channel: Pick<
    MessagingChannel,
    | 'id'
    | 'type'
    | 'provider'
    | 'name'
    | 'externalId'
    | 'phoneNumber'
    | 'sessionId'
    | 'sessionStatus'
    | 'aiAutoReply'
    | 'isActive'
    | 'autoCreateLead'
  >;
  contactId: string;
  contact: Contact;
  externalThreadId: string;
  status: ConversationStatus;
  assignedToId?: string | null;
  assignedTo?: { id: string; name: string; role: UserRole } | null;
  leadId?: string | null;
  lead?: {
    id: string;
    name: string;
    phone?: string | null;
    source?: string | null;
    status: LeadStatus;
    campaignId?: string | null;
  } | null;
  patientId?: string | null;
  patient?: Pick<Patient, 'id' | 'hastaNo' | 'name' | 'surname' | 'phone' | 'tc'> | null;
  lastMessageAt?: string | null;
  lastMessagePreview?: string | null;
  unreadCount: number;
  aiAutoReply?: boolean | null;
  aiPausedUntil?: string | null;
  needsHumanAttention?: boolean;
  aiHandoffReason?: string | null;
  aiSummary?: string | null;
  aiSentiment?: string | null;
  aiIntent?: string | null;
  aiScore?: number | null;
  aiAnalyzedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type ChatMessage = {
  id: string;
  conversationId: string;
  externalId?: string | null;
  direction: MessageDirection;
  channelType: MessagingChannelType;
  kind: string;
  body?: string | null;
  mediaUrl?: string | null;
  status: MessageStatus;
  error?: string | null;
  retryCount?: number;
  sentByAi?: boolean;
  sentById?: string | null;
  sentAt: string;
  createdAt: string;
};

export type MessagingContext = {
  conversation: {
    id: string;
    status: ConversationStatus;
    unreadCount: number;
    lastMessageAt?: string | null;
    lastMessagePreview?: string | null;
    externalThreadId: string;
    aiAutoReply?: boolean | null;
    aiPausedUntil?: string | null;
    needsHumanAttention?: boolean;
    aiHandoffReason?: string | null;
    aiSummary?: string | null;
    aiSentiment?: string | null;
    aiIntent?: string | null;
    aiScore?: number | null;
    aiAnalyzedAt?: string | null;
    channel: MessagingChannel;
    assignedTo?: { id: string; name: string; role: UserRole } | null;
  };
  contact: Contact;
  lead: (Lead & {
    appointments?: Appointment[];
    visits?: Visit[];
    notes?: { id: string; content: string; createdAt: string; createdBy?: { id: string; name: string } | null }[];
    statusHistory?: { id: string; fromStatus?: string | null; toStatus: string; note?: string | null; createdAt: string }[];
  }) | null;
  patient: (Patient & {
    appointments?: Appointment[];
    visits?: Visit[];
    treatmentPlans?: TreatmentPlan[];
    medicalRecord?: { allergies?: string | null; chronicDiseases?: string | null; medications?: string | null; notes?: string | null } | null;
  }) | null;
};

export type MessagingDiagnosticCheck = {
  key: string;
  label: string;
  ok: boolean;
  level: 'error' | 'warning' | 'info';
  detail?: string;
};

export type MessagingDiagnostics = {
  enabled: boolean;
  app: {
    configured: boolean;
    appId?: string;
    callbackUrl: string;
    verifyTokenConfigured?: boolean;
    verifyTokenIsDefault?: boolean;
  };
  checks: MessagingDiagnosticCheck[];
  integrations: {
    id: string;
    name: string;
    type: string;
    isActive: boolean;
    lastEventAt?: string | null;
    lastError?: string | null;
  }[];
  channels: {
    id: string;
    name: string;
    type: MessagingChannelType;
    externalId: string;
    isActive: boolean;
    integrationId?: string | null;
    integrationName?: string | null;
    conversations: number;
  }[];
  appSubscriptions: {
    object?: string;
    callbackUrl?: string;
    active?: boolean;
    fields: string[];
  }[];
  inboundEvents: {
    id: string;
    type: string;
    status: string;
    error?: string | null;
    createdAt: string;
    externalId?: string | null;
  }[];
  lastInbound: { sentAt: string; channelType: MessagingChannelType } | null;
};

export type MessagingSubscriptionRefresh = {
  ok: boolean;
  app: {
    callbackUrl: string;
    subscriptions: { object: string; ok: boolean; fields?: string; error?: string }[];
  };
  actions: { key: string; label: string; ok: boolean; detail?: string }[];
  warnings: string[];
};

export type CallLog = {
  id: string;
  externalCallId?: string | null;
  provider: string;
  direction: 'INBOUND' | 'OUTBOUND';
  status: 'RINGING' | 'IN_PROGRESS' | 'COMPLETED' | 'MISSED' | 'FAILED' | 'VOICEMAIL';
  fromNumber: string;
  toNumber?: string | null;
  extension?: string | null;
  routingMode: string;
  startedAt: string;
  answeredAt?: string | null;
  endedAt?: string | null;
  durationSec: number;
  recordingUrl?: string | null;
  transcriptText?: string | null;
  transcriptStatus: string;
  aiSummary?: string | null;
  aiSentiment?: string | null;
  aiIntent?: string | null;
  aiScore?: number | null;
  aiSuggestedAction?: string | null;
  aiAnalysis?: {
    summary?: string;
    sentiment?: string;
    intent?: string;
    score?: number;
    suggestedAction?: string;
    treatmentTopics?: string[];
    objections?: string[];
    agentQualityScore?: number;
    agentFeedback?: string;
    followUpRequired?: boolean;
  } | null;
  aiAnalyzedAt?: string | null;
  notes?: string | null;
  patient?: { id: string; hastaNo: string; name: string; surname: string; phone: string } | null;
  lead?: { id: string; name: string; phone: string; status: string; source?: string } | null;
  handledBy?: { id: string; name: string; role: string } | null;
};

export type LicenseState = {
  configured: boolean;
  enforced: boolean;
  productCode: string;
  panelUrl: string;
  apiBaseUrl: string;
  clientKeyHint: string | null;
  clinicCode?: string | null;
  clientName: string | null;
  planCode: string | null;
  planName: string | null;
  status: string;
  validUntil: string | null;
  lastVerifiedAt: string | null;
  lastError: string | null;
  signatureValid: boolean;
  entitlements: {
    whatsappQr: boolean;
    messagingApi: boolean;
    metaMessaging?: boolean;
    metaLeadAdsCapi?: boolean;
    aiAdsManager?: boolean;
    aiAutoReply: boolean;
    aiTranscript: boolean;
    aiAnalysis: boolean;
    pbxIntegration: boolean;
    voiceAiAgent: boolean;
    mobileApp?: boolean;
  };
  quotas: {
    aiTokensLimit: number | null;
    aiRepliesLimit: number | null;
    transcriptMinutesLimit: number | null;
    callMinutesLimit: number | null;
    whatsappSessionsLimit: number | null;
  };
  localMonthlyUsage: Record<string, number>;
  remoteUsageSnapshot: Record<string, number>;
  unsyncedEventCount: number;
  demoRestricted?: boolean;
};
