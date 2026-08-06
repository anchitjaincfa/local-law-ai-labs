import { nanoid } from "nanoid";
import type {
  AuditEvent,
  AuditEventType,
  AppSettings,
  DBShape,
  DocumentRecord,
  Firm,
  MaintenanceTask,
  Matter,
  QueryRecord,
  UserProfile,
} from "../types/models";

const STORAGE_KEY = "time-and-tokens:db:v2";

export function createEmptyDb(): DBShape {
  return {
    version: 1,
    users: {},
    matters: {},
    documents: {},
    queries: {},
    events: [],
    maintenance: {},
    settings: {
      mode: "local",
      hasPassphrase: false,
      isLocked: false,
      defaultEndpoint: "",
      requireVerificationMode: true,
      walletTokensMonth: 125000,
      walletUsedMonth: 0,
      threatScore: 20,
    },
  };
}

const bootstrap: DBShape = createEmptyDb();
let hydratedDb: DBShape = structuredClone(bootstrap);

function isBrowser() {
  return typeof window !== "undefined";
}

function looksLikeEncryptedPayload(raw: string) {
  try {
    const candidate = JSON.parse(raw);
    return (
      typeof candidate === "object" &&
      candidate !== null &&
      typeof (candidate as Record<string, unknown>).iv === "string" &&
      typeof (candidate as Record<string, unknown>).data === "string"
    );
  } catch {
    return false;
  }
}

function emptyDb(): DBShape {
  return structuredClone(bootstrap);
}

export function getDb(): DBShape {
  return hydratedDb;
}

export async function initializeFromStorage(passwordKey?: CryptoKey): Promise<DBShape> {
  if (!isBrowser()) {
    return hydratedDb;
  }

  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    hydratedDb = emptyDb();
    return hydratedDb;
  }

  if (!passwordKey && looksLikeEncryptedPayload(raw)) {
    hydratedDb = emptyDb();
    hydratedDb.settings.hasPassphrase = true;
    hydratedDb.settings.isLocked = true;
    return hydratedDb;
  }

  if (passwordKey) {
    try {
      const { decrypt } = await import("./crypto");
      const decrypted = await decrypt(raw, passwordKey);
      hydratedDb = JSON.parse(decrypted);
      hydratedDb.settings.isLocked = false;
      return hydratedDb;
    } catch {
      hydratedDb = emptyDb();
      hydratedDb.settings.hasPassphrase = true;
      hydratedDb.settings.isLocked = true;
      return hydratedDb;
    }
  }

  try {
    hydratedDb = JSON.parse(raw);
  } catch {
    hydratedDb = emptyDb();
  }
  return hydratedDb;
}

export async function persist(passwordKey?: CryptoKey) {
  if (!isBrowser()) {
    return;
  }
  const payload = JSON.stringify(hydratedDb);
  if (passwordKey) {
    const { encrypt } = await import("./crypto");
    const encrypted = await encrypt(payload, passwordKey);
    window.localStorage.setItem(STORAGE_KEY, encrypted);
    return;
  }
  window.localStorage.setItem(STORAGE_KEY, payload);
}

export function clearDb() {
  hydratedDb = emptyDb();
  if (isBrowser()) {
    window.localStorage.removeItem(STORAGE_KEY);
  }
}

export function setDb(next: DBShape) {
  hydratedDb = next;
}

function calculateEventHash(
  entry: Omit<AuditEvent, "hash" | "prevHash">,
  prevHash: string,
) {
  const text = `${prevHash}|${entry.id}|${entry.type}|${entry.actorId}|${entry.matterId || ""}|${entry.documentId || ""}|${entry.createdAt}|${entry.message}`;
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `h_${hash.toString(16)}`;
}

export function upsertAuditEvent(event: AuditEvent) {
  hydratedDb.events.push(event);
}

export async function createAuditEvent(
  type: AuditEventType,
  actorId: string,
  message: string,
  details?: { matterId?: string; documentId?: string; queryId?: string },
): Promise<AuditEvent> {
  const prev = hydratedDb.events[hydratedDb.events.length - 1];
  const prevHash = prev?.hash || "genesis";
    const id = nanoid();
  const entry: Omit<AuditEvent, "hash" | "prevHash"> = {
    id,
    type,
    actorId,
    matterId: details?.matterId,
    documentId: details?.documentId,
    queryId: details?.queryId,
    message,
    actorContext: "browser",
    createdAt: new Date().toISOString(),
  };
  const full: AuditEvent = { ...entry, prevHash, hash: calculateEventHash(entry, prevHash) };
  upsertAuditEvent(full);
  return full;
}

export function upsertUser(user: UserProfile) {
  hydratedDb.users[user.id] = user;
}

export function setCurrentUser(userId: string) {
  hydratedDb.currentUserId = userId;
}

export function getCurrentUserId() {
  return hydratedDb.currentUserId;
}

export function upsertFirm(firm: Firm) {
  hydratedDb.firm = firm;
}

export function upsertMatter(matter: Matter) {
  hydratedDb.matters[matter.id] = matter;
}

export function patchMatter(id: string, patch: Partial<Matter>) {
  if (!hydratedDb.matters[id]) {
    return;
  }
  hydratedDb.matters[id] = {
    ...hydratedDb.matters[id],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
}

export function upsertDocument(document: DocumentRecord) {
  hydratedDb.documents[document.id] = document;
}

export function upsertQuery(query: QueryRecord) {
  hydratedDb.queries[query.id] = query;
}

export function upsertMaintenance(task: MaintenanceTask) {
  hydratedDb.maintenance[task.id] = task;
}

export function setSettings(settings: Partial<AppSettings>) {
  hydratedDb.settings = { ...hydratedDb.settings, ...settings };
}

export function setFirmPassphraseState(hasPassphrase: boolean, salt?: string) {
  hydratedDb.settings.hasPassphrase = hasPassphrase;
  hydratedDb.settings.passphraseSalt = salt;
  if (!hasPassphrase) {
    hydratedDb.settings.isLocked = false;
  }
}

export function getCurrentUser(): UserProfile | undefined {
  if (!hydratedDb.currentUserId) return undefined;
  return hydratedDb.users[hydratedDb.currentUserId];
}

export function deleteMatter(matterId: string) {
  Object.values(hydratedDb.documents).forEach((document) => {
    if (document.matterId === matterId) {
      delete hydratedDb.documents[document.id];
    }
  });

  Object.values(hydratedDb.queries).forEach((query) => {
    if (query.matterId === matterId) {
      delete hydratedDb.queries[query.id];
    }
  });

  Object.values(hydratedDb.maintenance).forEach((task) => {
    if (task.matterId === matterId) {
      delete hydratedDb.maintenance[task.id];
    }
  });

  delete hydratedDb.matters[matterId];
}

export function listUsers() {
  return Object.values(hydratedDb.users);
}

export function listMatters() {
  return [...Object.values(hydratedDb.matters)].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getMatter(id: string) {
  return hydratedDb.matters[id];
}

export function listDocumentsForMatter(matterId: string) {
  return [...Object.values(hydratedDb.documents)]
    .filter((document) => document.matterId === matterId)
    .sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
}

export function listQueriesForMatter(matterId: string) {
  return [...Object.values(hydratedDb.queries)]
    .filter((query) => query.matterId === matterId)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function listMaintenance() {
  return [...Object.values(hydratedDb.maintenance)].sort((a, b) => {
    const aAt = a.startedAt || "";
    const bAt = b.startedAt || "";
    return bAt.localeCompare(aAt);
  });
}

export function listEvents() {
  return [...hydratedDb.events].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
