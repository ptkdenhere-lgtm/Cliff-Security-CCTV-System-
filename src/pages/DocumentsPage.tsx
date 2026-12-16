import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  db,
  deleteDoc,
  doc,
  getDocs,
  handleFirestoreError,
  limit,
  OperationType,
  query,
  setDoc,
  updateDoc,
} from '../lib/dataClient';
import { getSessionToken } from '../lib/authSession';
import {
  CheckCircle2,
  Clock,
  Download,
  FileCheck2,
  FileText,
  Folder,
  FolderPlus,
  PenTool,
  Plus,
  Printer,
  Search,
  Send,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { BrandLogo } from '../components/BrandLogo';
import { useToast } from '../components/Toast';
import {
  currentMonthIso,
  formatDateShort,
  makeId,
  todayIso,
} from '../lib/format';
import { logAudit } from '../lib/audit';
import type {
  CompanyDocument,
  DocApprovalStatus,
  DocFolderCategory,
  DocumentCategory,
  DocumentFolder,
  Site,
} from '../types';

type QuickFilter = 'all' | 'pending_md_approval' | 'approved_signed' | 'declined';

const DOC_CATEGORY_LABELS: Record<DocumentCategory, string> = {
  contract: 'Service Contract / SLA',
  tender_pack: 'Tender Submission Pack',
  praz_compliance: 'PRAZ / Tax Compliance',
  quotation: 'Quotation / Proposal',
  sheq_report: 'SHEQ / Monthly Report',
  audit_report: 'Audit / Inspection Report',
  policy: 'Policy / SOP',
  other: 'Other Document',
};

const APPROVAL_LABELS: Record<DocApprovalStatus, string> = {
  stored: 'Stored in Vault',
  pending_md_approval: 'Pending MD / CEO Signature',
  approved_signed: 'Signed & Approved',
  declined: 'Declined',
};

function formatFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DocumentsPage() {
  const { user, profile, effectiveRole, settings } = useAuth();
  const { notify } = useToast();

  const isAdmin = effectiveRole === 'admin';

  const [folders, setFolders] = useState<DocumentFolder[]>([]);
  const [documents, setDocuments] = useState<CompanyDocument[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedFolderId, setSelectedFolderId] = useState<string>('all');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [search, setSearch] = useState('');

  // Create Folder modal
  const [folderModalOpen, setFolderModalOpen] = useState(false);
  const [folderForm, setFolderForm] = useState({
    name: '',
    description: '',
    category: 'general' as DocFolderCategory,
  });

  // Upload / Create Document modal
  const [docModalOpen, setDocModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [docForm, setDocForm] = useState({
    title: '',
    folderId: 'fld_contracts',
    docCategory: 'contract' as DocumentCategory,
    siteId: '',
    clientName: '',
    summary: '',
    sendForMdApproval: true,
    approvalUrgency: 'standard' as 'standard' | 'urgent',
    approvalNote: '',
  });

  // View / Sign / Print Document modal
  const [activeDoc, setActiveDoc] = useState<CompanyDocument | null>(null);
  const [printModeDoc, setPrintModeDoc] = useState<CompanyDocument | null>(null);
  const [downloadingFile, setDownloadingFile] = useState(false);

  // MD / CEO / Admin Signature Pad state
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasDrawnSignature, setHasDrawnSignature] = useState(false);
  const [signatureMode, setSignatureMode] = useState<'drawn' | 'typed'>('drawn');
  const [typedSignature, setTypedSignature] = useState('');
  const [signerTitle, setSignerTitle] = useState('Managing Director / CEO');
  const [decisionNotes, setDecisionNotes] = useState('');
  const [signing, setSigning] = useState(false);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [fldSnap, docSnap, siSnap] = await Promise.all([
        getDocs(query(collection(db, 'docFolders'), limit(100))),
        getDocs(query(collection(db, 'documents'), limit(500))),
        getDocs(query(collection(db, 'sites'), limit(200))),
      ]);
      const loadedFolders = fldSnap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<DocumentFolder, 'id'>) }))
        .sort((a, b) => a.name.localeCompare(b.name));
      setFolders(loadedFolders);
      setDocuments(
        docSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CompanyDocument, 'id'>) }))
          .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      );
      setSites(
        siSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }))
          .sort((a, b) => a.siteName.localeCompare(b.siteName))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'documents');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  // Reset signature canvas whenever activeDoc changes
  useEffect(() => {
    if (!activeDoc) return;
    setHasDrawnSignature(false);
    setTypedSignature(profile?.displayName || '');
    setDecisionNotes(activeDoc.decisionNotes || '');
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
  }, [activeDoc, profile?.displayName]);

  // Canvas pointer drawing handlers
  const getCanvasCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const startDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.setPointerCapture(e.pointerId);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasCoords(e);
    ctx.strokeStyle = '#0f2544';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    setIsDrawing(true);
    setHasDrawnSignature(true);
  };

  const moveDraw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCanvasCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const endDraw = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasDrawnSignature(false);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const id = makeId('fld');
      await setDoc(doc(db, 'docFolders', id), {
        name: folderForm.name.trim().slice(0, 80),
        description: folderForm.description.trim().slice(0, 200),
        category: folderForm.category,
        isSystem: false,
        createdBy: profile.displayName,
        createdAt: now,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'documents',
        action: 'create',
        summary: `Created document folder "${folderForm.name.trim()}".`,
        targetId: id,
      });
      notify(`Folder "${folderForm.name.trim()}" created.`);
      setFolderModalOpen(false);
      setFolderForm({ name: '', description: '', category: 'general' });
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'docFolders');
    } finally {
      setSaving(false);
    }
  };

  const readFileAsBase64 = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected file.'));
      reader.readAsDataURL(file);
    });

  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    setSaving(true);
    try {
      let uploadedMeta:
        | { fileId: string; fileName: string; fileMime: string; fileSizeBytes: number }
        | undefined;

      if (selectedFile) {
        if (selectedFile.size > 5 * 1024 * 1024) {
          notify('File size exceeds 5 MB limit.', 'error');
          setSaving(false);
          return;
        }
        const base64Data = await readFileAsBase64(selectedFile);
        const token = getSessionToken();
        const uploadRes = await fetch('/api/documents/upload', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            fileName: selectedFile.name,
            mimeType: selectedFile.type || 'application/octet-stream',
            base64Data,
          }),
        });
        const uploadJson = (await uploadRes.json()) as {
          fileId?: string;
          fileName?: string;
          fileMime?: string;
          fileSizeBytes?: number;
          error?: string;
        };
        if (!uploadRes.ok || !uploadJson.fileId) {
          throw new Error(uploadJson.error || 'File upload failed.');
        }
        uploadedMeta = {
          fileId: uploadJson.fileId,
          fileName: uploadJson.fileName || selectedFile.name,
          fileMime: uploadJson.fileMime || selectedFile.type,
          fileSizeBytes: uploadJson.fileSizeBytes || selectedFile.size,
        };
      }

      const now = new Date().toISOString();
      const today = todayIso();
      const id = makeId('doc');
      const folder = folders.find((f) => f.id === docForm.folderId) || folders[0];
      const chosenSite = sites.find((s) => s.id === docForm.siteId);
      const docNumber = `DOC-${today.slice(0, 7).replace('-', '')}-${String(
        documents.length + 1
      ).padStart(3, '0')}`;

      const payload: Omit<CompanyDocument, 'id'> = {
        docNumber,
        title: docForm.title.trim().slice(0, 180),
        folderId: folder ? folder.id : docForm.folderId,
        folderName: folder ? folder.name : 'General',
        docCategory: docForm.docCategory,
        summary: docForm.summary.trim().slice(0, 2000),
        siteId: chosenSite?.id || '',
        siteName: chosenSite?.siteName || '',
        clientName: (docForm.clientName || chosenSite?.clientName || '').trim().slice(0, 140),
        ...(uploadedMeta || {}),
        approvalStatus: docForm.sendForMdApproval ? 'pending_md_approval' : 'stored',
        approvalUrgency: docForm.approvalUrgency,
        approvalNote: docForm.approvalNote.trim().slice(0, 400),
        submittedForApprovalByUid: docForm.sendForMdApproval ? user.uid : undefined,
        submittedForApprovalByName: docForm.sendForMdApproval ? profile.displayName : undefined,
        submittedForApprovalByRole: docForm.sendForMdApproval ? effectiveRole : undefined,
        submittedAt: docForm.sendForMdApproval ? now : undefined,
        uploadedByUid: user.uid,
        uploadedByName: profile.displayName,
        uploadedByRole: effectiveRole,
        date: today,
        month: currentMonthIso(),
        createdAt: now,
        updatedAt: now,
      };

      await setDoc(doc(db, 'documents', id), payload);
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'documents',
        action: 'create',
        summary: `${
          docForm.sendForMdApproval
            ? 'Uploaded & sent for MD/CEO approval:'
            : 'Stored document in vault:'
        } ${docNumber} — ${payload.title} (${payload.folderName}).`,
        targetId: id,
      });

      notify(
        docForm.sendForMdApproval
          ? `${docNumber} filed in "${payload.folderName}" and sent to MD/CEO/Admin for signature.`
          : `${docNumber} saved to "${payload.folderName}".`
      );
      setDocModalOpen(false);
      setSelectedFile(null);
      setDocForm({
        title: '',
        folderId: folder?.id || 'fld_contracts',
        docCategory: 'contract',
        siteId: '',
        clientName: '',
        summary: '',
        sendForMdApproval: true,
        approvalUrgency: 'standard',
        approvalNote: '',
      });
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save document.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSendForApproval = async (d: CompanyDocument) => {
    if (!user || !profile) return;
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'documents', d.id), {
        approvalStatus: 'pending_md_approval',
        submittedForApprovalByUid: user.uid,
        submittedForApprovalByName: profile.displayName,
        submittedForApprovalByRole: effectiveRole,
        submittedAt: now,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'documents',
        action: 'update',
        summary: `Sent ${d.docNumber} (${d.title}) to MD/CEO/Admin for approval & signature.`,
        targetId: d.id,
      });
      notify(`${d.docNumber} sent to MD/CEO/Admin for signature.`);
      await loadData();
      if (activeDoc?.id === d.id) {
        setActiveDoc({
          ...d,
          approvalStatus: 'pending_md_approval',
          submittedForApprovalByName: profile.displayName,
          submittedAt: now,
        });
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `documents/${d.id}`);
    }
  };

  const handleMoveFolder = async (d: CompanyDocument, targetFolderId: string) => {
    if (!profile || d.folderId === targetFolderId) return;
    const target = folders.find((f) => f.id === targetFolderId);
    if (!target) return;
    try {
      const now = new Date().toISOString();
      await updateDoc(doc(db, 'documents', d.id), {
        folderId: target.id,
        folderName: target.name,
        updatedAt: now,
      });
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'documents',
        action: 'update',
        summary: `Moved ${d.docNumber} to folder "${target.name}".`,
        targetId: d.id,
      });
      notify(`Moved ${d.docNumber} to "${target.name}".`);
      setActiveDoc((prev) =>
        prev && prev.id === d.id
          ? { ...prev, folderId: target.id, folderName: target.name }
          : prev
      );
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `documents/${d.id}`);
    }
  };

  const handleAdminSignDecision = async (decision: 'approved_signed' | 'declined') => {
    if (!activeDoc || !user || !profile || !isAdmin) return;

    let signatureDataUrl = '';
    let signatureTypedName = '';
    if (decision === 'approved_signed') {
      if (signatureMode === 'drawn') {
        if (!hasDrawnSignature || !canvasRef.current) {
          notify('Please draw your MD / CEO signature in the signature box first.', 'error');
          return;
        }
        signatureDataUrl = canvasRef.current.toDataURL('image/png');
      } else {
        if (!typedSignature.trim()) {
          notify('Please enter your typed signature name.', 'error');
          return;
        }
        signatureTypedName = typedSignature.trim().slice(0, 100);
      }
    }

    setSigning(true);
    try {
      const now = new Date().toISOString();
      const patch: Partial<CompanyDocument> = {
        approvalStatus: decision,
        signedByUid: user.uid,
        signedByName: profile.displayName,
        signedByTitle: signerTitle.trim() || 'Managing Director / CEO',
        signedAt: now,
        signatureType: decision === 'approved_signed' ? signatureMode : undefined,
        signatureDataUrl: decision === 'approved_signed' ? signatureDataUrl : undefined,
        signatureTypedName: decision === 'approved_signed' ? signatureTypedName : undefined,
        decisionNotes: decisionNotes.trim().slice(0, 500),
        updatedAt: now,
      };
      await updateDoc(doc(db, 'documents', activeDoc.id), patch);
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'documents',
        action: decision === 'approved_signed' ? 'approve' : 'decline',
        summary: `${
          decision === 'approved_signed' ? 'Signed & approved' : 'Declined'
        } document ${activeDoc.docNumber} (${activeDoc.title}).`,
        targetId: activeDoc.id,
      });
      notify(
        decision === 'approved_signed'
          ? `${activeDoc.docNumber} signed and approved.`
          : `${activeDoc.docNumber} marked as declined.`
      );
      const updated = { ...activeDoc, ...patch };
      setActiveDoc(updated);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `documents/${activeDoc.id}`);
    } finally {
      setSigning(false);
    }
  };

  const handleOpenAttachment = async (d: CompanyDocument) => {
    if (!d.fileId) return;
    setDownloadingFile(true);
    try {
      const token = getSessionToken();
      const res = await fetch(`/api/documents/file/${encodeURIComponent(d.fileId)}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const txt = await res.text();
        throw new Error(txt || 'Unable to download attachment.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = d.fileName || 'document';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Download failed.', 'error');
    } finally {
      setDownloadingFile(false);
    }
  };

  const handleDeleteDocument = async (d: CompanyDocument) => {
    if (!profile) return;
    try {
      await deleteDoc(doc(db, 'documents', d.id));
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'documents',
        action: 'delete',
        summary: `Deleted document ${d.docNumber} (${d.title}).`,
        targetId: d.id,
      });
      notify(`Deleted ${d.docNumber}.`);
      if (activeDoc?.id === d.id) setActiveDoc(null);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `documents/${d.id}`);
    }
  };

  const pendingCount = documents.filter((d) => d.approvalStatus === 'pending_md_approval').length;
  const signedCount = documents.filter((d) => d.approvalStatus === 'approved_signed').length;
  const declinedCount = documents.filter((d) => d.approvalStatus === 'declined').length;

  const folderCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const d of documents) {
      map[d.folderId] = (map[d.folderId] || 0) + 1;
    }
    return map;
  }, [documents]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((d) => {
      if (selectedFolderId !== 'all' && d.folderId !== selectedFolderId) return false;
      if (quickFilter !== 'all' && d.approvalStatus !== quickFilter) return false;
      if (!q) return true;
      return (
        d.docNumber.toLowerCase().includes(q) ||
        d.title.toLowerCase().includes(q) ||
        d.folderName.toLowerCase().includes(q) ||
        (d.clientName || '').toLowerCase().includes(q) ||
        (d.siteName || '').toLowerCase().includes(q) ||
        (d.fileName || '').toLowerCase().includes(q) ||
        d.summary.toLowerCase().includes(q)
      );
    });
  }, [documents, selectedFolderId, quickFilter, search]);

  if (printModeDoc) {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-3 print-hidden">
          <button
            type="button"
            onClick={() => setPrintModeDoc(null)}
            className="text-sm font-medium text-navy-900 hover:underline cursor-pointer"
          >
            ← Back to Document Vault
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Print / Save PDF
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-8 max-w-3xl mx-auto space-y-6">
          <div className="flex items-start justify-between gap-6 pb-6 border-b border-slate-200">
            <div className="flex items-center gap-4">
              <BrandLogo size="md" />
              <div>
                <h1 className="text-lg font-bold text-navy-900">{settings.companyName}</h1>
                <p className="text-xs text-slate-500">{settings.address}</p>
                <p className="text-xs text-slate-500">
                  {settings.phone} · {settings.email}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-xs font-mono font-semibold text-navy-900">
                {printModeDoc.docNumber}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Folder: {printModeDoc.folderName}
              </p>
              <p className="text-xs font-mono text-slate-500">
                Filed: {formatDateShort(printModeDoc.date)}
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-500 uppercase tracking-wide">
              {DOC_CATEGORY_LABELS[printModeDoc.docCategory]}
            </p>
            <h2 className="text-xl font-bold text-navy-900">{printModeDoc.title}</h2>
            {(printModeDoc.clientName || printModeDoc.siteName) && (
              <p className="text-sm text-slate-600">
                {printModeDoc.clientName}
                {printModeDoc.clientName && printModeDoc.siteName ? ' · ' : ''}
                {printModeDoc.siteName}
              </p>
            )}
          </div>

          <div className="border border-slate-200 rounded-md p-4 bg-slate-50/50 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed">
            {printModeDoc.summary}
          </div>

          {printModeDoc.fileName && (
            <p className="text-xs text-slate-600">
              Attached file: <span className="font-mono">{printModeDoc.fileName}</span> (
              {formatFileSize(printModeDoc.fileSizeBytes)})
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 pt-6 border-t border-slate-200 text-xs">
            <div className="space-y-1">
              <p className="font-semibold text-navy-900">Submitted / Prepared By</p>
              <p className="text-slate-700">
                {printModeDoc.submittedForApprovalByName || printModeDoc.uploadedByName} (
                {(printModeDoc.submittedForApprovalByRole || printModeDoc.uploadedByRole).toUpperCase()}
                )
              </p>
              {printModeDoc.submittedAt && (
                <p className="font-mono text-slate-500">
                  Sent: {formatDateShort(printModeDoc.submittedAt.slice(0, 10))}
                </p>
              )}
              {printModeDoc.approvalNote && (
                <p className="text-slate-600 pt-1">Note: {printModeDoc.approvalNote}</p>
              )}
            </div>

            <div className="space-y-2 border border-slate-200 rounded-md p-4 bg-white">
              <p className="font-semibold text-navy-900">
                Executive Authorization (MD / CEO / Admin)
              </p>
              <p
                className={`font-semibold ${
                  printModeDoc.approvalStatus === 'approved_signed'
                    ? 'text-emerald-700'
                    : printModeDoc.approvalStatus === 'declined'
                    ? 'text-red-700'
                    : 'text-amber-700'
                }`}
              >
                {APPROVAL_LABELS[printModeDoc.approvalStatus]}
              </p>

              {printModeDoc.approvalStatus === 'approved_signed' && (
                <>
                  {printModeDoc.signatureDataUrl ? (
                    <div className="py-2">
                      <img
                        src={printModeDoc.signatureDataUrl}
                        alt="MD / CEO Signature"
                        className="h-16 object-contain border-b border-slate-300 pb-1"
                      />
                    </div>
                  ) : (
                    <p className="text-2xl font-serif italic text-navy-900 py-2 border-b border-slate-300">
                      {printModeDoc.signatureTypedName || printModeDoc.signedByName}
                    </p>
                  )}
                  <p className="text-slate-800 font-medium">{printModeDoc.signedByName}</p>
                  <p className="text-slate-500">{printModeDoc.signedByTitle}</p>
                  {printModeDoc.signedAt && (
                    <p className="font-mono text-slate-500">
                      Signed: {printModeDoc.signedAt.slice(0, 10)} ·{' '}
                      {printModeDoc.signedAt.slice(11, 16)} UTC
                    </p>
                  )}
                </>
              )}
              {printModeDoc.decisionNotes && (
                <p className="text-slate-600 pt-1">Remarks: {printModeDoc.decisionNotes}</p>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">
            Document Vault &amp; MD Approvals
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Centralized company folders for contracts, tenders, PRAZ, SHEQ reports &amp; MD / CEO /
            Admin signatures
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFolderModalOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            New folder
          </button>
          <button
            type="button"
            onClick={() => {
              setDocForm((prev) => ({
                ...prev,
                folderId:
                  selectedFolderId !== 'all'
                    ? selectedFolderId
                    : folders[0]?.id || 'fld_contracts',
                sendForMdApproval: !isAdmin,
              }));
              setSelectedFile(null);
              setDocModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            Upload / send document
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Total stored documents</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-navy-900 mt-1">
            {documents.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Organized across {folders.length} company folders
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Awaiting MD / CEO signature</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              pendingCount > 0 ? 'text-amber-700' : 'text-emerald-700'
            }`}
          >
            {pendingCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            {isAdmin ? 'Ready for your signature' : 'Sent to MD / CEO / Admin'}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Signed &amp; approved</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
            {signedCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Executed &amp; archived with signature</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <p className="text-xs text-slate-500">Declined / returned</p>
          <p
            className={`text-2xl font-bold font-mono tabular-nums mt-1 ${
              declinedCount > 0 ? 'text-red-700' : 'text-slate-600'
            }`}
          >
            {declinedCount}
          </p>
          <p className="text-xs text-slate-500 mt-1">Can be revised &amp; re-submitted</p>
        </div>
      </div>

      {/* Main Folder + Vault Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-5 items-start">
        {/* Folders Sidebar */}
        <aside className="bg-white border border-slate-200 rounded-lg p-3 space-y-4">
          <div className="space-y-1">
            <p className="px-2 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
              Approval Queue
            </p>
            {(
              [
                ['all', 'All documents', documents.length],
                ['pending_md_approval', 'Pending MD signature', pendingCount],
                ['approved_signed', 'Signed & approved', signedCount],
                ['declined', 'Declined', declinedCount],
              ] as const
            ).map(([k, label, cnt]) => (
              <button
                key={k}
                type="button"
                onClick={() => setQuickFilter(k)}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                  quickFilter === k
                    ? 'bg-navy-900 text-white font-medium'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span className="truncate">{label}</span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    quickFilter === k ? 'text-slate-200' : 'text-slate-400'
                  }`}
                >
                  {cnt}
                </span>
              </button>
            ))}
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-1">
            <div className="flex items-center justify-between px-2 mb-1">
              <p className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                Company Folders
              </p>
              <button
                type="button"
                onClick={() => setFolderModalOpen(true)}
                className="text-[11px] font-medium text-navy-900 hover:underline cursor-pointer"
              >
                + Add
              </button>
            </div>
            <button
              type="button"
              onClick={() => setSelectedFolderId('all')}
              className={`w-full flex items-center justify-between px-2.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer ${
                selectedFolderId === 'all'
                  ? 'bg-slate-100 text-navy-900 font-semibold'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <span className="flex items-center gap-2 truncate">
                <Folder className="w-3.5 h-3.5 text-navy-900 shrink-0" />
                All folders
              </span>
              <span className="font-mono tabular-nums text-[11px] text-slate-400">
                {documents.length}
              </span>
            </button>
            {folders.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setSelectedFolderId(f.id)}
                title={f.description}
                className={`w-full flex items-center justify-between px-2.5 py-1.5 text-xs rounded-md transition-colors cursor-pointer text-left ${
                  selectedFolderId === f.id
                    ? 'bg-slate-100 text-navy-900 font-semibold'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Folder className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span className="truncate">{f.name}</span>
                </span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400 ml-2 shrink-0">
                  {folderCounts[f.id] || 0}
                </span>
              </button>
            ))}
          </div>
        </aside>

        {/* Document List */}
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-navy-900">
                {selectedFolderId === 'all'
                  ? 'All Company Folders'
                  : folders.find((f) => f.id === selectedFolderId)?.name || 'Folder'}
              </h2>
              {selectedFolderId !== 'all' && (
                <p className="text-xs text-slate-500 mt-0.5">
                  {folders.find((f) => f.id === selectedFolderId)?.description}
                </p>
              )}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search doc #, title, client, file..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Doc # &amp; Date</th>
                  <th className="px-4 py-3 font-medium">Title &amp; Folder</th>
                  <th className="px-4 py-3 font-medium">Client / File</th>
                  <th className="px-4 py-3 font-medium">Approval &amp; Signature</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                      Loading documents...
                    </td>
                  </tr>
                ) : filteredDocs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                      No documents match this folder or filter.
                    </td>
                  </tr>
                ) : (
                  filteredDocs.map((d) => (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 align-top whitespace-nowrap">
                        <p className="font-mono text-xs font-semibold text-navy-900">
                          {d.docNumber}
                        </p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {formatDateShort(d.date)}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top max-w-xs">
                        <button
                          type="button"
                          onClick={() => setActiveDoc(d)}
                          className="font-medium text-slate-900 hover:text-navy-900 hover:underline text-left text-xs cursor-pointer"
                        >
                          {d.title}
                        </button>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          Folder: {d.folderName} · {DOC_CATEGORY_LABELS[d.docCategory]}
                        </p>
                      </td>
                      <td className="px-4 py-3 align-top text-xs">
                        <p className="text-slate-800">{d.clientName || d.siteName || 'Internal'}</p>
                        {d.fileName ? (
                          <p className="font-mono text-[11px] text-slate-500 mt-0.5 truncate max-w-[190px]">
                            {d.fileName} ({formatFileSize(d.fileSizeBytes)})
                          </p>
                        ) : (
                          <p className="text-[11px] text-slate-400 mt-0.5">
                            By {d.uploadedByName}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 align-top text-xs whitespace-nowrap">
                        {d.approvalStatus === 'approved_signed' ? (
                          <div>
                            <p className="font-medium text-emerald-700 inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              Signed &amp; Approved
                            </p>
                            <p className="text-[11px] text-slate-500">
                              By {d.signedByName} · {d.signedAt?.slice(0, 10)}
                            </p>
                          </div>
                        ) : d.approvalStatus === 'pending_md_approval' ? (
                          <div>
                            <p className="font-medium text-amber-700 inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5" />
                              Pending MD Signature
                              {d.approvalUrgency === 'urgent' ? ' (Urgent)' : ''}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              From {d.submittedForApprovalByName || d.uploadedByName}
                            </p>
                          </div>
                        ) : d.approvalStatus === 'declined' ? (
                          <div>
                            <p className="font-medium text-red-700 inline-flex items-center gap-1">
                              <XCircle className="w-3.5 h-3.5" />
                              Declined
                            </p>
                            <p className="text-[11px] text-slate-500">By {d.signedByName}</p>
                          </div>
                        ) : (
                          <span className="text-slate-500">Stored in Folder</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right align-top whitespace-nowrap space-x-2">
                        {isAdmin && d.approvalStatus === 'pending_md_approval' && (
                          <button
                            type="button"
                            onClick={() => setActiveDoc(d)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded cursor-pointer"
                          >
                            <PenTool className="w-3 h-3" />
                            Review &amp; Sign
                          </button>
                        )}
                        {(!isAdmin || d.approvalStatus !== 'pending_md_approval') && (
                          <button
                            type="button"
                            onClick={() => setActiveDoc(d)}
                            className="text-xs font-medium text-navy-900 hover:underline cursor-pointer"
                          >
                            Open
                          </button>
                        )}
                        {(d.approvalStatus === 'stored' || d.approvalStatus === 'declined') && (
                          <button
                            type="button"
                            onClick={() => void handleSendForApproval(d)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline cursor-pointer"
                          >
                            <Send className="w-3 h-3" />
                            Send to MD
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setPrintModeDoc(d)}
                          className="text-slate-500 hover:text-navy-900 cursor-pointer"
                          title="Print / Save PDF"
                        >
                          <Printer className="w-3.5 h-3.5 inline" />
                        </button>
                        {(isAdmin ||
                          (d.uploadedByUid === user?.uid && d.approvalStatus === 'stored')) && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteDocument(d)}
                            className="text-slate-400 hover:text-red-700 cursor-pointer"
                            title="Delete document"
                          >
                            <Trash2 className="w-3.5 h-3.5 inline" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* MODAL: NEW FOLDER */}
      <Modal
        open={folderModalOpen}
        title="Create company document folder"
        onClose={() => setFolderModalOpen(false)}
        maxWidthClass="max-w-md"
      >
        <form onSubmit={(e) => void handleCreateFolder(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Folder name</label>
            <input
              type="text"
              required
              value={folderForm.name}
              onChange={(e) => setFolderForm({ ...folderForm, name: e.target.value })}
              placeholder="e.g. Board Resolutions & Directives"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Department / Area</label>
            <select
              value={folderForm.category}
              onChange={(e) =>
                setFolderForm({ ...folderForm, category: e.target.value as DocFolderCategory })
              }
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="contracts">Contracts &amp; SLAs</option>
              <option value="tenders">Tenders &amp; PRAZ</option>
              <option value="sheq">SHEQ &amp; Safety</option>
              <option value="proposals">Quotations &amp; Proposals</option>
              <option value="operations">Operations &amp; Audits</option>
              <option value="hr">HR &amp; Staff</option>
              <option value="finance">Finance &amp; Approvals</option>
              <option value="general">General</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Description</label>
            <input
              type="text"
              value={folderForm.description}
              onChange={(e) => setFolderForm({ ...folderForm, description: e.target.value })}
              placeholder="What documents belong in this folder?"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setFolderModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving ? 'Creating...' : 'Create folder'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: UPLOAD / CREATE DOCUMENT */}
      <Modal
        open={docModalOpen}
        title="Store document & route for MD / CEO approval"
        onClose={() => setDocModalOpen(false)}
        maxWidthClass="max-w-xl"
      >
        <form onSubmit={(e) => void handleCreateDocument(e)} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Document title</label>
            <input
              type="text"
              required
              value={docForm.title}
              onChange={(e) => setDocForm({ ...docForm, title: e.target.value })}
              placeholder="e.g. ZimPlastics Guarding Service Contract (24 Months)"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Store in folder</label>
              <select
                value={docForm.folderId}
                onChange={(e) => setDocForm({ ...docForm, folderId: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {folders.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Document type</label>
              <select
                value={docForm.docCategory}
                onChange={(e) =>
                  setDocForm({ ...docForm, docCategory: e.target.value as DocumentCategory })
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                {Object.entries(DOC_CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Linked site (optional)
              </label>
              <select
                value={docForm.siteId}
                onChange={(e) => {
                  const s = sites.find((x) => x.id === e.target.value);
                  setDocForm({
                    ...docForm,
                    siteId: e.target.value,
                    clientName: s ? s.clientName : docForm.clientName,
                  });
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="">Company-wide / General</option>
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.siteCode} · {s.siteName}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Client / Authority (optional)
              </label>
              <input
                type="text"
                value={docForm.clientName}
                onChange={(e) => setDocForm({ ...docForm, clientName: e.target.value })}
                placeholder="e.g. City of Harare / ZimPlastics"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Document brief / terms / key details
            </label>
            <textarea
              rows={3}
              required
              value={docForm.summary}
              onChange={(e) => setDocForm({ ...docForm, summary: e.target.value })}
              placeholder="Paste or summarize key clauses, pricing, compliance checklist, or approval request details..."
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70 space-y-2">
            <label className="block text-xs font-semibold text-navy-900">
              Attach file (PDF, Word, Excel, CSV, PNG/JPG — max 5 MB)
            </label>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded cursor-pointer">
                <Upload className="w-3.5 h-3.5" />
                Choose file
                <input
                  type="file"
                  accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                  className="sr-only"
                />
              </label>
              <span className="text-xs text-slate-600 truncate">
                {selectedFile
                  ? `${selectedFile.name} (${formatFileSize(selectedFile.size)})`
                  : 'No file selected (optional — text summary still saved)'}
              </span>
            </div>
          </div>

          <div className="border border-slate-200 rounded-md p-3 space-y-2.5">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-navy-900 cursor-pointer">
              <input
                type="checkbox"
                checked={docForm.sendForMdApproval}
                onChange={(e) =>
                  setDocForm({ ...docForm, sendForMdApproval: e.target.checked })
                }
              />
              Send directly to MD / CEO / Admin for approval &amp; signature
            </label>
            {docForm.sendForMdApproval && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                <div>
                  <label className="block text-[11px] text-slate-600 mb-1">Priority</label>
                  <select
                    value={docForm.approvalUrgency}
                    onChange={(e) =>
                      setDocForm({
                        ...docForm,
                        approvalUrgency: e.target.value as 'standard' | 'urgent',
                      })
                    }
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded bg-white"
                  >
                    <option value="standard">Standard</option>
                    <option value="urgent">Urgent (Deadline)</option>
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-slate-600 mb-1">
                    Note for MD / CEO / Admin
                  </label>
                  <input
                    type="text"
                    value={docForm.approvalNote}
                    onChange={(e) => setDocForm({ ...docForm, approvalNote: e.target.value })}
                    placeholder="e.g. Tender closes Friday 10:00 AM — requires MD signature"
                    className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                  />
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDocModalOpen(false)}
              className="px-4 py-2 text-sm text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              {saving
                ? 'Saving...'
                : docForm.sendForMdApproval
                ? 'Save & Send to MD'
                : 'Save to Folder'}
            </button>
          </div>
        </form>
      </Modal>

      {/* MODAL: VIEW DOCUMENT, MOVE FOLDER & MD/CEO SIGNATURE PAD */}
      <Modal
        open={Boolean(activeDoc)}
        title={activeDoc ? `${activeDoc.docNumber} · ${activeDoc.title}` : 'Document'}
        onClose={() => setActiveDoc(null)}
        maxWidthClass="max-w-2xl"
      >
        {activeDoc && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs border-b border-slate-200 pb-3">
              <div className="space-y-0.5 text-slate-600">
                <p>
                  <span className="font-medium text-navy-900">Type:</span>{' '}
                  {DOC_CATEGORY_LABELS[activeDoc.docCategory]} ·{' '}
                  <span className="font-medium text-navy-900">Filed:</span>{' '}
                  <span className="font-mono">{formatDateShort(activeDoc.date)}</span>
                </p>
                {(activeDoc.clientName || activeDoc.siteName) && (
                  <p>
                    <span className="font-medium text-navy-900">Client / Site:</span>{' '}
                    {activeDoc.clientName}
                    {activeDoc.clientName && activeDoc.siteName ? ' · ' : ''}
                    {activeDoc.siteName}
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label className="text-[11px] text-slate-500">Folder:</label>
                <select
                  value={activeDoc.folderId}
                  onChange={(e) => void handleMoveFolder(activeDoc, e.target.value)}
                  className="px-2.5 py-1 text-xs border border-slate-300 rounded bg-white"
                >
                  {folders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border border-slate-200 rounded-md p-3.5 bg-slate-50/60 text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
              {activeDoc.summary}
            </div>

            {activeDoc.fileId && (
              <div className="flex items-center justify-between gap-3 border border-slate-200 rounded-md px-3.5 py-2.5 bg-white">
                <div className="flex items-center gap-2 min-w-0 text-xs">
                  <FileText className="w-4 h-4 text-navy-900 shrink-0" />
                  <span className="font-mono text-slate-800 truncate">{activeDoc.fileName}</span>
                  <span className="text-slate-400 shrink-0">
                    ({formatFileSize(activeDoc.fileSizeBytes)})
                  </span>
                </div>
                <button
                  type="button"
                  disabled={downloadingFile}
                  onClick={() => void handleOpenAttachment(activeDoc)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-navy-900 bg-slate-100 hover:bg-slate-200 rounded cursor-pointer shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  {downloadingFile ? 'Downloading...' : 'Download file'}
                </button>
              </div>
            )}

            {activeDoc.approvalNote && (
              <p className="text-xs text-slate-600">
                <span className="font-semibold text-navy-900">Submission note:</span>{' '}
                {activeDoc.approvalNote}
              </p>
            )}

            {/* Existing Signature / Decision Display */}
            {activeDoc.approvalStatus === 'approved_signed' && (
              <div className="border border-emerald-200 bg-emerald-50/40 rounded-md p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-emerald-800 inline-flex items-center gap-1.5">
                    <FileCheck2 className="w-4 h-4" />
                    Signed &amp; Approved by MD / CEO / Admin
                  </p>
                  <span className="font-mono text-[11px] text-slate-500">
                    {activeDoc.signedAt?.slice(0, 10)}
                  </span>
                </div>
                {activeDoc.signatureDataUrl ? (
                  <img
                    src={activeDoc.signatureDataUrl}
                    alt="MD / CEO Signature"
                    className="h-16 bg-white border border-slate-200 rounded px-3 py-1 object-contain"
                  />
                ) : (
                  <p className="text-2xl font-serif italic text-navy-900 bg-white border border-slate-200 rounded px-4 py-2 inline-block">
                    {activeDoc.signatureTypedName || activeDoc.signedByName}
                  </p>
                )}
                <p className="text-xs text-slate-700">
                  {activeDoc.signedByName} · {activeDoc.signedByTitle}
                </p>
                {activeDoc.decisionNotes && (
                  <p className="text-xs text-slate-600">Remarks: {activeDoc.decisionNotes}</p>
                )}
              </div>
            )}

            {activeDoc.approvalStatus === 'declined' && (
              <div className="border border-red-200 bg-red-50/40 rounded-md p-3.5 text-xs space-y-1">
                <p className="font-semibold text-red-700">
                  Declined by {activeDoc.signedByName} ({activeDoc.signedAt?.slice(0, 10)})
                </p>
                {activeDoc.decisionNotes && (
                  <p className="text-slate-700">Reason: {activeDoc.decisionNotes}</p>
                )}
              </div>
            )}

            {/* MD / CEO / ADMIN INTERACTIVE SIGNATURE PAD */}
            {isAdmin && activeDoc.approvalStatus === 'pending_md_approval' && (
              <div className="border-2 border-navy-900 rounded-md p-4 space-y-3 bg-white">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-navy-900 uppercase tracking-wide">
                      MD / CEO / Admin Electronic Signature
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Sign below to authorize and lock this document
                    </p>
                  </div>
                  <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded text-[11px]">
                    <button
                      type="button"
                      onClick={() => setSignatureMode('drawn')}
                      className={`px-2.5 py-1 rounded cursor-pointer ${
                        signatureMode === 'drawn'
                          ? 'bg-white text-navy-900 font-medium shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      Draw signature
                    </button>
                    <button
                      type="button"
                      onClick={() => setSignatureMode('typed')}
                      className={`px-2.5 py-1 rounded cursor-pointer ${
                        signatureMode === 'typed'
                          ? 'bg-white text-navy-900 font-medium shadow-sm'
                          : 'text-slate-600'
                      }`}
                    >
                      Type signature
                    </button>
                  </div>
                </div>

                {signatureMode === 'drawn' ? (
                  <div className="space-y-1.5">
                    <div className="border border-slate-300 rounded-md bg-slate-50/40 relative">
                      <canvas
                        ref={canvasRef}
                        width={540}
                        height={140}
                        onPointerDown={startDraw}
                        onPointerMove={moveDraw}
                        onPointerUp={endDraw}
                        onPointerCancel={endDraw}
                        className="w-full h-32 touch-none cursor-crosshair block"
                      />
                      {!hasDrawnSignature && (
                        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-slate-400">
                          Draw signature here with mouse or touch
                        </span>
                      )}
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={clearCanvas}
                        className="text-[11px] text-slate-500 hover:text-navy-900 hover:underline cursor-pointer"
                      >
                        Clear signature pad
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      Typed executive signature
                    </label>
                    <input
                      type="text"
                      value={typedSignature}
                      onChange={(e) => setTypedSignature(e.target.value)}
                      placeholder="Full name"
                      className="w-full px-3 py-2 text-lg font-serif italic border border-slate-300 rounded-md"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Signer title</label>
                    <input
                      type="text"
                      value={signerTitle}
                      onChange={(e) => setSignerTitle(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">
                      Approval / Decline remarks
                    </label>
                    <input
                      type="text"
                      value={decisionNotes}
                      onChange={(e) => setDecisionNotes(e.target.value)}
                      placeholder="Optional note for SHEQ / file record"
                      className="w-full px-2.5 py-1.5 text-xs border border-slate-300 rounded"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    disabled={signing}
                    onClick={() => void handleAdminSignDecision('declined')}
                    className="px-3.5 py-2 text-xs font-medium text-red-700 bg-white border border-red-300 hover:bg-red-50 rounded-md cursor-pointer"
                  >
                    Decline
                  </button>
                  <button
                    type="button"
                    disabled={signing}
                    onClick={() => void handleAdminSignDecision('approved_signed')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
                  >
                    <PenTool className="w-3.5 h-3.5" />
                    {signing ? 'Signing...' : 'Sign & Approve Document'}
                  </button>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const target = activeDoc;
                    setActiveDoc(null);
                    setPrintModeDoc(target);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print / Save PDF
                </button>
                {(activeDoc.approvalStatus === 'stored' ||
                  activeDoc.approvalStatus === 'declined') && (
                  <button
                    type="button"
                    onClick={() => void handleSendForApproval(activeDoc)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Send to MD / CEO for Approval
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveDoc(null)}
                className="px-4 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
