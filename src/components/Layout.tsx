import React, { useState } from 'react';
import {
  LayoutDashboard,
  MapPin,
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
  Menu,
  X,
  LogOut,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import type { ActiveRole, PageId } from '../types';
import { BrandLogo } from './BrandLogo';

interface NavItem {
  id: PageId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'clock_in', label: 'GPS Clock-In', icon: MapPin },
  { id: 'staff', label: 'Staff', icon: Users },
  { id: 'sites', label: 'Sites', icon: Building2 },
  { id: 'roster', label: 'Roster', icon: CalendarClock },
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
  guard: 'Guard',
};

interface LayoutProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  children: React.ReactNode;
}

export function Layout({ activePage, onNavigate, children }: LayoutProps) {
  const { profile, effectiveRole, previewRole, setPreviewRole, settings, logout, canAccessPage } =
    useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const visibleItems = NAV_ITEMS.filter((item) => canAccessPage(item.id)).map((item) => {
    if (item.id === 'expenses_stock') {
      if (effectiveRole === 'hr') return { ...item, label: 'Stock' };
      if (effectiveRole === 'finance') return { ...item, label: 'Expenses' };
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
              <span className="truncate">{item.label}</span>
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
              <option value="guard">Guard (Clock-In)</option>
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
            <span className="font-mono tabular-nums text-navy-900 font-medium">
              1 USD = {settings.exchangeRate.toFixed(2)} ZiG
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto print-reset">
          {children}
        </main>
      </div>
    </div>
  );
}
