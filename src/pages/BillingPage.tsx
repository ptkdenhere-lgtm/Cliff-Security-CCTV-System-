import React, { useCallback, useEffect, useState } from 'react';
import {
  collection,
  db,
  doc,
  getDocs,
  handleFirestoreError,
  limit,
  OperationType,
  query,
  setDoc,
  updateDoc,
  writeBatch,
} from '../lib/dataClient';
import {
  ArrowRightLeft,
  Banknote,
  Copy,
  FilePlus2,
  Mail,
  Plus,
  Printer,
  Trash2,
  Zap,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { BrandLogo } from '../components/BrandLogo';
import { useToast } from '../components/Toast';
import {
  addDaysIso,
  currentMonthIso,
  formatDateShort,
  formatMoney,
  formatUsd,
  makeId,
  round2,
  todayIso,
} from '../lib/format';
import { logAudit } from '../lib/audit';
import type {
  Currency,
  InvoiceDoc,
  InvoiceLineItem,
  InvoiceStatus,
  PaymentRecord,
  Site,
} from '../types';

export function BillingPage() {
  const { user, profile, effectiveRole, settings } = useAuth();
  const { notify } = useToast();

  const isQuoteOnlyRole = effectiveRole === 'sheq';
  const [tab, setTab] = useState<'invoice' | 'quote' | 'payments'>(
    isQuoteOnlyRole ? 'quote' : 'invoice'
  );
  const [docsList, setDocsList] = useState<InvoiceDoc[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [sites, setSites] = useState<Site[]>([]);
  const [loading, setLoading] = useState(true);
  const [genMonth, setGenMonth] = useState(currentMonthIso());
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (isQuoteOnlyRole && tab !== 'quote') {
      setTab('quote');
    }
  }, [isQuoteOnlyRole, tab]);

  // Create custom invoice/quote modal
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [docType, setDocType] = useState<'invoice' | 'quote'>('invoice');
  const [selectedSiteId, setSelectedSiteId] = useState('');
  const [clientName, setClientName] = useState('');
  const [clientEmail, setClientEmail] = useState('');
  const [clientAddress, setClientAddress] = useState('');
  const [currency, setCurrency] = useState<Currency>('USD');
  const [issueDate, setIssueDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState(addDaysIso(todayIso(), 30));
  const [applyVat, setApplyVat] = useState(true);
  const [notes, setNotes] = useState('Thank you for trusting Cliff Security.');
  const [items, setItems] = useState<InvoiceLineItem[]>([
    { description: 'Security guarding services', quantity: 1, unitPrice: 1000, amount: 1000 },
  ]);

  // Payment modal
  const [payDoc, setPayDoc] = useState<InvoiceDoc | null>(null);
  const [payDate, setPayDate] = useState(todayIso());
  const [payCurrency, setPayCurrency] = useState<Currency>('USD');
  const [payAmount, setPayAmount] = useState(0);
  const [payRate, setPayRate] = useState(settings.exchangeRate);
  const [payMethod, setPayMethod] = useState('Bank Transfer');
  const [payRef, setPayRef] = useState('');

  // Print / Email preview
  const [previewDoc, setPreviewDoc] = useState<InvoiceDoc | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const [invSnap, paySnap, siSnap] = await Promise.all([
        getDocs(query(collection(db, 'invoices'), limit(400))),
        getDocs(query(collection(db, 'payments'), limit(300))),
        getDocs(query(collection(db, 'sites'), limit(200))),
      ]);
      setDocsList(
        invSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<InvoiceDoc, 'id'>) }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
      setPayments(
        paySnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<PaymentRecord, 'id'>) }))
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      );
      setSites(
        siSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Site, 'id'>) }))
          .filter((s) => s.status === 'active')
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'invoices');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleGenerateContractInvoices = async () => {
    if (!profile) return;
    if (sites.length === 0) {
      notify('No active site contracts found.', 'error');
      return;
    }
    setGenerating(true);
    try {
      const existingSiteMonths = new Set(
        docsList
          .filter((d) => d.docType === 'invoice' && d.month === genMonth && d.siteId)
          .map((d) => d.siteId as string)
      );
      const toCreate = sites.filter((s) => !existingSiteMonths.has(s.id));
      if (toCreate.length === 0) {
        notify(`Contract invoices for ${genMonth} have already been generated.`);
        return;
      }

      const now = new Date().toISOString();
      const issue = `${genMonth}-01`;
      const due = addDaysIso(issue, 30);
      const batch = writeBatch(db);
      let seq = docsList.filter((d) => d.docType === 'invoice').length + 1;

      for (const s of toCreate) {
        const unitPrice = s.billingCurrency === 'USD' ? s.contractRateUsd : s.contractRateZig;
        const vatRate = s.chargeVat ? settings.vatRate : 0;
        const subtotal = round2(unitPrice);
        const vatAmount = round2(subtotal * (vatRate / 100));
        const total = round2(subtotal + vatAmount);
        const docNumber = `INV-${genMonth.replace('-', '')}-${String(seq++).padStart(3, '0')}`;
        const id = makeId('inv');

        batch.set(doc(db, 'invoices', id), {
          docNumber,
          docType: 'invoice',
          siteId: s.id,
          siteName: s.siteName,
          clientName: s.clientName,
          clientEmail: s.clientEmail || '',
          clientAddress: s.clientAddress || '',
          issueDate: issue,
          dueDate: due,
          month: genMonth,
          currency: s.billingCurrency,
          exchangeRateAtIssue: settings.exchangeRate,
          items: [
            {
              description: `Monthly Security Guarding — ${s.siteName} (${s.requiredDay} Day / ${s.requiredNight} Night) · ${genMonth}`,
              quantity: 1,
              unitPrice: subtotal,
              amount: subtotal,
            },
          ],
          subtotal,
          vatRate,
          vatAmount,
          total,
          paidAmount: 0,
          exchangeVarianceUsd: 0,
          status: 'sent',
          notes: 'Please reference the invoice number on all USD FCA or ZiG transfers.',
          createdAt: now,
          updatedAt: now,
        });
      }

      await batch.commit();
      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'billing',
        action: 'create',
        summary: `Generated ${toCreate.length} monthly contract invoice(s) for ${genMonth}.`,
      });
      notify(`Generated ${toCreate.length} contract invoice(s) for ${genMonth}.`);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'invoices/generate');
    } finally {
      setGenerating(false);
    }
  };

  const openCustomModal = (type: 'invoice' | 'quote') => {
    setDocType(type);
    setSelectedSiteId('');
    setClientName('');
    setClientEmail('');
    setClientAddress('');
    setCurrency('USD');
    const t = todayIso();
    setIssueDate(t);
    setDueDate(addDaysIso(t, type === 'quote' ? 14 : 30));
    setApplyVat(true);
    setNotes(
      type === 'quote'
        ? 'Quotation valid for 14 days. Rates quoted exclusive of ad-hoc event cover.'
        : 'Payment due within 30 days. Quote invoice number as payment reference.'
    );
    setItems([{ description: '', quantity: 1, unitPrice: 0, amount: 0 }]);
    setCreateOpen(true);
  };

  const updateItem = (idx: number, patch: Partial<InvoiceLineItem>) => {
    setItems((prev) =>
      prev.map((it, i) => {
        if (i !== idx) return it;
        const next = { ...it, ...patch };
        next.amount = round2((Number(next.quantity) || 0) * (Number(next.unitPrice) || 0));
        return next;
      })
    );
  };

  const customSubtotal = round2(items.reduce((a, i) => a + i.amount, 0));
  const customVat = applyVat ? round2(customSubtotal * (settings.vatRate / 100)) : 0;
  const customTotal = round2(customSubtotal + customVat);

  const handleSaveCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    const cleanItems = items
      .filter((i) => i.description.trim())
      .slice(0, 25)
      .map((i) => ({
        description: i.description.trim().slice(0, 200),
        quantity: Math.max(0, Number(i.quantity) || 1),
        unitPrice: Math.max(0, Number(i.unitPrice) || 0),
        amount: round2((Number(i.quantity) || 1) * (Number(i.unitPrice) || 0)),
      }));
    if (cleanItems.length === 0) {
      notify('Add at least one line item with a description.', 'error');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const prefix = docType === 'quote' ? 'QT' : 'INV';
      const count = docsList.filter((d) => d.docType === docType).length + 1;
      const docNumber = `${prefix}-${issueDate.slice(0, 7).replace('-', '')}-${String(count).padStart(3, '0')}`;
      const id = makeId(docType === 'quote' ? 'qt' : 'inv');

      const subtotal = round2(cleanItems.reduce((a, i) => a + i.amount, 0));
      const vatRate = applyVat ? settings.vatRate : 0;
      const vatAmount = round2(subtotal * (vatRate / 100));
      const total = round2(subtotal + vatAmount);

      const chosenSite = selectedSiteId ? sites.find((s) => s.id === selectedSiteId) : undefined;

      await setDoc(doc(db, 'invoices', id), {
        docNumber,
        docType,
        siteId: chosenSite ? chosenSite.id : '',
        siteName: chosenSite ? chosenSite.siteName : '',
        clientName: clientName.trim().slice(0, 120),
        clientEmail: clientEmail.trim().slice(0, 200),
        clientAddress: clientAddress.trim().slice(0, 240),
        issueDate,
        dueDate,
        month: issueDate.slice(0, 7),
        currency,
        exchangeRateAtIssue: settings.exchangeRate,
        items: cleanItems,
        subtotal,
        vatRate,
        vatAmount,
        total,
        paidAmount: 0,
        exchangeVarianceUsd: 0,
        status: 'sent',
        notes: notes.trim().slice(0, 500),
        createdAt: now,
        updatedAt: now,
      });

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'billing',
        action: 'create',
        summary: `Created custom ${docType} ${docNumber} for ${clientName.trim()} (${formatMoney(total, currency)}).`,
        targetId: id,
      });

      notify(`${docType === 'quote' ? 'Quotation' : 'Invoice'} ${docNumber} created.`);
      setCreateOpen(false);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'invoices');
    } finally {
      setSaving(false);
    }
  };

  const handleConvertQuote = async (quote: InvoiceDoc) => {
    if (!profile) return;
    try {
      const now = new Date().toISOString();
      const count = docsList.filter((d) => d.docType === 'invoice').length + 1;
      const docNumber = `INV-${todayIso().slice(0, 7).replace('-', '')}-${String(count).padStart(3, '0')}`;
      const newId = makeId('inv');

      await setDoc(doc(db, 'invoices', newId), {
        docNumber,
        docType: 'invoice',
        siteId: quote.siteId || '',
        siteName: quote.siteName || '',
        clientName: quote.clientName,
        clientEmail: quote.clientEmail || '',
        clientAddress: quote.clientAddress || '',
        issueDate: todayIso(),
        dueDate: addDaysIso(todayIso(), 30),
        month: currentMonthIso(),
        currency: quote.currency,
        exchangeRateAtIssue: settings.exchangeRate,
        items: quote.items,
        subtotal: quote.subtotal,
        vatRate: quote.vatRate,
        vatAmount: quote.vatAmount,
        total: quote.total,
        paidAmount: 0,
        exchangeVarianceUsd: 0,
        status: 'sent',
        notes: `Converted from quotation ${quote.docNumber}.`,
        createdAt: now,
        updatedAt: now,
      });

      await updateDoc(doc(db, 'invoices', quote.id), {
        status: 'accepted',
        updatedAt: now,
      });

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'billing',
        action: 'create',
        summary: `Converted quotation ${quote.docNumber} to invoice ${docNumber}.`,
        targetId: newId,
      });
      notify(`Converted ${quote.docNumber} to invoice ${docNumber}.`);
      setTab('invoice');
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'invoices/convert');
    }
  };

  // Compute cross-currency payment application & exchange variance
  const calcPaymentPreview = () => {
    if (!payDoc) return { applied: 0, varianceUsd: 0 };
    const amt = Math.max(0, Number(payAmount) || 0);
    const rate = payRate > 0 ? payRate : settings.exchangeRate;
    const issueRate = payDoc.exchangeRateAtIssue > 0 ? payDoc.exchangeRateAtIssue : rate;

    if (payCurrency === payDoc.currency) {
      // Same currency: variance occurs on ZiG invoices when USD value shifted between issue and payment
      const varianceUsd =
        payDoc.currency === 'ZiG' ? round2(amt / rate - amt / issueRate) : 0;
      return { applied: round2(amt), varianceUsd };
    }
    if (payDoc.currency === 'USD' && payCurrency === 'ZiG') {
      const appliedUsd = round2(amt / rate);
      const valueAtIssueRate = amt / issueRate;
      const varianceUsd = round2(appliedUsd - valueAtIssueRate);
      return { applied: appliedUsd, varianceUsd };
    }
    // Invoice in ZiG, paid in USD
    const appliedZig = round2(amt * rate);
    const expectedUsdAtIssue = appliedZig / issueRate;
    const varianceUsd = round2(amt - expectedUsdAtIssue);
    return { applied: appliedZig, varianceUsd };
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payDoc || !profile) return;
    const { applied, varianceUsd } = calcPaymentPreview();
    if (applied <= 0) {
      notify('Enter a valid payment amount.', 'error');
      return;
    }
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const payId = makeId('pay');
      await setDoc(doc(db, 'payments', payId), {
        invoiceId: payDoc.id,
        invoiceNumber: payDoc.docNumber,
        clientName: payDoc.clientName,
        date: payDate,
        paidCurrency: payCurrency,
        paidAmount: round2(Number(payAmount)),
        paymentRate: Number(payRate),
        invoiceCurrency: payDoc.currency,
        appliedInvoiceAmount: applied,
        varianceUsd,
        method: payMethod,
        reference: payRef.trim().slice(0, 100),
        recordedBy: profile.displayName,
        createdAt: now,
      });

      const newPaid = round2(payDoc.paidAmount + applied);
      const newVariance = round2((payDoc.exchangeVarianceUsd || 0) + varianceUsd);
      const newStatus: InvoiceStatus =
        newPaid >= payDoc.total - 0.01 ? 'paid' : 'partial';

      await updateDoc(doc(db, 'invoices', payDoc.id), {
        paidAmount: Math.min(newPaid, round2(payDoc.total * 1.5)),
        exchangeVarianceUsd: newVariance,
        status: newStatus,
        updatedAt: now,
      });

      await logAudit({
        actorName: profile.displayName,
        actorRole: profile.role,
        module: 'billing',
        action: 'create',
        summary: `Recorded payment of ${formatMoney(Number(payAmount), payCurrency)} on ${payDoc.docNumber} (FX variance ${formatUsd(varianceUsd)}).`,
        targetId: payId,
      });
      notify('Payment recorded and exchange variance logged.');
      setPayDoc(null);
      await loadData();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'payments');
    } finally {
      setSaving(false);
    }
  };

  const buildEmailContent = (d: InvoiceDoc) => {
    const label = d.docType === 'quote' ? 'Quotation' : 'Invoice';
    const subject = `${label} ${d.docNumber} — ${settings.companyName}`;
    const balance = round2(d.total - d.paidAmount);
    const body = [
      `Dear ${d.clientName},`,
      '',
      `Please find details for ${label} ${d.docNumber} dated ${formatDateShort(d.issueDate)}.`,
      `Total amount: ${formatMoney(d.total, d.currency)}`,
      d.docType === 'invoice'
        ? `Balance due (${formatDateShort(d.dueDate)}): ${formatMoney(balance, d.currency)}`
        : `Valid until: ${formatDateShort(d.dueDate)}`,
      '',
      'Banking details:',
      `USD: ${settings.bankUsdDetails}`,
      `ZiG: ${settings.bankZigDetails}`,
      '',
      `Please use ${d.docNumber} as your payment reference.`,
      '',
      'Kind regards,',
      settings.companyName,
      settings.phone,
    ].join('\n');
    return { subject, body };
  };

  const visibleDocs = docsList.filter((d) => d.docType === tab);
  const payPreview = calcPaymentPreview();

  if (previewDoc) {
    const { subject, body } = buildEmailContent(previewDoc);
    const mailtoHref = `mailto:${encodeURIComponent(previewDoc.clientEmail || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    const balance = round2(previewDoc.total - previewDoc.paidAmount);

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 print-hidden">
          <button
            type="button"
            onClick={() => setPreviewDoc(null)}
            className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
          >
            Back to Billing
          </button>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(`Subject: ${subject}\n\n${body}`);
                notify('Email text copied to clipboard.');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
            >
              <Copy className="w-4 h-4" />
              Copy email
            </button>
            <a
              href={mailtoHref}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
            >
              <Mail className="w-4 h-4" />
              Open email client
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              Print / Save PDF
            </button>
          </div>
        </div>

        <div className="bg-white border border-slate-300 rounded-lg p-8 lg:p-10 max-w-4xl mx-auto print-reset">
          <div className="flex items-start justify-between gap-6 pb-6 border-b-2 border-navy-900">
            <div className="flex items-start gap-4">
              <BrandLogo size="lg" />
              <div>
                <h1 className="text-xl font-bold text-navy-900">{settings.companyName}</h1>
                <p className="text-xs text-slate-600 mt-0.5">{settings.address}</p>
                <p className="text-xs text-slate-600">
                  {settings.phone} · {settings.email}
                </p>
                <p className="text-xs font-mono text-slate-500 mt-1">
                  TIN: {settings.tinNumber} · VAT: {settings.vatNumber}
                </p>
              </div>
            </div>
            <div className="text-right">
              <p className="text-2xl font-bold text-navy-900 tracking-tight">
                {previewDoc.docType === 'quote' ? 'QUOTATION' : 'TAX INVOICE'}
              </p>
              <p className="text-sm font-mono font-semibold text-slate-800 mt-1">
                {previewDoc.docNumber}
              </p>
              <p className="text-xs text-slate-500 mt-2">
                Issued: <span className="font-mono">{formatDateShort(previewDoc.issueDate)}</span>
              </p>
              <p className="text-xs text-slate-500">
                {previewDoc.docType === 'quote' ? 'Valid until:' : 'Due:'}{' '}
                <span className="font-mono">{formatDateShort(previewDoc.dueDate)}</span>
              </p>
            </div>
          </div>

          <div className="py-6 flex justify-between gap-6 text-sm">
            <div>
              <p className="text-xs font-medium text-slate-500 mb-1">Bill to</p>
              <p className="font-semibold text-slate-900">{previewDoc.clientName}</p>
              {previewDoc.clientAddress && (
                <p className="text-xs text-slate-600 mt-0.5">{previewDoc.clientAddress}</p>
              )}
              {previewDoc.clientEmail && (
                <p className="text-xs text-slate-600">{previewDoc.clientEmail}</p>
              )}
            </div>
            <div className="text-right text-xs text-slate-500">
              <p>Currency: {previewDoc.currency}</p>
              <p className="font-mono">
                Issue rate: 1 USD = {previewDoc.exchangeRateAtIssue.toFixed(2)} ZiG
              </p>
            </div>
          </div>

          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="bg-navy-900 text-white text-xs text-left">
                <th className="px-4 py-2.5 font-medium">Description</th>
                <th className="px-4 py-2.5 font-medium text-right">Qty</th>
                <th className="px-4 py-2.5 font-medium text-right">Unit price</th>
                <th className="px-4 py-2.5 font-medium text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {previewDoc.items.map((it, idx) => (
                <tr key={idx}>
                  <td className="px-4 py-3 text-slate-800">{it.description}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">{it.quantity}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums">
                    {formatMoney(it.unitPrice, previewDoc.currency)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-medium">
                    {formatMoney(it.amount, previewDoc.currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-6 flex justify-end">
            <div className="w-full max-w-xs space-y-2 text-sm font-mono tabular-nums">
              <div className="flex justify-between text-slate-600">
                <span className="font-sans">Subtotal</span>
                <span>{formatMoney(previewDoc.subtotal, previewDoc.currency)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span className="font-sans">VAT ({previewDoc.vatRate}%)</span>
                <span>{formatMoney(previewDoc.vatAmount, previewDoc.currency)}</span>
              </div>
              <div className="flex justify-between font-bold text-navy-900 text-base pt-2 border-t border-slate-300">
                <span className="font-sans">Total</span>
                <span>{formatMoney(previewDoc.total, previewDoc.currency)}</span>
              </div>
              {previewDoc.docType === 'invoice' && (
                <>
                  <div className="flex justify-between text-emerald-700 text-xs">
                    <span className="font-sans">Paid to date</span>
                    <span>{formatMoney(previewDoc.paidAmount, previewDoc.currency)}</span>
                  </div>
                  <div className="flex justify-between font-semibold text-navy-900 pt-1 border-t border-slate-200">
                    <span className="font-sans">Balance due</span>
                    <span>{formatMoney(Math.max(0, balance), previewDoc.currency)}</span>
                  </div>
                </>
              )}
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-slate-200 text-xs text-slate-600 space-y-1.5">
            <p className="font-semibold text-navy-900">Banking details</p>
            <p>{settings.bankUsdDetails}</p>
            <p>{settings.bankZigDetails}</p>
            {previewDoc.notes && <p className="pt-2 text-slate-500">{previewDoc.notes}</p>}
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
            {isQuoteOnlyRole ? 'Quotations & Pricing' : 'Billing & quotes'}
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            {isQuoteOnlyRole
              ? 'Prepare client quotations, upsell extra security services & print PDFs'
              : 'Contract invoices, custom quotations, dual-currency payments & exchange variance'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isQuoteOnlyRole && (
            <>
              <input
                type="month"
                value={genMonth}
                onChange={(e) => setGenMonth(e.target.value)}
                aria-label="Invoice generation month"
                className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-md font-mono"
              />
              <button
                type="button"
                onClick={() => void handleGenerateContractInvoices()}
                disabled={generating}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
              >
                <Zap className="w-4 h-4" />
                {generating ? 'Generating...' : 'Bill contracts'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => openCustomModal('quote')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap cursor-pointer"
          >
            <FilePlus2 className="w-4 h-4" />
            New quote
          </button>
          {!isQuoteOnlyRole && (
            <button
              type="button"
              onClick={() => openCustomModal('invoice')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md whitespace-nowrap cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              New invoice
            </button>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md w-fit">
        {(isQuoteOnlyRole
          ? ([
              ['quote', `Quotations (${docsList.filter((d) => d.docType === 'quote').length})`],
            ] as const)
          : ([
              ['invoice', `Invoices (${docsList.filter((d) => d.docType === 'invoice').length})`],
              ['quote', `Quotations (${docsList.filter((d) => d.docType === 'quote').length})`],
              ['payments', `Payments & FX variance (${payments.length})`],
            ] as const)
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
              tab === k ? 'bg-white text-navy-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab !== 'payments' ? (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Number</th>
                  <th className="px-4 py-3 font-medium">Client</th>
                  <th className="px-4 py-3 font-medium">Issued / Due</th>
                  <th className="px-4 py-3 font-medium text-right">Total</th>
                  {tab === 'invoice' && (
                    <>
                      <th className="px-4 py-3 font-medium text-right">Paid</th>
                      <th className="px-4 py-3 font-medium text-right">FX var. (USD)</th>
                    </>
                  )}
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                      Loading records...
                    </td>
                  </tr>
                ) : visibleDocs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center text-slate-500">
                      No {tab === 'quote' ? 'quotations' : 'invoices'} yet.
                    </td>
                  </tr>
                ) : (
                  visibleDocs.map((d) => {
                    const isOverdue =
                      d.docType === 'invoice' &&
                      d.status !== 'paid' &&
                      d.dueDate < todayIso() &&
                      d.paidAmount < d.total;
                    const displayStatus = isOverdue ? 'overdue' : d.status;
                    return (
                      <tr key={d.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-2.5 font-mono text-xs text-navy-900 font-medium whitespace-nowrap">
                          {d.docNumber}
                        </td>
                        <td className="px-4 py-2.5">
                          <p className="font-medium text-slate-900">{d.clientName}</p>
                          {d.siteName && <p className="text-xs text-slate-500">{d.siteName}</p>}
                        </td>
                        <td className="px-4 py-2.5 text-xs font-mono text-slate-600 whitespace-nowrap">
                          {formatDateShort(d.issueDate)} · {formatDateShort(d.dueDate)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono tabular-nums font-medium whitespace-nowrap">
                          {formatMoney(d.total, d.currency)}
                        </td>
                        {tab === 'invoice' && (
                          <>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {formatMoney(d.paidAmount, d.currency)}
                            </td>
                            <td
                              className={`px-4 py-2.5 text-right font-mono tabular-nums text-xs whitespace-nowrap ${
                                (d.exchangeVarianceUsd || 0) > 0
                                  ? 'text-emerald-700'
                                  : (d.exchangeVarianceUsd || 0) < 0
                                  ? 'text-red-700'
                                  : 'text-slate-400'
                              }`}
                            >
                              {formatUsd(d.exchangeVarianceUsd || 0)}
                            </td>
                          </>
                        )}
                        <td className="px-4 py-2.5 text-xs font-medium capitalize">
                          <span
                            className={
                              displayStatus === 'paid' || displayStatus === 'accepted'
                                ? 'text-emerald-700'
                                : displayStatus === 'overdue' || displayStatus === 'declined'
                                ? 'text-red-700'
                                : displayStatus === 'partial'
                                ? 'text-amber-700'
                                : 'text-slate-600'
                            }
                          >
                            {displayStatus}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right whitespace-nowrap space-x-2">
                          {!isQuoteOnlyRole && d.docType === 'invoice' && d.status !== 'paid' && (
                            <button
                              type="button"
                              onClick={() => {
                                setPayDoc(d);
                                setPayDate(todayIso());
                                setPayCurrency(d.currency);
                                setPayAmount(round2(Math.max(0, d.total - d.paidAmount)));
                                setPayRate(settings.exchangeRate);
                                setPayRef('');
                              }}
                              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 hover:underline cursor-pointer"
                            >
                              <Banknote className="w-3.5 h-3.5" />
                              Pay
                            </button>
                          )}
                          {!isQuoteOnlyRole && d.docType === 'quote' && d.status !== 'accepted' && (
                            <button
                              type="button"
                              onClick={() => void handleConvertQuote(d)}
                              className="inline-flex items-center gap-1 text-xs font-medium text-navy-900 hover:underline cursor-pointer"
                            >
                              <ArrowRightLeft className="w-3.5 h-3.5" />
                              To invoice
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setPreviewDoc(d)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-navy-900 hover:underline cursor-pointer"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            PDF / Email
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 text-left">
                  <th className="px-4 py-3 font-medium">Date</th>
                  <th className="px-4 py-3 font-medium">Invoice</th>
                  <th className="px-4 py-3 font-medium">Client</th>
                  <th className="px-4 py-3 font-medium text-right">Paid amount</th>
                  <th className="px-4 py-3 font-medium text-right">Rate</th>
                  <th className="px-4 py-3 font-medium text-right">Applied</th>
                  <th className="px-4 py-3 font-medium text-right">FX variance (USD)</th>
                  <th className="px-4 py-3 font-medium">Method / Ref</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 font-mono tabular-nums text-xs">
                {payments.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-10 text-center font-sans text-slate-500">
                      No payments recorded yet.
                    </td>
                  </tr>
                ) : (
                  payments.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-2.5 text-slate-600">{formatDateShort(p.date)}</td>
                      <td className="px-4 py-2.5 text-navy-900 font-medium">{p.invoiceNumber}</td>
                      <td className="px-4 py-2.5 font-sans text-slate-800">{p.clientName}</td>
                      <td className="px-4 py-2.5 text-right font-medium">
                        {formatMoney(p.paidAmount, p.paidCurrency)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-500">
                        {p.paymentRate.toFixed(2)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        {formatMoney(p.appliedInvoiceAmount, p.invoiceCurrency)}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-medium ${
                          p.varianceUsd > 0
                            ? 'text-emerald-700'
                            : p.varianceUsd < 0
                            ? 'text-red-700'
                            : 'text-slate-500'
                        }`}
                      >
                        {p.varianceUsd > 0 ? '+' : ''}
                        {formatUsd(p.varianceUsd)}
                      </td>
                      <td className="px-4 py-2.5 font-sans text-slate-600">
                        {p.method} {p.reference ? `· ${p.reference}` : ''}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Custom Invoice / Quote Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={docType === 'quote' ? 'Create custom quotation' : 'Create custom invoice'}
        subtitle="Add custom line items in USD or ZiG. Print as PDF or prepare an email afterwards."
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={(e) => void handleSaveCustom(e)} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Populate from client site (optional)
            </label>
            <select
              value={selectedSiteId}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedSiteId(nextId);
                const site = sites.find((s) => s.id === nextId);
                if (site) {
                  setClientName(site.clientName);
                  setClientEmail(site.clientEmail || '');
                  setClientAddress(site.clientAddress || '');
                  setCurrency(site.billingCurrency);
                }
              }}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
            >
              <option value="">Custom client / New prospect...</option>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.siteCode} · {s.siteName} — {s.clientName} ({s.city})
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client name *</label>
              <input
                type="text"
                required
                maxLength={120}
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Client email</label>
              <input
                type="email"
                maxLength={200}
                value={clientEmail}
                onChange={(e) => setClientEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Client address</label>
            <input
              type="text"
              maxLength={240}
              value={clientAddress}
              onChange={(e) => setClientAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Currency</label>
              <select
                value={currency}
                onChange={(e) => setCurrency(e.target.value as Currency)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
              >
                <option value="USD">USD</option>
                <option value="ZiG">ZiG</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Issue date</label>
              <input
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                {docType === 'quote' ? 'Valid until' : 'Due date'}
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
              />
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Line items</span>
              <button
                type="button"
                onClick={() =>
                  setItems((prev) => [
                    ...prev,
                    { description: '', quantity: 1, unitPrice: 0, amount: 0 },
                  ])
                }
                className="text-xs font-medium text-navy-900 hover:underline cursor-pointer"
              >
                + Add line
              </button>
            </div>
            {items.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  required
                  placeholder="Description"
                  value={it.description}
                  onChange={(e) => updateItem(idx, { description: e.target.value })}
                  className="col-span-6 px-2.5 py-1.5 text-xs border border-slate-300 rounded-md"
                />
                <input
                  type="number"
                  min={0.1}
                  step="any"
                  value={it.quantity}
                  onChange={(e) => updateItem(idx, { quantity: Number(e.target.value) })}
                  className="col-span-2 px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md text-right"
                />
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={it.unitPrice}
                  onChange={(e) => updateItem(idx, { unitPrice: Number(e.target.value) })}
                  className="col-span-3 px-2 py-1.5 text-xs font-mono border border-slate-300 rounded-md text-right"
                />
                <button
                  type="button"
                  disabled={items.length === 1}
                  onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                  className="col-span-1 p-1 text-slate-400 hover:text-red-700 disabled:opacity-30 cursor-pointer"
                  aria-label="Remove line"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-2 border-t border-slate-100">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={applyVat}
                onChange={(e) => setApplyVat(e.target.checked)}
              />
              Add VAT ({settings.vatRate}%)
            </label>
            <div className="text-right font-mono tabular-nums text-xs space-y-1">
              <p className="text-slate-600">Subtotal: {formatMoney(customSubtotal, currency)}</p>
              <p className="text-slate-600">VAT: {formatMoney(customVat, currency)}</p>
              <p className="text-sm font-bold text-navy-900">
                Total: {formatMoney(customTotal, currency)}
              </p>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
            <textarea
              rows={2}
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-md"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
            >
              {saving ? 'Saving...' : `Create ${docType}`}
            </button>
          </div>
        </form>
      </Modal>

      {/* Record Payment Modal (Dual Currency + FX Variance) */}
      <Modal
        open={Boolean(payDoc)}
        onClose={() => setPayDoc(null)}
        title={`Record payment · ${payDoc?.docNumber || ''}`}
        subtitle="Accept payment in USD or ZiG. Exchange variance vs invoice issue rate is recorded automatically."
        maxWidthClass="max-w-lg"
      >
        {payDoc && (
          <form onSubmit={(e) => void handleRecordPayment(e)} className="space-y-4">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs flex justify-between">
              <span>
                Balance due ({payDoc.currency}):{' '}
                <strong className="font-mono">
                  {formatMoney(Math.max(0, round2(payDoc.total - payDoc.paidAmount)), payDoc.currency)}
                </strong>
              </span>
              <span className="font-mono text-slate-500">
                Issue rate: {payDoc.exchangeRateAtIssue.toFixed(2)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment date</label>
                <input
                  type="date"
                  required
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Paid currency</label>
                <select
                  value={payCurrency}
                  onChange={(e) => setPayCurrency(e.target.value as Currency)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option value="USD">USD</option>
                  <option value="ZiG">ZiG</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount received ({payCurrency})
                </label>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="0.01"
                  value={payAmount}
                  onChange={(e) => setPayAmount(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Payment rate (ZiG/USD)
                </label>
                <input
                  type="number"
                  required
                  min={0.01}
                  step="0.01"
                  value={payRate}
                  onChange={(e) => setPayRate(Number(e.target.value))}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <div className="p-3 bg-navy-50 border border-navy-100 rounded-md text-xs space-y-1 font-mono tabular-nums">
              <div className="flex justify-between">
                <span className="font-sans text-slate-600">Applied to invoice:</span>
                <span className="font-semibold text-navy-900">
                  {formatMoney(payPreview.applied, payDoc.currency)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-slate-600">Exchange variance (USD):</span>
                <span
                  className={`font-semibold ${
                    payPreview.varianceUsd > 0
                      ? 'text-emerald-700'
                      : payPreview.varianceUsd < 0
                      ? 'text-red-700'
                      : 'text-slate-600'
                  }`}
                >
                  {payPreview.varianceUsd > 0 ? '+' : ''}
                  {formatUsd(payPreview.varianceUsd)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md bg-white"
                >
                  <option>Bank Transfer</option>
                  <option>Cash</option>
                  <option>EcoCash</option>
                  <option>InnBucks</option>
                  <option>ZIPIT</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reference</label>
                <input
                  type="text"
                  maxLength={100}
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                  placeholder="POP / receipt ref"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setPayDoc(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-md hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-60 rounded-md cursor-pointer"
              >
                {saving ? 'Recording...' : 'Record payment'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
