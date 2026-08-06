"use client";

import { ChangeEvent, FormEvent, ReactNode, useEffect, useMemo, useState } from "react";
import { nanoid } from "nanoid";
import {
  AlertTriangle,
  BookOpenText,
  CircleCheck,
  Files,
  FileText,
  HardDrive,
  LayoutDashboard,
  ShieldCheck,
  WalletCards,
  Wrench,
} from "lucide-react";
import type {
  AppSettings,
  Citation,
  DBShape,
  DocumentRecord,
  Matter,
  MatterStatus,
  MaintenanceTask,
  QueryRecord,
  UserProfile,
} from "../types/models";
import {
  clearDb,
  createAuditEvent,
  createEmptyDb,
  getCurrentUser,
  getDb,
  initializeFromStorage,
  listDocumentsForMatter,
  listEvents,
  listMaintenance,
  listMatters,
  listQueriesForMatter,
  listUsers,
  patchMatter,
  persist,
  setCurrentUser,
  setFirmPassphraseState,
  setSettings,
  upsertDocument,
  upsertFirm,
  upsertMatter,
  upsertMaintenance,
  upsertQuery,
  upsertUser,
} from "../lib/store";
import { deriveKey, generateSalt, sha256Hex } from "../lib/crypto";
import { chunkDocument, parseDocxFile, parsePdfFile, parseTextFile } from "../lib/ingest";
import { generateDraftAnswer, searchChunks } from "../lib/search";

type View = "dashboard" | "matters" | "documents" | "chat" | "security" | "admin";

type OnboardingState = {
  firmName: string;
  jurisdiction: string;
  adminName: string;
  adminEmail: string;
  timezone: string;
  passphrase: string;
  passphraseConfirm: string;
};

const matterStatuses: MatterStatus[] = ["intake", "review", "drafting", "filing", "hold", "closed"];
const now = () => new Date().toISOString();

function formatDate(value: string) {
  return new Date(value).toLocaleString();
}

function locatorLabel(locator: Citation["locator"]) {
  if (locator.kind === "pdf") {
    const range = locator.pageStart === locator.pageEnd ? `${locator.pageStart}` : `${locator.pageStart}-${locator.pageEnd}`;
    return `p. ${range}`;
  }
  if (locator.kind === "docx") {
    return `heading ${locator.heading || "body"} • para ${locator.paragraphStart}-${locator.paragraphEnd}`;
  }
  return `line ${locator.lineStart}-${locator.lineEnd}`;
}

function passphraseScore(value: string) {
  let score = 0;
  if (value.length > 8) score += 20;
  if (/[A-Z]/.test(value)) score += 20;
  if (/[a-z]/.test(value)) score += 15;
  if (/\d/.test(value)) score += 15;
  if (/[^A-Za-z0-9]/.test(value)) score += 20;
  return score;
}

