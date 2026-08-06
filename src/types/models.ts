export type UUID = string;

export type PrivacyMode = "local" | "remote";

export type Firm = {
  id: UUID;
  name: string;
  jurisdiction: string;
  timeZone: string;
  createdAt: string;
  updatedAt: string;
};

export type UserProfile = {
  id: UUID;
  fullName: string;
  email: string;
  role: "admin" | "partner" | "attorney" | "paralegal" | "compliance";
  joinedAt: string;
};

export type MatterStatus = "intake" | "review" | "drafting" | "filing" | "closed" | "hold";

export type Matter = {
  id: UUID;
  firmId: UUID;
  matterNumber: string;
  title: string;
  clientName: string;
  status: MatterStatus;
  confidentialLevel: "public" | "confidential" | "highly-confidential";
  ownerId: UUID;
  retentionUntil?: string;
  createdAt: string;
  updatedAt: string;
  tags: string[];
  enableRemoteConnector: boolean;
  llmEndpoint: string;
};

export type Locator =
  | {
      kind: "pdf";
      pageStart: number;
      pageEnd: number;
    }
  | {
      kind: "docx";
      heading?: string;
      paragraphStart: number;
      paragraphEnd: number;
    }
  | {
      kind: "txt";
      lineStart: number;
      lineEnd: number;
    };

export type Chunk = {
  id: UUID;
  documentId: UUID;
  text: string;
  locator: Locator;
  tokenCount: number;
  sourceStart: number;
  sourceEnd: number;
};

export type DocumentStatus =
  | "uploaded"
  | "parsed"
  | "indexed"
  | "failed"
  | "redacted"
  | "deleted";

export type DocumentRecord = {
  id: UUID;
  matterId: UUID;
  fileName: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
  status: DocumentStatus;
  uploadedAt: string;
  processedAt?: string;
  ocrHint: "native" | "ocr-required";
  pageCount?: number;
  version: number;
  chunks: Chunk[];
};

export type Citation = {
  chunkId: UUID;
  fileName: string;
  locator: Locator;
  text: string;
  score: number;
};

export type QueryRecord = {
  id: UUID;
  matterId: UUID;
  userId: UUID;
  question: string;
  answer: string;
  citations: Citation[];
  temperature: number;
  tokenUsage: number;
  latencyMs: number;
  modelName: string;
  createdAt: string;
};

export type AuditEventType =
  | "onboarding_completed"
  | "matter_created"
  | "matter_status_changed"
  | "document_uploaded"
  | "document_indexed"
  | "query_submitted"
  | "security_scan_run"
  | "maintenance_ran"
  | "export_created"
  | "export_imported";

export type AuditEvent = {
  id: UUID;
  type: AuditEventType;
  actorId: UUID;
  matterId?: UUID;
  documentId?: UUID;
  queryId?: UUID;
  message: string;
  actorContext: string;
  createdAt: string;
  hash: string;
  prevHash: string;
};

export type AppSettings = {
  mode: PrivacyMode;
  passphraseSalt?: string;
  hasPassphrase: boolean;
  isLocked?: boolean;
  defaultEndpoint: string;
  requireVerificationMode: boolean;
  walletTokensMonth: number;
  walletUsedMonth: number;
  threatScore: number;
  lastBackupAt?: string;
};

export type MaintenanceTask = {
  id: UUID;
  matterId: UUID;
  task: "model_update" | "index_rebuild" | "checksum_audit" | "security_scan" | "backup";
  status: "queued" | "running" | "passed" | "failed" | "cancelled";
  startedAt?: string;
  completedAt?: string;
  note: string;
  operator: string;
};

export type DBShape = {
  version: number;
  firm?: Firm;
  users: Record<UUID, UserProfile>;
  matters: Record<UUID, Matter>;
  documents: Record<UUID, DocumentRecord>;
  queries: Record<UUID, QueryRecord>;
  events: AuditEvent[];
  settings: AppSettings;
  maintenance: Record<UUID, MaintenanceTask>;
  currentUserId?: UUID;
};

export type SearchResult = {
  chunk: Chunk;
  score: number;
  document: DocumentRecord;
};
