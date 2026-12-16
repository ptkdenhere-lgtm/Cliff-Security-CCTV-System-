import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  MessageSquare,
  Bell,
  Users,
  Building2,
  CalendarClock,
  Wallet,
  FileText,
  Package,
  HandCoins,
  FolderSearch,
  ShieldCheck,
  Settings,
  ClipboardCheck,
  FolderKanban,
  Menu,
  X,
  LogOut,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useChat } from '../context/ChatContext';
import type { ActiveRole, PageId } from '../types';
import { BrandLogo } from './BrandLogo';

interface NavItem {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'chat', label: 'Team & AI Chat', icon: MessageSquare },
  { id: 'sheq', label: 'SHEQ & BizDev', icon: ClipboardCheck },
  { id: 'documents', label: 'Document Vault', icon: FolderKanban },
  { id: 'staff', label: 'Staff', icon: Users },
  { id: 'sites', label: 'Sites', icon: Building2 },
  { id: 'roster', label: 'Roster & OB', icon: CalendarClock },
  { id: 'payroll', label: 'Payroll', icon: Wallet },
  { id: 'billing', label: 'Billing & Quotes', icon: FileText },
  { id: 'expenses_stock', label: 'Expenses & Stock', icon: Package },
  { id: 'requests', label: 'Requests', icon: HandCoins },
  { id: 'records', label: 'Records', icon: FolderSearch },
  { id: 'audit', label: 'Audit Trail', icon: ShieldCheck },
  { id: 'settings', label: 'Users & Settings', icon: Settings },
];

const ROLE_LABELS: Record<ActiveRole, string> = {
  admin: 'Admin',
  controller: 'Controller',
  hr: 'HR',
  finance: 'Finance',
  sheq: 'SHEQ',
};

interface LayoutProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  children: React.ReactNode;
}