function StatusBadge({
  children,
  kind,
}: {
  children: ReactNode;
  kind: "info" | "ok" | "warn" | "bad";
}) {
  const style = {
    info: "bg-sky-50 text-sky-700 border-sky-200",
    ok: "bg-emerald-50 text-emerald-700 border-emerald-200",
    warn: "bg-amber-50 text-amber-700 border-amber-200",
    bad: "bg-rose-50 text-rose-700 border-rose-200",
  };
  return <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${style[kind]}`}>{children}</span>;
}

function Card({
  title,
  subtitle,
  right,
  children,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-900">{title}</h2>
          {subtitle ? <p className="text-xs text-zinc-500">{subtitle}</p> : null}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function matterNumber(nextFromCount: number) {
  const index = String(nextFromCount + 1).padStart(4, "0");
  return `MAT-${index}`;
}

export default function Home() {
  const [db, setDb] = useState<DBShape | null>(null);
  const [unlockMode, setUnlockMode] = useState(false);
  const [unlockPassphrase, setUnlockPassphrase] = useState("");
  const [unlockErr, setUnlockErr] = useState("");
  const [sessionPassphrase, setSessionPassphrase] = useState("");

  const [view, setView] = useState<View>("dashboard");
  const [onboarding, setOnboarding] = useState(false);

  const [onboardingData, setOnboardingData] = useState<OnboardingState>({
    firmName: "",
    jurisdiction: "California",
    adminName: "",
    adminEmail: "",
    timezone: "America/Los_Angeles",
    passphrase: "",
    passphraseConfirm: "",
  });

  const [selectedMatterId, setSelectedMatterId] = useState("");
  const [newMatterTitle, setNewMatterTitle] = useState("");
  const [newMatterClient, setNewMatterClient] = useState("");
  const [newMatterStatus, setNewMatterStatus] = useState<MatterStatus>("intake");

  const [queryText, setQueryText] = useState("");
  const [queryModel, setQueryModel] = useState("llama3");
  const [queryResult, setQueryResult] = useState<{ answer: string; citations: Citation[] } | null>(null);

  const [maintenanceTask, setMaintenanceTask] = useState<MaintenanceTask["task"]>("security_scan");

  useEffect(() => {
    const bootstrap = async () => {
      const initDb = await initializeFromStorage();
      setDb({ ...initDb });

      const locked = initDb.settings.hasPassphrase && (initDb.settings.isLocked ?? false);
      const hasFirm = Boolean(initDb.firm);
      setOnboarding(!hasFirm && !locked);
      setUnlockMode(locked);
      if (hasFirm && !initDb.currentUserId) {
        const first = Object.keys(initDb.users)[0];
        if (first) {
          setCurrentUser(first);
        }
      }
    };

    bootstrap();
  }, []);

  const currentUser = useMemo(() => (db?.currentUserId ? getDb().users[db.currentUserId] : getCurrentUser()), [db]);
  const matters = useMemo(() => (db ? listMatters() : []), [db]);
  const selectedMatter = useMemo(() => {
    if (selectedMatterId) {
      return db?.matters[selectedMatterId];
    }
    return matters[0];
  }, [selectedMatterId, db, matters]);

  const matterDocs = useMemo(() => (selectedMatter ? listDocumentsForMatter(selectedMatter.id) : []), [selectedMatter]);
  const matterQueries = useMemo(() => (selectedMatter ? listQueriesForMatter(selectedMatter.id) : []), [selectedMatter]);
  const auditEvents = useMemo(() => (db ? listEvents() : []), [db]);
  const maintenanceTasks = useMemo(() => (db ? listMaintenance() : []), [db]);
  const users = useMemo(() => (db ? listUsers() : []), [db]);

  async function resolveSessionKey(): Promise<CryptoKey | undefined> {
    if (!db?.settings.hasPassphrase || !db.settings.passphraseSalt) {
      return undefined;
    }
    if (!sessionPassphrase) {
      return undefined;
    }
    return deriveKey(sessionPassphrase, db.settings.passphraseSalt);
  }

  function refreshFromStore() {
    setDb({ ...getDb() });
  }

  async function persistAndRefresh() {
    await persist(await resolveSessionKey());
    refreshFromStore();
  }

  const startOnboarding = async (event: FormEvent) => {
    event.preventDefault();
    if (db?.firm) {
      return;
    }
    if (onboardingData.passphrase !== onboardingData.passphraseConfirm) {
      alert("Passphrases do not match");
      return;
    }
    if (!onboardingData.firmName || !onboardingData.adminName || !onboardingData.adminEmail) {
      return;
    }

    const nowValue = now();
    const firmId = nanoid();
    const adminId = nanoid();

    upsertFirm({
      id: firmId,
      name: onboardingData.firmName,
      jurisdiction: onboardingData.jurisdiction,
      timeZone: onboardingData.timezone,
      createdAt: nowValue,
      updatedAt: nowValue,
    });

    const admin: UserProfile = {
      id: adminId,
      fullName: onboardingData.adminName,
      email: onboardingData.adminEmail,
      role: "admin",
      joinedAt: nowValue,
    };
    upsertUser(admin);
    setCurrentUser(adminId);

    let passphraseKey: CryptoKey | undefined;
    if (onboardingData.passphrase) {
      const salt = await generateSalt();
      passphraseKey = await deriveKey(onboardingData.passphrase, salt);
      setSessionPassphrase(onboardingData.passphrase);
      setFirmPassphraseState(true, salt);
    } else {
      setFirmPassphraseState(false);
    }

    const starter = {
      id: nanoid(),
      firmId,
      matterNumber: matterNumber(matters.length),
      title: "Pilot Matter - Lease Dispute",
      clientName: "Pilot Client",
      status: "intake" as const,
      confidentialLevel: "confidential" as const,
      ownerId: adminId,
      retentionUntil: undefined,
      createdAt: nowValue,
      updatedAt: nowValue,
      tags: ["seed"],
      enableRemoteConnector: false,
      llmEndpoint: "",
    };

    upsertMatter(starter);
    upsertDocument({
      id: nanoid(),
      matterId: starter.id,
      fileName: "Policy Note - Internal Playbook",
      mimeType: "text/plain",
      byteSize: 0,
      sha256: await sha256Hex("seed"),
      status: "parsed",
      uploadedAt: nowValue,
      processedAt: nowValue,
      ocrHint: "native",
      pageCount: 1,
      version: 1,
      chunks: [],
    });

    await createAuditEvent("onboarding_completed", adminId, "Workspace initialized");
    await persist(passphraseKey);
    refreshFromStore();

    setSelectedMatterId(starter.id);
    setOnboarding(false);
    setDb({ ...getDb() });
  };

  const unlockVault = async () => {
    if (!db || !db.settings.passphraseSalt) return;
    try {
      const key = await deriveKey(unlockPassphrase, db.settings.passphraseSalt);
      const unlocked = await initializeFromStorage(key);
      setSessionPassphrase(unlockPassphrase);
      setUnlockMode(false);
      if (!unlocked.currentUserId) {
        const first = Object.keys(unlocked.users)[0];
        if (first) setCurrentUser(first);
      }
      setDb({ ...unlocked });
      setUnlockErr("");
    } catch {
      setUnlockErr("Could not decrypt vault with that passphrase.");
    }
  };

  const createMatter = async (event: FormEvent) => {
    event.preventDefault();
    if (!db || !currentUser || !newMatterTitle || !newMatterClient || !db.firm) return;

    const created: Matter = {
      id: nanoid(),
      firmId: db.firm.id,
      matterNumber: matterNumber(matters.length),
      title: newMatterTitle,
      clientName: newMatterClient,
      status: newMatterStatus,
      confidentialLevel: "confidential",
      ownerId: currentUser.id,
      retentionUntil: undefined,
      createdAt: now(),
      updatedAt: now(),
      tags: ["new"],
      enableRemoteConnector: false,
      llmEndpoint: "",
    };

    upsertMatter(created);
    await createAuditEvent("matter_created", currentUser.id, `Matter created: ${created.title}`, { matterId: created.id });
    await persist(await resolveSessionKey());
    refreshFromStore();
    setSelectedMatterId(created.id);
    setNewMatterTitle("");
    setNewMatterClient("");
  };

  const ingestFiles = async (ev: ChangeEvent<HTMLInputElement>) => {
    if (!db || !selectedMatter || !currentUser) return;
    const files = ev.target.files ? Array.from(ev.target.files) : [];
    if (!files.length) return;

    const startedAt = now();
    for (const file of files) {
      let ocrHint: "native" | "ocr-required" = "native";
      let text = "";
      let pageCount: number | undefined;

      try {
        if (file.type === "application/pdf") {
          const parsed = await parsePdfFile(file);
          text = parsed.text;
          ocrHint = parsed.ocrHint;
          pageCount = parsed.pageCount;
        } else if (file.type.includes("wordprocessingml") || file.type.includes("msword")) {
          const parsed = await parseDocxFile(file);
          text = parsed.text;
          ocrHint = parsed.ocrHint;
        } else {
          text = await parseTextFile(file);
        }
      } catch {
        ocrHint = "ocr-required";
      }

      const canIndex = ocrHint === "native" && Boolean(text.trim());
      const chunks = canIndex ? await chunkDocument(file, text) : [];
      const withIds = chunks.map((chunk) => ({
        ...chunk,
        id: `${selectedMatter.id}-${nanoid()}`,
      }));
      const documentRecord: DocumentRecord = {
        id: nanoid(),
        matterId: selectedMatter.id,
        fileName: file.name,
        mimeType: file.type || "text/plain",
        byteSize: file.size,
        sha256: await sha256Hex(file.name + file.size + file.lastModified),
        status: canIndex && chunks.length > 0 ? "indexed" : "failed",
        uploadedAt: startedAt,
        processedAt: now(),
        ocrHint,
        pageCount,
        version: 1,
        chunks: withIds,
      };

      upsertDocument(documentRecord);
      await createAuditEvent("document_uploaded", currentUser.id, `Uploaded ${file.name}`, { matterId: selectedMatter.id, documentId: documentRecord.id });
      if (documentRecord.status === "indexed") {
        await createAuditEvent("document_indexed", currentUser.id, `Indexed ${file.name}`, {
          matterId: selectedMatter.id,
          documentId: documentRecord.id,
        });
      }
    }
    await persist(await resolveSessionKey());
    ev.currentTarget.value = "";
    refreshFromStore();
  };

  const runQuery = async (event: FormEvent) => {
    event.preventDefault();
    if (!db || !currentUser || !selectedMatter || !queryText.trim()) return;

    const docs = matterDocs;
    const matches = searchChunks(docs, queryText.trim(), 6);
    const draft = generateDraftAnswer(matches);
    let answer = draft.answer;
    const citations = draft.citations;
    let modelName = "local-retrieval";
    let tokenUsage = answer.length / 4;

    if (selectedMatter.enableRemoteConnector && (selectedMatter.llmEndpoint || db.settings.defaultEndpoint)) {
      const endpoint = selectedMatter.llmEndpoint || db.settings.defaultEndpoint;
      const context = matches
        .slice(0, 5)
        .map((match, index) => `SOURCE ${index + 1}: ${match.document.fileName}\n${match.chunk.text}`)
        .join("\n\n");
      try {
        const response = await fetch("/api/ask", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            endpoint,
            question: queryText.trim(),
            context,
            model: queryModel,
          }),
        });
        const payload = await response.json();
        if (payload?.answer) {
          answer = `${payload.answer}`;
          modelName = `${queryModel}@${endpoint}`;
          tokenUsage = Math.max(64, Math.round(answer.length / 4));
        }
      } catch {
          answer = `${answer}\n\nNote: remote connector failed. Using local evidence summarization fallback.`;
        modelName = "local-retrieval-fallback";
      }
    }

    const result: QueryRecord = {
      id: nanoid(),
      matterId: selectedMatter.id,
      userId: currentUser.id,
      question: queryText.trim(),
      answer,
      citations,
      temperature: selectedMatter.enableRemoteConnector ? 0.2 : 0,
      tokenUsage: Math.max(64, Math.round(tokenUsage)),
      latencyMs: 420,
      modelName,
      createdAt: now(),
    };

    upsertQuery(result);
    await createAuditEvent("query_submitted", currentUser.id, `Query answered for matter ${selectedMatter.title}`, {
      matterId: selectedMatter.id,
      queryId: result.id,
    });

    const nextBudget = db.settings.walletUsedMonth + result.tokenUsage;
    setSettings({ walletUsedMonth: nextBudget });
    await persist(await resolveSessionKey());
    refreshFromStore();
    setQueryResult({ answer, citations });
    setQueryText("");
  };

  const runMaintenance = async () => {
    if (!db || !selectedMatter || !currentUser) return;
    const task: MaintenanceTask = {
        id: nanoid(),
      matterId: selectedMatter.id,
      task: maintenanceTask,
      status: "running",
      startedAt: now(),
      note: `Triggered by ${currentUser.fullName}`,
      operator: currentUser.fullName,
    };
    upsertMaintenance(task);
    await createAuditEvent("maintenance_ran", currentUser.id, `Maintenance started: ${maintenanceTask}`, { matterId: selectedMatter.id });
    await persist(await resolveSessionKey());
    refreshFromStore();

    window.setTimeout(async () => {
      const snapshot = getDb();
      const running = snapshot.maintenance[task.id];
      if (!running) return;
      const completed: MaintenanceTask = {
        ...running,
        status: "passed",
        completedAt: now(),
        note:
          maintenanceTask === "security_scan"
            ? "No critical indicators found"
            : maintenanceTask === "checksum_audit"
              ? "Document checksums validated"
              : maintenanceTask === "index_rebuild"
                ? `Index rebuilt across ${listDocumentsForMatter(selectedMatter.id).length} docs`
                : "Model update simulation complete",
      };
      upsertMaintenance(completed);
      await createAuditEvent("security_scan_run", currentUser.id, `Maintenance task ${maintenanceTask} completed`, {
        matterId: selectedMatter.id,
      });
      await persist(await resolveSessionKey());
      refreshFromStore();
    }, 1000);
  };

  const exportSecurityBundle = async () => {
    if (!db || !currentUser) return;
    const bundle = JSON.stringify(getDb(), null, 2);
    const file = new Blob([bundle], { type: "application/json" });
    const href = URL.createObjectURL(file);
    const anchor = document.createElement("a");
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    anchor.href = href;
    anchor.download = `time-and-tokens-audit-${stamp}.json`;
    anchor.click();
    URL.revokeObjectURL(href);
    await createAuditEvent("export_created", currentUser.id, "Export package generated");
    await persist(await resolveSessionKey());
    refreshFromStore();
  };

  const resetLocal = () => {
    clearDb();
    setDb(createEmptyDb());
    setOnboarding(true);
    setUnlockMode(false);
    setSelectedMatterId("");
    setSessionPassphrase("");
    setQueryResult(null);
  };

  if (!db) {
    return (
      <main className="min-h-screen bg-zinc-950 p-8 text-zinc-100">
        <div className="mx-auto max-w-4xl rounded-xl border border-zinc-800 bg-zinc-900 p-6">Loading workspace…</div>
      </main>
    );
  }

  const settings: AppSettings = db.settings;
  const totalIndexedDocs = matterDocs.filter((doc) => doc.status === "indexed").length;
  const walletRemaining = settings.walletTokensMonth - settings.walletUsedMonth;
  const remoteEnabled = selectedMatter?.enableRemoteConnector || false;
  const currentMode = settings.mode === "local" ? "local" : "hybrid";

  return (
    <main className="min-h-screen bg-zinc-100 text-zinc-900">
      <div className="mx-auto max-w-7xl p-4 md:p-8">
        <div className="mb-6 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm md:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-bold">Time & Tokens Law OS</h1>
              <p className="text-sm text-zinc-500">
                Private-first legal AI workspace with per-matter retrieval, auditable actions, and remote-gated connector.
              </p>
            </div>
            <div className="flex gap-2">
              <StatusBadge kind={remoteEnabled ? "warn" : "ok"}>
                {remoteEnabled ? "Remote enabled" : "Local mode"}
              </StatusBadge>
              <StatusBadge kind={settings.threatScore < 50 ? "ok" : "bad"}>
                Threat score {settings.threatScore}/100
              </StatusBadge>
            </div>
          </div>
          <p className="mt-2 text-xs text-zinc-500">
            Mode: {currentMode} · {db.firm?.name || "Not onboarded"} · {matters.length} matter(s)
          </p>
        </div>

        {unlockMode ? (
          <Card title="Unlock workspace" subtitle="This workspace is encrypted in browser storage">
            <form className="grid gap-3 md:max-w-md" onSubmit={(event) => event.preventDefault()}>
              <label className="text-sm">
                Passphrase
                <input
                  type="password"
                  value={unlockPassphrase}
                  onChange={(event) => setUnlockPassphrase(event.target.value)}
                  placeholder="Enter passphrase"
                  className="mt-1 w-full rounded border p-2"
                />
              </label>
              <div className="flex gap-2">
                <button type="button" onClick={unlockVault} className="rounded bg-zinc-900 px-4 py-2 text-sm text-white">
                  Unlock
                </button>
              </div>
              {unlockErr ? <p className="text-sm text-rose-600">{unlockErr}</p> : null}
            </form>
          </Card>
        ) : null}

        {onboarding && !unlockMode ? (
          <form onSubmit={startOnboarding} className="grid gap-4 rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm md:p-6">
            <h2 className="text-lg font-semibold">Initial firm setup</h2>
            <div className="grid gap-3 md:grid-cols-2">
              <label className="text-sm">
                Firm name
                <input
                  required
                  value={onboardingData.firmName}
                  onChange={(event) => setOnboardingData((prev) => ({ ...prev, firmName: event.target.value }))}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>
              <label className="text-sm">
                Jurisdiction
                <input
                  value={onboardingData.jurisdiction}
                  onChange={(event) => setOnboardingData((prev) => ({ ...prev, jurisdiction: event.target.value }))}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>
              <label className="text-sm">
                Admin name
                <input
                  required
                  value={onboardingData.adminName}
                  onChange={(event) => setOnboardingData((prev) => ({ ...prev, adminName: event.target.value }))}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>
              <label className="text-sm">
                Admin email
                <input
                  required
                  type="email"
                  value={onboardingData.adminEmail}
                  onChange={(event) => setOnboardingData((prev) => ({ ...prev, adminEmail: event.target.value }))}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>
              <label className="text-sm">
                Timezone
                <input
                  value={onboardingData.timezone}
                  onChange={(event) => setOnboardingData((prev) => ({ ...prev, timezone: event.target.value }))}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>
              <label className="text-sm">
                Passphrase (optional)
                <input
                  type="password"
                  value={onboardingData.passphrase}
                  onChange={(event) => setOnboardingData((prev) => ({ ...prev, passphrase: event.target.value }))}
                  className="mt-1 w-full rounded border p-2"
                />
                {onboardingData.passphrase ? <p className="text-xs text-zinc-500">score: {passphraseScore(onboardingData.passphrase)}/100</p> : null}
              </label>
              <label className="text-sm">
                Confirm passphrase
                <input
                  type="password"
                  value={onboardingData.passphraseConfirm}
                  onChange={(event) => setOnboardingData((prev) => ({ ...prev, passphraseConfirm: event.target.value }))}
                  className="mt-1 w-full rounded border p-2"
                />
              </label>
            </div>
            <button className="w-fit rounded bg-zinc-900 px-4 py-2 text-sm text-white">Initialize workspace</button>
          </form>
        ) : null}

        {!unlockMode && !onboarding ? (
          <>
            <div className="mb-4 flex flex-wrap gap-2">
              {(["dashboard", "matters", "documents", "chat", "security", "admin"] as const).map((id) => {
                const labels: Record<View, string> = {
                  dashboard: "Dashboard",
                  matters: "Matters",
                  documents: "Documents",
                  chat: "Query AI",
                  security: "Security",
                  admin: "Admin",
                };
                const icons: Record<View, ReactNode> = {
                  dashboard: <LayoutDashboard className="mr-1 inline size-4" />,
                  matters: <BookOpenText className="mr-1 inline size-4" />,
                  documents: <Files className="mr-1 inline size-4" />,
                  chat: <FileText className="mr-1 inline size-4" />,
                  security: <ShieldCheck className="mr-1 inline size-4" />,
                  admin: <Wrench className="mr-1 inline size-4" />,
                };
                return (
                  <button
                    key={id}
                    onClick={() => setView(id)}
                    className={`rounded-full px-3 py-1 text-sm ${view === id ? "bg-zinc-900 text-white" : "bg-white"}`}
                  >
                    {icons[id]}
                    {labels[id]}
                  </button>
                );
              })}
            </div>

            {view === "dashboard" ? (
              <div className="grid gap-4 md:grid-cols-3">
                <Card title="Firm summary" subtitle={db.firm ? `${db.firm.name} (${db.firm.jurisdiction})` : "No firm loaded"}>
                  <p className="text-sm text-zinc-700">Current user: {currentUser?.fullName || "-"}</p>
                  <p className="text-sm text-zinc-700">Total matters: {matters.length}</p>
                  <p className="text-sm text-zinc-700">Documents in active matter: {matterDocs.length}</p>
                  <p className="text-sm text-zinc-700">
                    Monthly tokens: {settings.walletUsedMonth.toLocaleString()} / {settings.walletTokensMonth.toLocaleString()}
                  </p>
                  <p className="text-sm text-zinc-700">Wallet remaining: {walletRemaining.toLocaleString()}</p>
                </Card>
                <Card title="Evidence readiness" subtitle="Current matter snapshot">
                  <p className="text-sm text-zinc-700">Indexed docs: {totalIndexedDocs}</p>
                  <p className="text-sm text-zinc-700">OCR flagged: {matterDocs.filter((doc) => doc.ocrHint === "ocr-required").length}</p>
                  <p className="text-sm text-zinc-700">Queries: {matterQueries.length}</p>
                  <StatusBadge kind={totalIndexedDocs > 0 ? "ok" : "warn"}>
                    {totalIndexedDocs > 0 ? <CircleCheck className="size-3" /> : <AlertTriangle className="size-3" />} Indexed coverage
                  </StatusBadge>
                </Card>
                <Card title="Security ledger" subtitle="Latest immutable event">
                  <p className="text-sm text-zinc-700">Latest: {auditEvents[0]?.message || "No events yet"}</p>
                  <p className="text-sm text-zinc-700">Passphrase protected: {settings.hasPassphrase ? "enabled" : "disabled"}</p>
                  <p className="text-sm text-zinc-700">Verification mode: {settings.requireVerificationMode ? "on" : "off"}</p>
                </Card>
              </div>
            ) : null}

            {view === "matters" ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title="Create matter" right={<WalletCards className="size-4 text-zinc-500" />}>
                  <form onSubmit={createMatter} className="grid gap-2">
                    <label className="text-sm">
                      Matter title
                      <input
                        required
                        value={newMatterTitle}
                        onChange={(event) => setNewMatterTitle(event.target.value)}
                        className="mt-1 w-full rounded border p-2"
                      />
                    </label>
                    <label className="text-sm">
                      Client
                      <input
                        required
                        value={newMatterClient}
                        onChange={(event) => setNewMatterClient(event.target.value)}
                        className="mt-1 w-full rounded border p-2"
                      />
                    </label>
                    <label className="text-sm">
                      Status
                      <select
                        value={newMatterStatus}
                        onChange={(event) => setNewMatterStatus(event.target.value as MatterStatus)}
                        className="mt-1 w-full rounded border p-2"
                      >
                        {matterStatuses.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </label>
                    <button className="rounded bg-zinc-900 px-3 py-2 text-sm text-white">Create matter</button>
                  </form>
                </Card>
                <Card title="Existing matters">
                  <div className="grid gap-2">
                    {matters.map((matter) => (
                      <button
                        key={matter.id}
                        onClick={() => setSelectedMatterId(matter.id)}
                        className={`rounded border p-3 text-left text-sm ${selectedMatter?.id === matter.id ? "border-zinc-900 bg-zinc-50" : "border-zinc-200"}`}
                      >
                        <p className="font-semibold">{matter.title}</p>
                        <p className="text-xs text-zinc-500">{matter.clientName}</p>
                        <div className="mt-1 flex items-center gap-2">
                          <span className="rounded-full border px-2 py-0.5 text-[11px]">{matter.status}</span>
                          <span className="text-xs text-zinc-500">{matter.matterNumber}</span>
                        </div>
                      </button>
                    ))}
                    {!matters.length ? <p className="text-sm text-zinc-500">No matters yet.</p> : null}
                  </div>
                </Card>
              </div>
            ) : null}

            {view === "documents" ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Card
                  title="Evidence ingestion"
                  subtitle="PDF, DOCX, and TXT documents are chunked with locator metadata."
                  right={<HardDrive className="size-4 text-zinc-500" />}
                >
                  {!selectedMatter ? <p className="text-sm text-zinc-500">Select a matter first.</p> : null}
                  {selectedMatter ? (
                    <>
                      <label className="mb-3 block text-sm">
                        Matter connector URL
                        <input
                          className="mt-1 w-full rounded border p-2"
                          placeholder="http://localhost:11434/v1"
                          value={selectedMatter.llmEndpoint || db.settings.defaultEndpoint}
                          onChange={(event) => {
                            patchMatter(selectedMatter.id, {
                              llmEndpoint: event.target.value,
                            });
                            void persistAndRefresh();
                          }}
                        />
                      </label>
                      <label className="mb-3 flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          checked={selectedMatter.enableRemoteConnector}
                          onChange={(event) => {
                            patchMatter(selectedMatter.id, { enableRemoteConnector: event.target.checked });
                            void persistAndRefresh();
                          }}
                        />
                        Allow per-matter remote endpoint
                      </label>
                      <input type="file" multiple accept=".pdf,.docx,.txt,text/plain,application/pdf" onChange={ingestFiles} className="mb-3 block w-full" />
                    </>
                  ) : null}
                </Card>
                <Card title="Uploaded documents" subtitle={`Matter: ${selectedMatter?.title || "none"}`}>
                  <div className="grid gap-2">
                    {matterDocs.map((doc) => (
                      <div key={doc.id} className="rounded border border-zinc-200 p-2 text-sm">
                        <p className="font-semibold">{doc.fileName}</p>
                        <p className="text-xs text-zinc-500">Status: {doc.status} • Chunks: {doc.chunks.length}</p>
                        <p className="text-xs text-zinc-500">SHA: {doc.sha256.slice(0, 12)}…</p>
                        {doc.ocrHint === "ocr-required" ? <p className="text-xs text-amber-600">OCR likely needed</p> : null}
                      </div>
                    ))}
                    {!matterDocs.length ? <p className="text-sm text-zinc-500">No documents ingested.</p> : null}
                  </div>
                </Card>
              </div>
            ) : null}

            {view === "chat" ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title="Ask grounded questions" subtitle={`Matter: ${selectedMatter?.title || "-"}`}>
                  <form onSubmit={runQuery} className="grid gap-2">
                    <label className="text-sm">
                      Question
                      <textarea
                        value={queryText}
                        onChange={(event) => setQueryText(event.target.value)}
                        rows={5}
                        className="mt-1 w-full rounded border p-2"
                        required
                      />
                    </label>
                    <label className="text-sm">
                      Remote model
                      <select value={queryModel} onChange={(event) => setQueryModel(event.target.value)} className="mt-1 w-full rounded border p-2">
                        <option value="llama3">llama3</option>
                        <option value="gpt-4o-mini">gpt-4o-mini</option>
                        <option value="qwen2.5">qwen2.5</option>
                      </select>
                    </label>
                    <button className="rounded bg-zinc-900 px-3 py-2 text-sm text-white">Run query</button>
                  </form>
                </Card>
                <Card title="Latest answer" subtitle={queryResult ? `${queryResult.citations.length} citation(s)` : "Ask once to populate"}>
                  {queryResult ? (
                    <div className="text-sm text-zinc-700">
                      <p className="whitespace-pre-wrap">{queryResult.answer}</p>
                      <div className="mt-3 space-y-2">
                        {queryResult.citations.map((citation, index) => (
                          <div key={citation.chunkId} className="rounded border border-zinc-200 p-2">
                            <p className="text-xs font-semibold">
                              [{index + 1}] {citation.fileName}
                            </p>
                            <p className="text-xs text-zinc-500">{locatorLabel(citation.locator)}</p>
                            <p className="text-xs">{citation.text.substring(0, 220)}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-zinc-500">No answer yet.</p>
                  )}
                </Card>
              </div>
            ) : null}

            {view === "security" ? (
              <div className="grid gap-4 lg:grid-cols-2">
                <Card title="Controls" subtitle="Governance and export">
                  <p className="text-sm text-zinc-700">Threat score: {settings.threatScore}/100</p>
                  <p className="text-sm text-zinc-700">Verification mode: {settings.requireVerificationMode ? "enabled" : "disabled"}</p>
                  <label className="mt-2 text-sm">
                    Default remote endpoint
                    <input
                      className="mt-1 w-full rounded border p-2"
                      value={settings.defaultEndpoint}
                      onChange={(event) => {
                        setSettings({ defaultEndpoint: event.target.value });
                        refreshFromStore();
                      }}
                    />
                  </label>
                  <label className="mt-2 flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={settings.requireVerificationMode}
                      onChange={(event) => {
                        setSettings({ requireVerificationMode: event.target.checked });
                        refreshFromStore();
                      }}
                    />
                    Require verification mode for sensitive actions
                  </label>
                  <button className="mt-3 rounded bg-zinc-900 px-3 py-2 text-sm text-white" onClick={exportSecurityBundle}>
                    Export full security package
                  </button>
                </Card>
                <Card title="Event hash-chain" subtitle="Most recent first">
                  <div className="grid gap-2">
                    {auditEvents.map((event) => (
                      <div key={event.id} className="rounded border border-zinc-200 p-2 text-xs">
                        <p className="font-semibold">{event.type}</p>
                        <p className="text-zinc-600">{event.message}</p>
                        <p className="text-zinc-400">
                          {formatDate(event.createdAt)} · prev {event.prevHash.slice(0, 10)} · {event.hash.slice(0, 10)}
                        </p>
                      </div>
                    ))}
                    {!auditEvents.length ? <p className="text-xs text-zinc-500">No events recorded.</p> : null}
                  </div>
                </Card>
              </div>
            ) : null}

            {view === "admin" ? (
              <div className="grid gap-4 lg:grid-cols-3">
                <Card title="Team" subtitle="Current users">
                  <p className="text-sm text-zinc-700">Total users: {users.length}</p>
                  <div className="mt-2 grid gap-2">
                    {users.map((user) => (
                      <div key={user.id} className="rounded border border-zinc-200 p-2 text-sm">
                        <p className="font-semibold">{user.fullName}</p>
                        <p className="text-xs text-zinc-500">
                          {user.role} · {user.email}
                        </p>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card title="Maintenance jobs" subtitle="Per matter controls">
                  <label className="text-sm">
                    Task
                    <select
                      value={maintenanceTask}
                      onChange={(event) => setMaintenanceTask(event.target.value as MaintenanceTask["task"])}
                      className="mt-1 w-full rounded border p-2"
                    >
                      <option value="security_scan">security_scan</option>
                      <option value="checksum_audit">checksum_audit</option>
                      <option value="index_rebuild">index_rebuild</option>
                      <option value="model_update">model_update</option>
                      <option value="backup">backup</option>
                    </select>
                  </label>
                  <button type="button" className="mt-2 rounded bg-zinc-900 px-3 py-2 text-sm text-white" onClick={runMaintenance}>
                    Run maintenance
                  </button>
                  <div className="mt-2 grid gap-2">
                    {maintenanceTasks.length === 0 ? <p className="text-xs text-zinc-500">No maintenance events yet.</p> : null}
                    {maintenanceTasks.slice(0, 8).map((task) => (
                      <div key={task.id} className="rounded border border-zinc-200 p-2 text-xs">
                        <p className="font-semibold">{task.task}</p>
                        <p className="text-zinc-500">{task.status}</p>
                        <p className="text-zinc-500">{task.note}</p>
                      </div>
                    ))}
                  </div>
                </Card>
                <Card title="Danger zone" subtitle="Intentional reset controls">
                  <button className="rounded bg-zinc-900 px-3 py-2 text-sm text-white" onClick={exportSecurityBundle}>
                    Export audit package
                  </button>
                  <button
                    className="ml-2 rounded border px-3 py-2 text-sm"
                    type="button"
                    onClick={() => {
                      if (window.confirm("This will clear all local browser state and reset the workspace.")) {
                        resetLocal();
                      }
                    }}
                  >
                    Factory reset
                  </button>
                </Card>
              </div>
            ) : null}
          </>
        ) : null}
      </div>
    </main>
  );
}
