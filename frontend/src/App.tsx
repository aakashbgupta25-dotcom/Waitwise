import { useCallback, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';
import { ToastContainer, type ToastMessage } from './components/Toast';
import { AuthProvider } from './context/AuthContext';
import { LanguageProvider } from './context/LanguageContext';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminAdsPage } from './pages/AdminAdsPage';
import { BankAdsPage } from './pages/BankAdsPage';
import { AdminForecastPage } from './pages/AdminForecastPage';
import { AdminSettingsPage } from './pages/AdminSettingsPage';
import { AdminSimulationPage } from './pages/AdminSimulationPage';
import { DisplayPage } from './pages/DisplayPage';
import { JoinPage } from './pages/JoinPage';
import { LoginPage } from './pages/LoginPage';
import { OperatorPage } from './pages/OperatorPage';
import { PortalPage } from './pages/PortalPage';
import { TokenStatusPage } from './pages/TokenStatusPage';

export function App() {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const addToast = useCallback((text: string, tone: ToastMessage['tone'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev, { id, text, tone }]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  return (
    <LanguageProvider>
      <AuthProvider>
        <BrowserRouter>
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
        <Routes>
          <Route path="/" element={<PortalPage />} />
          <Route path="/login" element={<LoginPage onToast={addToast} />} />
          <Route path="/join" element={<JoinPage onToast={addToast} />} />
          <Route path="/token/:id" element={<TokenStatusPage onToast={addToast} />} />
          <Route
            path="/operator"
            element={
              <ProtectedRoute requiredRole="operator">
                <OperatorPage onToast={addToast} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminDashboardPage onToast={addToast} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/forecast"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminForecastPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/simulation"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminSimulationPage onToast={addToast} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/settings"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminSettingsPage onToast={addToast} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/admin/advertisements"
            element={
              <ProtectedRoute requiredRole="admin">
                <AdminAdsPage onToast={addToast} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/bank/advertisements"
            element={
              <ProtectedRoute requiredRole="bank_manager">
                <BankAdsPage onToast={addToast} />
              </ProtectedRoute>
            }
          />
          <Route
            path="/display"
            element={
              <ProtectedRoute requiredRole="display">
                <DisplayPage />
              </ProtectedRoute>
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
    </LanguageProvider>
  );
}

export default App;