export function Layout({ activePage, onNavigate, children }: LayoutProps) {
  const { profile, effectiveRole, previewRole, setPreviewRole, settings, logout, canAccessPage } =
    useAuth();
  const {
    notifications,
    unreadCount,
    jumpToChat,
    markNotificationRead,
    markAllNotificationsRead,
  } = useChat();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifFilter, setNotifFilter] = useState<'all' | 'approvals' | 'chat'>('all');
  const notifBoxRef = useRef<HTMLDivElement | null>(null);

  const isApprovalNotif = (n: { kind: string; channelId: string }) =>
    n.kind === 'request' || n.kind === 'approval' || n.channelId.startsWith('page:');

  const unreadApprovalCount = notifications.filter((n) => !n.read && isApprovalNotif(n)).length;
  const unreadChatOnlyCount = notifications.filter((n) => !n.read && !isApprovalNotif(n)).length;
  const unreadRequestCount = notifications.filter(
    (n) => !n.read && n.channelId === 'page:requests'
  ).length;
  const unreadDocApprovalCount = notifications.filter(
    (n) => !n.read && n.channelId === 'page:documents'
  ).length;

  const displayedNotifications = notifications.filter((n) => {
    if (notifFilter === 'approvals') return isApprovalNotif(n);
    if (notifFilter === 'chat') return !isApprovalNotif(n);
    return true;
  });

  useEffect(() => {
    if (!notifOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (notifBoxRef.current && !notifBoxRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [notifOpen]);

  const visibleItems = NAV_ITEMS.filter((item) => canAccessPage(item.id)).map((item) => {
    if (item.id === 'expenses_stock') {
      if (effectiveRole === 'hr') return { ...item, label: 'Stock' };
      if (effectiveRole === 'finance') return { ...item, label: 'Expenses' };
    }
    if (item.id === 'billing' && effectiveRole === 'sheq') {
      return { ...item, label: 'Quotations' };
    }
    if (item.id === 'settings' && effectiveRole === 'finance') {
      return { ...item, label: 'Settings' };
    }
    return item;
  });

  const currentNav = visibleItems.find((i) => i.id === activePage) || visibleItems[0];

  const handleSelect = (id: PageId) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  const SidebarContent = (
    <div className="flex flex-col h-full bg-navy-900 text-white">
      <div className="flex items-center justify-between px-5 h-16 border-b border-white/10 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <BrandLogo size="sm" className="border-white/20" />
          <span className="font-display font-semibold text-sm tracking-tight text-white truncate">
            Cliff Security
          </span>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 text-slate-300 hover:text-white rounded-md cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label="Primary navigation">
        {visibleItems.map((item) => {
          const Icon = item.icon;
          const isActive = item.id === activePage;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-md text-sm font-medium transition-colors text-left whitespace-nowrap cursor-pointer ${
                isActive
                  ? 'bg-white text-navy-900'
                  : 'text-slate-200 hover:bg-navy-800 hover:text-white'
              }`}
            >
              <Icon className={`w-4 h-4 shrink-0 ${isActive ? 'text-navy-900' : 'text-slate-400'}`} />
              <span className="truncate flex-1">{item.label}</span>
              {item.id === 'chat' && unreadChatOnlyCount > 0 && (
                <span
                  className={`font-mono tabular-nums text-[11px] font-semibold shrink-0 ${
                    isActive ? 'text-navy-900' : 'text-amber-300'
                  }`}
                >
                  {unreadChatOnlyCount}
                </span>
              )}
              {item.id === 'requests' && unreadRequestCount > 0 && (
                <span
                  className={`font-mono tabular-nums text-[11px] font-semibold shrink-0 ${
                    isActive ? 'text-navy-900' : 'text-amber-300'
                  }`}
                >
                  {unreadRequestCount}
                </span>
              )}
              {item.id === 'documents' && unreadDocApprovalCount > 0 && (
                <span
                  className={`font-mono tabular-nums text-[11px] font-semibold shrink-0 ${
                    isActive ? 'text-navy-900' : 'text-amber-300'
                  }`}
                >
                  {unreadDocApprovalCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-white/10 space-y-3 shrink-0">
        {profile?.role === 'admin' && (
          <div>
            <label htmlFor="role-preview" className="block text-[11px] text-slate-400 mb-1">
              View as role
            </label>
            <select
              id="role-preview"
              value={previewRole || 'admin'}
              onChange={(e) => {
                const v = e.target.value as ActiveRole;
                setPreviewRole(v === 'admin' ? null : v);
              }}
              className="w-full bg-navy-800 border border-white/15 rounded-md px-2.5 py-1.5 text-xs text-white focus:outline-none focus:ring-2 focus:ring-white/30"
            >
              <option value="admin">Admin (Full access)</option>
              <option value="controller">Controller</option>
              <option value="hr">HR</option>
              <option value="finance">Finance</option>
              <option value="sheq">SHEQ &amp; BizDev</option>
            </select>
          </div>
        )}

        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-white truncate">
              {profile?.displayName || 'User'}
            </p>
            <p className="text-[11px] text-slate-400 truncate">
              {effectiveRole !== 'pending' ? ROLE_LABELS[effectiveRole] : 'Pending'}
              {previewRole ? ' (Preview)' : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="p-2 text-slate-300 hover:text-white hover:bg-navy-800 rounded-md transition-colors cursor-pointer shrink-0"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 fixed inset-y-0 left-0 z-30 print-hidden">
        {SidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex print-hidden"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileOpen(false);
          }}
        >
          <div className="fixed inset-0 bg-navy-950/50" onClick={() => setMobileOpen(false)} />
          <div className="relative w-64 max-w-[82vw] h-full z-10 shadow-xl">{SidebarContent}</div>
        </div>
      )}

      {/* Main content shell */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-60 print-reset">
        <header className="sticky top-0 z-20 h-14 bg-white border-b border-slate-200 px-4 lg:px-8 flex items-center justify-between gap-4 print-hidden">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-navy-900 rounded-md hover:bg-slate-100 cursor-pointer"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 whitespace-nowrap">
                Cliff Security
              </span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-navy-900 truncate">
                {currentNav?.label || 'Dashboard'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-600 shrink-0 whitespace-nowrap">
            <span className="hidden sm:inline font-mono tabular-nums text-navy-900 font-medium">
              1 USD = {settings.exchangeRate.toFixed(2)} ZiG
            </span>

            <div className="relative" ref={notifBoxRef}>
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-slate-200 hover:bg-slate-50 rounded-md text-navy-900 cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] font-bold text-red-700">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-white border border-slate-200 rounded-lg shadow-lg z-40 overflow-hidden whitespace-normal">
                  <div className="px-4 py-2.5 border-b border-slate-200 flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-navy-900">
                      Notifications ({unreadCount} unread)
                    </span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={() => void markAllNotificationsRead()}
                        className="text-[11px] font-medium text-navy-900 hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>

                  <div className="px-3 py-2 border-b border-slate-100 bg-slate-50 flex items-center gap-1">
                    {(
                      [
                        { id: 'all', label: `All (${notifications.length})` },
                        {
                          id: 'approvals',
                          label:
                            unreadApprovalCount > 0
                              ? `Requests & Approvals (${unreadApprovalCount})`
                              : 'Requests & Approvals',
                        },
                        {
                          id: 'chat',
                          label:
                            unreadChatOnlyCount > 0 ? `Chat (${unreadChatOnlyCount})` : 'Chat',
                        },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setNotifFilter(tab.id)}
                        className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                          notifFilter === tab.id
                            ? 'bg-white text-navy-900 border border-slate-200 shadow-xs'
                            : 'text-slate-600 hover:text-navy-900'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                    {displayedNotifications.length === 0 ? (
                      <p className="px-4 py-6 text-xs text-slate-500 text-center">
                        {notifFilter === 'approvals'
                          ? 'No money request or document approval alerts yet.'
                          : 'No notifications yet. Requests, approvals, and team messages appear here.'}
                      </p>
                    ) : (
                      displayedNotifications.slice(0, 20).map((n) => {
                        const targetPage: PageId =
                          n.channelId === 'page:requests'
                            ? 'requests'
                            : n.channelId === 'page:documents'
                            ? 'documents'
                            : 'chat';
                        const ctaLabel =
                          targetPage === 'requests'
                            ? 'Review in Requests →'
                            : targetPage === 'documents'
                            ? 'Open in Document Vault →'
                            : 'Open & reply →';

                        return (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              if (!n.read) void markNotificationRead(n.id);
                              if (targetPage === 'chat') {
                                jumpToChat(n.channelId, n.messageId, true);
                              }
                              onNavigate(targetPage);
                              setNotifOpen(false);
                            }}
                            className={`w-full text-left px-4 py-2.5 hover:bg-slate-50 transition-colors cursor-pointer ${
                              !n.read ? 'bg-amber-50/40' : 'bg-white'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="font-semibold text-navy-900 truncate">
                                {n.senderName} · {n.channelLabel}
                              </span>
                              {!n.read && (
                                <span className="font-semibold text-amber-700 shrink-0">Unread</span>
                              )}
                            </div>
                            <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">{n.excerpt}</p>
                            <p className="text-[11px] text-navy-900 font-medium mt-1">{ctaLabel}</p>
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto print-reset">
          {children}
        </main>
      </div>
    </div>
  );
}
