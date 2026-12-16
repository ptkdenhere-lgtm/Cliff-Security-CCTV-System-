import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Bot,
  Clock,
  Hash,
  MessageSquare,
  RefreshCw,
  Reply,
  Search,
  Send,
  Share2,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { apiFetch } from '../lib/authSession';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import { useToast } from '../components/Toast';
import { Modal } from '../components/Modal';
import type { ChatChannelInfo, ChatColleague, ChatMessage } from '../types';

function makeDmChannelId(uidA: string, uidB: string): string {
  return uidA < uidB ? `dm:${uidA}:${uidB}` : `dm:${uidB}:${uidA}`;
}

function formatMessageTime(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16);
  return d.toLocaleString('en-ZW', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

const ROLE_LABELS: Record<string, string> = {
  admin: 'MD / Admin',
  controller: 'Controller',
  hr: 'HR',
  finance: 'Finance',
  sheq: 'SHEQ & BizDev',
};

export function ChatPage() {
  const { user, profile, effectiveRole } = useAuth();
  const {
    onlineUids,
    wsConnected,
    jumpTarget,
    clearJumpTarget,
    markChannelRead,
    subscribeChatEvents,
  } = useChat();
  const { notify } = useToast();

  const [channels, setChannels] = useState<ChatChannelInfo[]>([]);
  const [colleagues, setColleagues] = useState<ChatColleague[]>([]);
  const [activeChannelId, setActiveChannelId] = useState<string>('operations');
  const [viewMode, setViewMode] = useState<'channel' | 'reserved'>('channel');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [reservedMessages, setReservedMessages] = useState<ChatMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [highlightedId, setHighlightedId] = useState<string | null>(null);

  // Composer state
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  const [sending, setSending] = useState(false);
  const [aiWorking, setAiWorking] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Reserve / Schedule options
  const [reserveOptionsOpen, setReserveOptionsOpen] = useState(false);
  const [reservePinOnSend, setReservePinOnSend] = useState(false);
  const [holdAsDraft, setHoldAsDraft] = useState(false);
  const [scheduledLocal, setScheduledLocal] = useState('');
  const [reservedNote, setReservedNote] = useState('');

  // Thread AI Summary
  const [threadSummary, setThreadSummary] = useState<string | null>(null);

  // Forward AI message modal
  const [forwardSource, setForwardSource] = useState<ChatMessage | null>(null);
  const [forwardTargetChannel, setForwardTargetChannel] = useState<string>('operations');
  const [forwardAsReserved, setForwardAsReserved] = useState(false);

  const messageEndRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const loadDirectory = useCallback(async () => {
    try {
      const [chRes, colRes] = await Promise.all([
        apiFetch<{ channels: ChatChannelInfo[] }>('/api/chat/channels'),
        apiFetch<{ colleagues: ChatColleague[] }>('/api/chat/colleagues'),
      ]);
      setChannels(chRes.channels || []);
      setColleagues(colRes.colleagues || []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load chat directory.', 'error');
    }
  }, [notify]);

  const loadReserved = useCallback(async () => {
    try {
      const res = await apiFetch<{ messages: ChatMessage[] }>('/api/chat/messages?reservedOnly=1');
      setReservedMessages(res.messages || []);
    } catch {
      // ignore
    }
  }, []);

  const loadMessages = useCallback(
    async (channelId: string) => {
      setLoading(true);
      try {
        const res = await apiFetch<{ messages: ChatMessage[] }>(
          `/api/chat/messages?channelId=${encodeURIComponent(channelId)}`
        );
        setMessages(res.messages || []);
        void markChannelRead(channelId);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to load messages.', 'error');
      } finally {
        setLoading(false);
      }
    },
    [markChannelRead, notify]
  );

  useEffect(() => {
    void loadDirectory();
    void loadReserved();
  }, [loadDirectory, loadReserved]);

  useEffect(() => {
    if (viewMode === 'reserved') {
      void loadReserved();
      setLoading(false);
    } else {
      setThreadSummary(null);
      setAiError(null);
      void loadMessages(activeChannelId);
    }
  }, [activeChannelId, viewMode, loadMessages, loadReserved]);

  // Handle jumps from notification bell
  useEffect(() => {
    if (!jumpTarget) return;
    setViewMode('channel');
    setActiveChannelId(jumpTarget.channelId);
    if (jumpTarget.messageId) {
      setHighlightedId(jumpTarget.messageId);
      window.setTimeout(() => {
        const el = document.getElementById(`chat-msg-${jumpTarget.messageId}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 300);
    }
    clearJumpTarget();
  }, [jumpTarget, clearJumpTarget]);

  // Live WebSocket updates
  useEffect(() => {
    return subscribeChatEvents((ev) => {
      if (ev.type === 'chat:message') {
        const msg = ev.message;
        if (viewMode === 'channel' && msg.channelId === activeChannelId) {
          setMessages((prev) =>
            prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
          );
          if (msg.senderUid !== user?.uid) {
            void markChannelRead(activeChannelId);
          }
        }
        if (
          msg.deliveryStatus === 'reserved_draft' ||
          msg.isTeamReserved ||
          (user && msg.reservedByUids.includes(user.uid))
        ) {
          void loadReserved();
        }
      } else if (ev.type === 'chat:updated') {
        const msg = ev.message;
        setMessages((prev) => prev.map((m) => (m.id === msg.id ? msg : m)));
        void loadReserved();
      } else if (ev.type === 'chat:deleted') {
        setMessages((prev) => prev.filter((m) => m.id !== ev.id));
        setReservedMessages((prev) => prev.filter((m) => m.id !== ev.id));
      }
    });
  }, [subscribeChatEvents, activeChannelId, viewMode, user, markChannelRead, loadReserved]);

  useEffect(() => {
    if (viewMode === 'channel' && !highlightedId) {
      messageEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, viewMode, highlightedId]);

  const otherColleagues = useMemo(() => {
    const onlineSet = new Set(onlineUids);
    return colleagues
      .filter((c) => c.uid !== user?.uid)
      .map((c) => ({ ...c, online: onlineSet.has(c.uid) }));
  }, [colleagues, onlineUids, user?.uid]);

  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeChannelId),
    [channels, activeChannelId]
  );

  const activeDmColleague = useMemo(() => {
    if (!activeChannelId.startsWith('dm:') || !user) return null;
    const parts = activeChannelId.split(':');
    const targetUid = parts[1] === user.uid ? parts[2] : parts[1];
    return otherColleagues.find((c) => c.uid === targetUid) || null;
  }, [activeChannelId, user, otherColleagues]);

  const isAiChannel = activeChannelId === 'ai_copilot' && viewMode === 'channel';

  const displayedMessages = useMemo(() => {
    const list = viewMode === 'reserved' ? reservedMessages : messages;
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (m) =>
        m.body.toLowerCase().includes(q) ||
        m.senderName.toLowerCase().includes(q) ||
        (m.reservedNote || '').toLowerCase().includes(q)
    );
  }, [viewMode, reservedMessages, messages, search]);

  const handleSelectChannel = (channelId: string) => {
    setViewMode('channel');
    setActiveChannelId(channelId);
    setReplyTo(null);
    setHighlightedId(null);
  };

  const handleOpenDm = (colleague: ChatColleague) => {
    if (!user) return;
    setViewMode('channel');
    setActiveChannelId(makeDmChannelId(user.uid, colleague.uid));
    setReplyTo(null);
    setHighlightedId(null);
  };

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const text = draft.trim();
    if (!text || sending || aiWorking) return;
    setAiError(null);

    if (isAiChannel) {
      setAiWorking(true);
      try {
        const res = await apiFetch<{
          reply: string;
          userMessage?: ChatMessage;
          aiMessage?: ChatMessage;
        }>('/api/ai/chat', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'assist',
            channelId: 'ai_copilot',
            prompt: text,
            saveToAiChannel: true,
          }),
        });
        setDraft('');
        if (res.userMessage || res.aiMessage) {
          setMessages((prev) => {
            const next = [...prev];
            if (res.userMessage && !next.some((m) => m.id === res.userMessage!.id)) {
              next.push(res.userMessage);
            }
            if (res.aiMessage && !next.some((m) => m.id === res.aiMessage!.id)) {
              next.push(res.aiMessage);
            }
            return next;
          });
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI request failed.';
        setAiError(msg);
        notify(msg, 'error');
      } finally {
        setAiWorking(false);
      }
      return;
    }

    setSending(true);
    try {
      let scheduledIso = '';
      if (holdAsDraft && scheduledLocal) {
        const dt = new Date(scheduledLocal);
        if (!Number.isNaN(dt.getTime())) {
          scheduledIso = dt.toISOString();
        }
      }
      const res = await apiFetch<{ message: ChatMessage }>('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          channelId: activeChannelId,
          body: text,
          replyToId: replyTo?.id || '',
          reservePin: reservePinOnSend,
          reservedNote: reservedNote.trim(),
          holdAsDraft,
          scheduledFor: scheduledIso,
        }),
      });
      setMessages((prev) =>
        prev.some((m) => m.id === res.message.id) ? prev : [...prev, res.message]
      );
      setDraft('');
      setReplyTo(null);
      setReservePinOnSend(false);
      setHoldAsDraft(false);
      setScheduledLocal('');
      setReservedNote('');
      setReserveOptionsOpen(false);
      setHighlightedId(null);

      if (res.message.deliveryStatus === 'reserved_draft') {
        notify(
          scheduledIso
            ? `Message scheduled & held in Reserved Messages for ${formatMessageTime(scheduledIso)}.`
            : 'Message held in Reserved Messages until you release it.'
        );
        void loadReserved();
      } else if (reservePinOnSend) {
        notify('Message sent and pinned to Reserved Messages.');
        void loadReserved();
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to send message.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleToggleReserve = async (msg: ChatMessage, scope: 'personal' | 'team' = 'personal') => {
    try {
      const notePrompt =
        scope === 'team' && !msg.isTeamReserved
          ? 'Pinned for team reference'
          : msg.reservedNote || '';
      const res = await apiFetch<{ message: ChatMessage }>(
        `/api/chat/messages/${encodeURIComponent(msg.id)}/reserve`,
        {
          method: 'POST',
          body: JSON.stringify({ scope, reservedNote: notePrompt }),
        }
      );
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
      void loadReserved();
      const isNow =
        scope === 'team'
          ? res.message.isTeamReserved
          : user && res.message.reservedByUids.includes(user.uid);
      notify(isNow ? 'Message saved to Reserved Messages.' : 'Removed from Reserved Messages.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update reserve status.', 'error');
    }
  };

  const handleReleaseDraft = async (msg: ChatMessage) => {
    try {
      const res = await apiFetch<{ message: ChatMessage }>(
        `/api/chat/messages/${encodeURIComponent(msg.id)}/release`,
        { method: 'POST' }
      );
      setMessages((prev) => prev.map((m) => (m.id === msg.id ? res.message : m)));
      void loadReserved();
      notify('Reserved message released and sent with live notifications.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not release message.', 'error');
    }
  };

  const handleDeleteMessage = async (msg: ChatMessage) => {
    try {
      await apiFetch(`/api/chat/messages/${encodeURIComponent(msg.id)}`, { method: 'DELETE' });
      setMessages((prev) => prev.filter((m) => m.id !== msg.id));
      setReservedMessages((prev) => prev.filter((m) => m.id !== msg.id));
      notify('Message deleted.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete message.', 'error');
    }
  };

  const handleAiDraftReply = async (msg: ChatMessage) => {
    setAiError(null);
    setAiWorking(true);
    if (viewMode === 'reserved') {
      setViewMode('channel');
      setActiveChannelId(msg.channelId);
    }
    setReplyTo(msg);
    try {
      const res = await apiFetch<{ reply: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'draft_reply',
          channelId: msg.channelId,
          targetMessage: msg.body,
          targetSender: msg.senderName,
          prompt: draft.trim(),
        }),
      });
      setDraft(res.reply);
      composerRef.current?.focus();
    } catch (err) {
      const m = err instanceof Error ? err.message : 'AI draft failed.';
      setAiError(m);
      notify(m, 'error');
    } finally {
      setAiWorking(false);
    }
  };

  const handleAiPolishDraft = async () => {
    const text = draft.trim();
    if (!text) {
      notify('Type a short note or instruction first, then click AI Polish.', 'error');
      return;
    }
    setAiError(null);
    setAiWorking(true);
    try {
      const res = await apiFetch<{ reply: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          mode: replyTo ? 'draft_reply' : 'assist',
          channelId: activeChannelId,
          targetMessage: replyTo?.body || '',
          targetSender: replyTo?.senderName || '',
          prompt: replyTo
            ? text
            : `Rewrite and polish this internal Cliff Security team message clearly and professionally, keeping it concise:\n"${text}"`,
        }),
      });
      setDraft(res.reply);
      composerRef.current?.focus();
    } catch (err) {
      const m = err instanceof Error ? err.message : 'AI assist failed.';
      setAiError(m);
      notify(m, 'error');
    } finally {
      setAiWorking(false);
    }
  };

  const handleSummarizeThread = async () => {
    setAiError(null);
    setAiWorking(true);
    try {
      const res = await apiFetch<{ reply: string }>('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          mode: 'summarize',
          channelId: activeChannelId,
        }),
      });
      setThreadSummary(res.reply);
    } catch (err) {
      const m = err instanceof Error ? err.message : 'AI summary failed.';
      setAiError(m);
      notify(m, 'error');
    } finally {
      setAiWorking(false);
    }
  };

  const handleForwardMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!forwardSource || !forwardTargetChannel) return;
    setSending(true);
    try {
      await apiFetch('/api/chat/messages', {
        method: 'POST',
        body: JSON.stringify({
          channelId: forwardTargetChannel,
          body: forwardSource.body,
          reservePin: forwardAsReserved,
          reservedNote: forwardAsReserved ? 'Forwarded from Cliff AI Assistant' : '',
        }),
      });
      notify('Message shared to selected conversation.');
      setForwardSource(null);
      setForwardAsReserved(false);
      if (forwardAsReserved) void loadReserved();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not forward message.', 'error');
    } finally {
      setSending(false);
    }
  };

  const startReplyFromMessage = (msg: ChatMessage) => {
    if (viewMode === 'reserved') {
      setViewMode('channel');
      setActiveChannelId(msg.channelId);
    }
    setReplyTo(msg);
    setHighlightedId(msg.id);
    window.setTimeout(() => composerRef.current?.focus(), 60);
  };

  const canTeamPin =
    effectiveRole !== 'pending' &&
    !activeChannelId.startsWith('dm:') &&
    !isAiChannel;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-navy-900 tracking-tight">
            Team &amp; AI Communications
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Real-time channels, direct messages, reserved instructions, live notifications &amp; Gemini AI reply assistant
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
          <span className="font-mono tabular-nums">
            {wsConnected ? 'Live sync active' : 'Reconnecting...'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{onlineUids.length} online</span>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Navigation Rail */}
        <aside className="lg:col-span-4 xl:col-span-3 bg-white border border-slate-200 rounded-lg p-3 space-y-4">
          <div>
            <p className="px-2 pb-1.5 text-xs font-semibold text-slate-500">Channels &amp; AI</p>
            <div className="space-y-0.5">
              {channels.map((ch) => {
                const selected = viewMode === 'channel' && activeChannelId === ch.id;
                const Icon = ch.isAi ? Bot : Hash;
                return (
                  <button
                    key={ch.id}
                    type="button"
                    onClick={() => handleSelectChannel(ch.id)}
                    className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs font-medium text-left cursor-pointer transition-colors ${
                      selected
                        ? 'bg-navy-900 text-white'
                        : 'text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${selected ? 'text-white' : 'text-slate-400'}`} />
                      <span className="truncate">{ch.name}</span>
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setViewMode('reserved')}
                className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs font-medium text-left cursor-pointer transition-colors ${
                  viewMode === 'reserved'
                    ? 'bg-navy-900 text-white'
                    : 'text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Bookmark
                    className={`w-3.5 h-3.5 shrink-0 ${
                      viewMode === 'reserved' ? 'text-white' : 'text-amber-600'
                    }`}
                  />
                  <span className="truncate">Reserved Messages</span>
                </span>
                <span
                  className={`font-mono tabular-nums text-[11px] ${
                    viewMode === 'reserved' ? 'text-slate-200' : 'text-slate-500'
                  }`}
                >
                  {reservedMessages.length}
                </span>
              </button>
            </div>
          </div>

          <div className="border-t border-slate-200 pt-3">
            <p className="px-2 pb-1.5 text-xs font-semibold text-slate-500">
              Direct Messages ({otherColleagues.length})
            </p>
            <div className="space-y-0.5 max-h-72 overflow-y-auto">
              {otherColleagues.length === 0 ? (
                <p className="px-2 py-2 text-xs text-slate-400">No active colleagues found.</p>
              ) : (
                otherColleagues.map((col) => {
                  const dmId = user ? makeDmChannelId(user.uid, col.uid) : '';
                  const selected = viewMode === 'channel' && activeChannelId === dmId;
                  return (
                    <button
                      key={col.uid}
                      type="button"
                      onClick={() => handleOpenDm(col)}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-xs text-left cursor-pointer transition-colors ${
                        selected ? 'bg-navy-900 text-white' : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <User
                          className={`w-3.5 h-3.5 shrink-0 ${
                            selected ? 'text-white' : 'text-slate-400'
                          }`}
                        />
                        <span className="min-w-0">
                          <span className="block font-medium truncate">{col.displayName}</span>
                          <span
                            className={`block text-[11px] truncate ${
                              selected ? 'text-slate-300' : 'text-slate-400'
                            }`}
                          >
                            {ROLE_LABELS[col.role] || col.role}
                          </span>
                        </span>
                      </span>
                      {col.online && (
                        <span
                          className={`text-[11px] font-medium shrink-0 ${
                            selected ? 'text-emerald-300' : 'text-emerald-700'
                          }`}
                        >
                          Online
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </aside>

        {/* Main Conversation Panel */}
        <section className="lg:col-span-8 xl:col-span-9 bg-white border border-slate-200 rounded-lg flex flex-col min-h-[600px] max-h-[calc(100vh-190px)]">
          {/* Header */}
          <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-navy-900 truncate">
                {viewMode === 'reserved'
                  ? 'Reserved & Scheduled Messages'
                  : activeDmColleague
                  ? `${activeDmColleague.displayName} (${ROLE_LABELS[activeDmColleague.role] || activeDmColleague.role})`
                  : activeChannel?.name || 'All Operations'}
              </h2>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                {viewMode === 'reserved'
                  ? 'Pinned team orders, personal saved messages, and scheduled drafts awaiting release'
                  : activeDmColleague
                  ? activeDmColleague.online
                    ? `Private direct message (not visible to Admins) · ${activeDmColleague.email} · Online`
                    : `Private direct message (not visible to Admins) · ${activeDmColleague.email}`
                  : activeChannel?.description || ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search messages..."
                  className="pl-8 pr-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md w-40 sm:w-48"
                />
              </div>
              {viewMode === 'channel' && !isAiChannel && (
                <button
                  type="button"
                  disabled={aiWorking || messages.length === 0}
                  onClick={() => void handleSummarizeThread()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {aiWorking ? 'Summarizing...' : 'AI Summarize'}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  viewMode === 'reserved'
                    ? void loadReserved()
                    : void loadMessages(activeChannelId)
                }
                className="p-1.5 text-slate-600 hover:text-navy-900 border border-slate-300 rounded-md cursor-pointer"
                title="Refresh messages"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>

          {aiError && (
            <div className="px-5 py-2.5 bg-red-50 border-b border-red-200 text-xs text-red-700 flex items-center justify-between gap-2">
              <span>{aiError}</span>
              <button
                type="button"
                onClick={() => setAiError(null)}
                className="text-red-700 hover:underline cursor-pointer shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}

          {threadSummary && (
            <div className="px-5 py-3 bg-slate-50 border-b border-slate-200 text-xs text-slate-800 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-navy-900 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" />
                  AI Thread Summary
                </span>
                <button
                  type="button"
                  onClick={() => setThreadSummary(null)}
                  className="text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  Close
                </button>
              </div>
              <p className="whitespace-pre-wrap leading-relaxed text-slate-700">{threadSummary}</p>
            </div>
          )}

          {/* Message Feed */}
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
            {loading ? (
              <p className="text-sm text-slate-400 py-8 text-center">Loading messages...</p>
            ) : displayedMessages.length === 0 ? (
              <div className="py-12 text-center space-y-2">
                <MessageSquare className="w-8 h-8 text-slate-300 mx-auto" />
                <p className="text-sm font-medium text-slate-700">
                  {viewMode === 'reserved'
                    ? 'No reserved or scheduled messages yet'
                    : isAiChannel
                    ? 'Ask Cliff AI Assistant anything'
                    : 'No messages in this conversation yet'}
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  {viewMode === 'reserved'
                    ? 'Click "Reserve" on any important chat message to keep it here, or hold/schedule a draft from the composer.'
                    : isAiChannel
                    ? 'Ask about Zimbabwe payroll (NSSA, PAYE, 3% AIDS levy), SHEQ safety briefings, PRAZ tenders, or draft formal notices.'
                    : 'Send a message below — colleagues will receive an instant notification and can reply back.'}
                </p>
              </div>
            ) : (
              displayedMessages.map((msg) => {
                const isMine = msg.senderUid === user?.uid;
                const isPersonalReserved = Boolean(user && msg.reservedByUids.includes(user.uid));
                const isReserved =
                  msg.deliveryStatus === 'reserved_draft' || msg.isTeamReserved || isPersonalReserved;
                const isHighlighted = highlightedId === msg.id;

                return (
                  <article
                    key={msg.id}
                    id={`chat-msg-${msg.id}`}
                    className={`border rounded-lg p-3.5 transition-colors ${
                      isHighlighted
                        ? 'border-navy-900 bg-slate-50'
                        : msg.deliveryStatus === 'reserved_draft'
                        ? 'border-amber-300 bg-amber-50/40'
                        : msg.kind === 'ai_reply'
                        ? 'border-slate-200 bg-slate-50/70'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="font-semibold text-navy-900">{msg.senderName}</span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-slate-500">
                          {msg.kind === 'ai_reply'
                            ? 'Gemini AI'
                            : ROLE_LABELS[msg.senderRole] || msg.senderRole}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-slate-400">
                          {formatMessageTime(msg.createdAt)}
                        </span>
                        {viewMode === 'reserved' && (
                          <>
                            <span className="text-slate-300" aria-hidden="true">
                              ·
                            </span>
                            <span className="font-medium text-navy-900">{msg.channelId}</span>
                          </>
                        )}
                      </div>

                      {isReserved && (
                        <span className="text-[11px] font-medium text-amber-700 inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {msg.deliveryStatus === 'reserved_draft'
                            ? msg.scheduledFor
                              ? `Scheduled ${formatMessageTime(msg.scheduledFor)}`
                              : 'Held Reserved Draft'
                            : msg.isTeamReserved
                            ? 'Team Reserved'
                            : 'Reserved'}
                        </span>
                      )}
                    </div>

                    {msg.replyToId && msg.replyToSenderName && (
                      <div className="mt-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded text-[11px] text-slate-600">
                        <span className="font-medium text-slate-800">
                          Replying to {msg.replyToSenderName}:
                        </span>{' '}
                        {msg.replyToExcerpt}
                      </div>
                    )}

                    <p className="mt-2 text-sm text-slate-800 whitespace-pre-wrap leading-relaxed break-words">
                      {msg.body}
                    </p>

                    {msg.reservedNote && (
                      <p className="mt-1.5 text-[11px] text-amber-800">
                        Reserve note: {msg.reservedNote}
                      </p>
                    )}

                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-3 text-xs">
                      {msg.deliveryStatus === 'reserved_draft' ? (
                        <button
                          type="button"
                          onClick={() => void handleReleaseDraft(msg)}
                          className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline cursor-pointer"
                        >
                          <Send className="w-3 h-3" />
                          Release &amp; Send Now
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => startReplyFromMessage(msg)}
                            className="inline-flex items-center gap-1 font-medium text-navy-900 hover:underline cursor-pointer"
                          >
                            <Reply className="w-3 h-3" />
                            Reply
                          </button>

                          {msg.kind !== 'ai_reply' && (
                            <button
                              type="button"
                              disabled={aiWorking}
                              onClick={() => void handleAiDraftReply(msg)}
                              className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-navy-900 disabled:opacity-50 cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" />
                              AI Draft Reply
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              void handleToggleReserve(
                                msg,
                                canTeamPin ? 'team' : 'personal'
                              )
                            }
                            className={`inline-flex items-center gap-1 font-medium cursor-pointer ${
                              isPersonalReserved || msg.isTeamReserved
                                ? 'text-amber-700 hover:underline'
                                : 'text-slate-600 hover:text-navy-900'
                            }`}
                          >
                            <Bookmark className="w-3 h-3" />
                            {isPersonalReserved || msg.isTeamReserved
                              ? 'Unreserve'
                              : canTeamPin
                              ? 'Reserve / Pin'
                              : 'Reserve'}
                          </button>

                          {msg.kind === 'ai_reply' && (
                            <button
                              type="button"
                              onClick={() => {
                                setForwardSource(msg);
                                setForwardTargetChannel(channels[0]?.id || 'operations');
                              }}
                              className="inline-flex items-center gap-1 font-medium text-navy-900 hover:underline cursor-pointer"
                            >
                              <Share2 className="w-3 h-3" />
                              Send to Team
                            </button>
                          )}
                        </>
                      )}

                      {(isMine ||
                        (effectiveRole === 'admin' &&
                          !msg.channelId.startsWith('dm:') &&
                          msg.channelId !== 'ai_copilot' &&
                          msg.deliveryStatus !== 'reserved_draft')) && (
                        <button
                          type="button"
                          onClick={() => void handleDeleteMessage(msg)}
                          className="inline-flex items-center gap-1 text-slate-400 hover:text-red-700 ml-auto cursor-pointer"
                          title="Delete message"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      )}
                    </div>
                  </article>
                );
              })
            )}
            <div ref={messageEndRef} />
          </div>

          {/* Composer */}
          {viewMode === 'channel' && (
            <form
              onSubmit={(e) => void handleSend(e)}
              className="border-t border-slate-200 p-4 space-y-2.5 bg-slate-50/50 shrink-0"
            >
              {replyTo && (
                <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-white border border-slate-200 rounded text-xs text-slate-600">
                  <span className="truncate">
                    <strong className="text-navy-900">Replying to {replyTo.senderName}:</strong>{' '}
                    {replyTo.body.slice(0, 100)}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyTo(null)}
                    className="text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
                    aria-label="Cancel reply"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {reserveOptionsOpen && !isAiChannel && (
                <div className="bg-white border border-slate-200 rounded-md p-3 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={reservePinOnSend}
                        onChange={(e) => setReservePinOnSend(e.target.checked)}
                      />
                      <span className="font-medium text-slate-800">
                        Pin to Reserved Messages on send
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={holdAsDraft}
                        onChange={(e) => setHoldAsDraft(e.target.checked)}
                      />
                      <span className="font-medium text-slate-800">
                        Hold in Reserve (send later / schedule)
                      </span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">
                        Reserve note (optional)
                      </label>
                      <input
                        type="text"
                        value={reservedNote}
                        onChange={(e) => setReservedNote(e.target.value)}
                        placeholder="e.g. Night shift handover instruction"
                        className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs"
                      />
                    </div>
                    {holdAsDraft && (
                      <div>
                        <label className="block text-[11px] text-slate-500 mb-1">
                          Auto-send time (optional — leave blank for manual release)
                        </label>
                        <input
                          type="datetime-local"
                          value={scheduledLocal}
                          onChange={(e) => setScheduledLocal(e.target.value)}
                          className="w-full px-2.5 py-1.5 border border-slate-300 rounded text-xs font-mono"
                        />
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2">
                <textarea
                  ref={composerRef}
                  rows={2}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder={
                    isAiChannel
                      ? 'Ask Cliff AI Assistant about payroll, SHEQ, tenders, or drafting a notice...'
                      : `Message ${activeDmColleague ? activeDmColleague.displayName : activeChannel?.name || 'team'}... (use @username to mention, Enter to send)`
                  }
                  className="flex-1 px-3 py-2 text-sm bg-white border border-slate-300 rounded-md resize-none focus:outline-none focus:ring-2 focus:ring-navy-900/20"
                />

                <div className="flex sm:flex-col items-center justify-end gap-2 shrink-0">
                  <button
                    type="submit"
                    disabled={!draft.trim() || sending || aiWorking}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    {isAiChannel
                      ? aiWorking
                        ? 'Thinking...'
                        : 'Ask AI'
                      : holdAsDraft
                      ? 'Hold in Reserve'
                      : sending
                      ? 'Sending...'
                      : 'Send'}
                  </button>

                  {!isAiChannel && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={aiWorking}
                        onClick={() => void handleAiPolishDraft()}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-navy-900 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-50 rounded-md whitespace-nowrap cursor-pointer"
                        title="Use Gemini AI to draft or polish your message"
                      >
                        <Sparkles className="w-3 h-3" />
                        AI Polish
                      </button>
                      <button
                        type="button"
                        onClick={() => setReserveOptionsOpen((o) => !o)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium border rounded-md whitespace-nowrap cursor-pointer ${
                          reserveOptionsOpen || reservePinOnSend || holdAsDraft
                            ? 'bg-amber-50 border-amber-300 text-amber-800'
                            : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                        }`}
                        title="Pin to Reserved Messages or schedule for later"
                      >
                        <Bookmark className="w-3 h-3" />
                        Reserve
                      </button>
                    </div>
                  )}
                </div>
              </div>
              {profile && (
                <p className="text-[11px] text-slate-400">
                  Signed in as {profile.displayName} ({ROLE_LABELS[effectiveRole] || effectiveRole})
                </p>
              )}
            </form>
          )}
        </section>
      </div>

      {/* Forward AI Reply to Team Modal */}
      <Modal
        open={Boolean(forwardSource)}
        onClose={() => setForwardSource(null)}
        title="Send AI Draft to Team Channel or Colleague"
        maxWidthClass="max-w-md"
      >
        {forwardSource && (
          <form onSubmit={(e) => void handleForwardMessage(e)} className="space-y-4">
            <div className="p-3 bg-slate-50 border border-slate-200 rounded text-xs text-slate-700 max-h-40 overflow-y-auto whitespace-pre-wrap">
              {forwardSource.body}
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Destination channel or colleague
              </label>
              <select
                value={forwardTargetChannel}
                onChange={(e) => setForwardTargetChannel(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md"
              >
                {channels
                  .filter((c) => !c.isAi)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      # {c.name}
                    </option>
                  ))}
                {otherColleagues.map((c) => (
                  <option
                    key={c.uid}
                    value={user ? makeDmChannelId(user.uid, c.uid) : c.uid}
                  >
                    DM: {c.displayName} ({ROLE_LABELS[c.role] || c.role})
                  </option>
                ))}
              </select>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={forwardAsReserved}
                onChange={(e) => setForwardAsReserved(e.target.checked)}
              />
              <span>Pin in Reserved Messages</span>
            </label>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setForwardSource(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-md cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending}
                className="px-4 py-2 text-xs font-medium text-white bg-navy-900 hover:bg-navy-800 rounded-md cursor-pointer"
              >
                {sending ? 'Sending...' : 'Send Message'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
