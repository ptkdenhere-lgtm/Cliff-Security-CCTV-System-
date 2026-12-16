/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider } from './components/Toast';
import { Layout } from './components/Layout';
import { LoginPage, PendingApprovalPage } from './pages/LoginPage';
import { DashboardPage } from './pages/DashboardPage';
import { ChatPage } from './pages/ChatPage';
import { SheqPage } from './pages/SheqPage';
import { DocumentsPage } from './pages/DocumentsPage';
import { StaffPage } from './pages/StaffPage';
import { SitesPage } from './pages/SitesPage';
import { RosterPage } from './pages/RosterPage';
import { PayrollPage } from './pages/PayrollPage';
import { BillingPage } from './pages/BillingPage';
import { ExpensesStockPage } from './pages/ExpensesStockPage';
import { RequestsPage } from './pages/RequestsPage';
import { RecordsPage } from './pages/RecordsPage';
import { AuditPage } from './pages/AuditPage';
import { SettingsPage } from './pages/SettingsPage';
import type { PageId } from './types';

function AppShell() {
  const { user, authReady, effectiveRole, canAccessPage } = useAuth();
  const [activePage, setActivePage] = useState<PageId>('dashboard');

  const defaultPage: PageId = 'dashboard';

  useEffect(() => {
    if (effectiveRole !== 'pending' && !canAccessPage(activePage)) {
      setActivePage(defaultPage);
    }
  }, [effectiveRole, activePage, canAccessPage, defaultPage]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-500">Loading Cliff Security Management...</p>
      </div>
    );
  }

  if (!user) {
    return <LoginPage />;
  }

  if (effectiveRole === 'pending') {
    return <PendingApprovalPage />;
  }

  const safePage: PageId = canAccessPage(activePage) ? activePage : defaultPage;

  return (
    <Layout activePage={safePage} onNavigate={setActivePage}>
      {safePage === 'dashboard' && <DashboardPage onNavigate={setActivePage} />}
      {safePage === 'chat' && <ChatPage />}
      {safePage === 'sheq' && <SheqPage onNavigate={setActivePage} />}
      {safePage === 'documents' && <DocumentsPage />}
      {safePage === 'staff' && <StaffPage />}
      {safePage === 'sites' && <SitesPage />}
      {safePage === 'roster' && <RosterPage />}
      {safePage === 'payroll' && <PayrollPage />}
      {safePage === 'billing' && <BillingPage />}
      {safePage === 'expenses_stock' && <ExpensesStockPage />}
      {safePage === 'requests' && <RequestsPage />}
      {safePage === 'records' && <RecordsPage />}
      {safePage === 'audit' && <AuditPage />}
      {safePage === 'settings' && <SettingsPage />}
    </Layout>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <AuthProvider>
          <ChatProvider>
            <AppShell />
          </ChatProvider>
        </AuthProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
