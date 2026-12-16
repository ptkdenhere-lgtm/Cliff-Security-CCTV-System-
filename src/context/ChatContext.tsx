import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, getSessionToken } from '../lib/authSession';
import { useAuth } from './AuthContext';
import { useToast } from '../components/Toast';
import type { ChatMessage, ChatNotification } from '../types';

export type LiveChatEvent =
  | { type: 'chat:message'; message: ChatMessage }
  | { type: 'chat:updated'; message: ChatMessage }
  | { type: 'chat:deleted'; id: string; channelId: string };

export interface ChatJumpTarget {
  channelId: string;
  messageId?: string;
  replyNow?: boolean;
  nonce: number;
}

interface ChatContextValue {
  notifications: ChatNotification[];
  unreadCount: number;
  onlineUids: string[];
  wsConnected: boolean;
  jumpTarget: ChatJumpTarget | null;
  jumpToChat: (channelId: string, messageId?: string, replyNow?: boolean) => void;
  clearJumpTarget: () => void;
  refreshNotifications: () => Promise<void>;
  markNotificationRead: (notificationId: string) => Promise<void>;
  markChannelRead: (channelId: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  subscribeChatEvents: (listener: (ev: LiveChatEvent) => void) => () => void;
}

const ChatContext = createContext<ChatContextValue | null>(null);

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { user, effectiveRole } = useAuth();
  const { notify } = useToast();

  const [notifications, setNotifications] = useState<ChatNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [onlineUids, setOnlineUids] = useState<string[]>([]);
  const [wsConnected, setWsConnected] = useState(false);
  const [jumpTarget, setJumpTarget] = useState<ChatJumpTarget | null>(null);

  const listenersRef = useRef(new Set<(ev: LiveChatEvent) => void>());

  const refreshNotifications = useCallback(async () => {
    if (!user || effectiveRole === 'pending') return;
    try {
      const res = await apiFetch<{ notifications: ChatNotification[]; unreadCount: number }>(
        '/api/chat/notifications'
      );
      setNotifications(res.notifications || []);
      setUnreadCount(res.unreadCount || 0);
    } catch {
      // ignore transient error
    }
  }, [user, effectiveRole]);

  useEffect(() => {
    if (!user || effectiveRole === 'pending') {
      setNotifications([]);
      setUnreadCount(0);
      setOnlineUids([]);
      setWsConnected(false);
      return;
    }

    void refreshNotifications();

    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let pingTimer: number | null = null;
    let retryDelay = 1500;

    const connect = () => {
      if (closed) return;
      const token = getSessionToken();
      if (!token) return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${proto}//${window.location.host}/ws/chat`;
      ws = new WebSocket(url);

      ws.onopen = () => {
        if (!ws || closed) return;
        ws.send(JSON.stringify({ type: 'auth', token }));
        retryDelay = 1500;
        pingTimer = window.setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        let payload: Record<string, unknown> = {};
        try {
          payload = JSON.parse(String(event.data)) as Record<string, unknown>;
        } catch {
          return;
        }

        if (payload.type === 'auth:ok') {
          setWsConnected(true);
          if (Array.isArray(payload.onlineUids)) {
            setOnlineUids(payload.onlineUids.map(String));
          }
        } else if (payload.type === 'presence:update') {
          if (Array.isArray(payload.onlineUids)) {
            setOnlineUids(payload.onlineUids.map(String));
          }
        } else if (
          (payload.type === 'chat:message' || payload.type === 'chat:updated') &&
          payload.message
        ) {
          const ev: LiveChatEvent = {
            type: payload.type,
            message: payload.message as ChatMessage,
          };
          for (const fn of listenersRef.current) {
            fn(ev);
          }
        } else if (payload.type === 'chat:deleted' && typeof payload.id === 'string') {
          const ev: LiveChatEvent = {
            type: 'chat:deleted',
            id: payload.id,
            channelId: String(payload.channelId || ''),
          };
          for (const fn of listenersRef.current) {
            fn(ev);
          }
        } else if (payload.type === 'notification:new' && payload.notification) {
          const notif = payload.notification as ChatNotification;
          setNotifications((prev) => [notif, ...prev.filter((n) => n.id !== notif.id)].slice(0, 50));
          setUnreadCount((c) => c + 1);
          const prefix =
            notif.kind === 'request'
              ? 'New request from'
              : notif.kind === 'approval'
              ? 'Approval update from'
              : notif.kind === 'reply'
              ? 'Reply from'
              : notif.kind === 'direct'
              ? 'Direct message from'
              : notif.kind === 'mention'
              ? 'Mention from'
              : 'Message from';
          notify(`${prefix} ${notif.senderName}: ${notif.excerpt}`);
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (pingTimer !== null) {
          window.clearInterval(pingTimer);
          pingTimer = null;
        }
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, retryDelay);
          retryDelay = Math.min(15000, Math.round(retryDelay * 1.6));
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closed = true;
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [user, effectiveRole, refreshNotifications, notify]);

  const jumpToChat = useCallback((channelId: string, messageId?: string, replyNow = false) => {
    setJumpTarget({ channelId, messageId, replyNow, nonce: Date.now() });
  }, []);

  const clearJumpTarget = useCallback(() => {
    setJumpTarget(null);
  }, []);

  const markNotificationRead = useCallback(async (notificationId: string) => {
    try {
      const res = await apiFetch<{ unreadCount: number }>('/api/chat/notifications/read', {
        method: 'POST',
        body: JSON.stringify({ notificationId }),
      });
      setNotifications((prev) =>
        prev.map((n) => (n.id === notificationId ? { ...n, read: true } : n))
      );
      setUnreadCount(res.unreadCount);
    } catch {
      // ignore
    }
  }, []);

  const markChannelRead = useCallback(async (channelId: string) => {
    try {
      const res = await apiFetch<{ unreadCount: number }>('/api/chat/notifications/read', {
        method: 'POST',
        body: JSON.stringify({ channelId }),
      });
      setNotifications((prev) =>
        prev.map((n) => (n.channelId === channelId ? { ...n, read: true } : n))
      );
      setUnreadCount(res.unreadCount);
    } catch {
      // ignore
    }
  }, []);

  const markAllNotificationsRead = useCallback(async () => {
    try {
      const res = await apiFetch<{ unreadCount: number }>('/api/chat/notifications/read', {
        method: 'POST',
        body: JSON.stringify({ all: true }),
      });
      setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
      setUnreadCount(res.unreadCount);
    } catch {
      // ignore
    }
  }, []);

  const subscribeChatEvents = useCallback((listener: (ev: LiveChatEvent) => void) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  return (
    <ChatContext.Provider
      value={{
        notifications,
        unreadCount,
        onlineUids,
        wsConnected,
        jumpTarget,
        jumpToChat,
        clearJumpTarget,
        refreshNotifications,
        markNotificationRead,
        markChannelRead,
        markAllNotificationsRead,
        subscribeChatEvents,
      }}
    >
      {children}
    </ChatContext.Provider>
  );
}

export function useChat() {
  const ctx = useContext(ChatContext);
  if (!ctx) throw new Error('useChat must be used inside ChatProvider');
  return ctx;
}
