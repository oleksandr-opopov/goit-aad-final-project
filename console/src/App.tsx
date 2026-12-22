import { Navigate, Route, BrowserRouter, Routes, useLocation } from "react-router-dom";
import { AuthProvider, useAuth } from "./auth/AuthContext";
import type { Permission } from "./auth/roles";
import { MaintenancePage } from "./pages/MaintenancePage";
import { AdminLayout } from "./layout/AdminLayout";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage } from "./pages/OverviewPage";
import { OrdersPage } from "./pages/OrdersPage";
import { OrderDetailPage } from "./pages/OrderDetailPage";
import { ApprovalsPage } from "./pages/ApprovalsPage";
import { CustomersPage, CustomerDetailPage } from "./pages/CustomersPage";
import { AgentsPage } from "./pages/AgentsPage";
import { KnowledgeBasePage } from "./pages/KnowledgeBasePage";
import { KbArticlePage } from "./pages/KbArticlePage";
import { KbEditorPage } from "./pages/KbEditorPage";
import { FeedbackPage } from "./pages/FeedbackPage";
import { StatusPage } from "./pages/StatusPage";
import { StatsPage } from "./pages/StatsPage";
import { AuditPage } from "./pages/AuditPage";
import { UsersPage } from "./pages/UsersPage";
import { ResultPage } from "./components/ResultPage";
import { AppBackground } from "./components/AppBackground";

// Захист маршрутів: без сесії — на вхід; без потрібного права — пояснення, а не порожній екран.
function Guard({ perm, children }: { perm?: Permission | Permission[]; children: React.ReactNode }) {
  const { session, can } = useAuth();
  const location = useLocation();
  if (!session) return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  const allowed = !perm || (Array.isArray(perm) ? perm.some((p) => can(p)) : can(perm));
  if (!allowed) {
    return <ResultPage status="403" title="Немає доступу" description="Для цього розділу вашій ролі бракує права. Зверніться до адміністратора." />;
  }
  return <>{children}</>;
}

function Routing() {
  return (
    <>
    <AppBackground />
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/status" element={<div className="mx-auto max-w-5xl p-6"><StatusPage publicView /></div>} />
      <Route element={<Guard><AdminLayout /></Guard>}>
        <Route index element={<OverviewPage />} />
        <Route path="orders" element={<Guard perm="orders:read"><OrdersPage /></Guard>} />
        <Route path="orders/:id" element={<Guard perm="orders:read"><OrderDetailPage /></Guard>} />
        <Route path="approvals" element={<Guard perm="approvals:read"><ApprovalsPage /></Guard>} />
        <Route path="customers" element={<Guard perm="customers:read"><CustomersPage /></Guard>} />
        <Route path="customers/:id" element={<Guard perm="customers:read"><CustomerDetailPage /></Guard>} />
        <Route path="agents" element={<Guard perm={["agents:read", "agents:kb"]}><AgentsPage /></Guard>} />
        <Route path="kb" element={<Guard perm="kb:read"><KnowledgeBasePage /></Guard>} />
        <Route path="kb/new" element={<Guard perm="kb:write"><KbEditorPage /></Guard>} />
        <Route path="kb/:id" element={<Guard perm="kb:read"><KbArticlePage /></Guard>} />
        <Route path="kb/:id/edit" element={<Guard perm="kb:write"><KbEditorPage /></Guard>} />
        <Route path="feedback" element={<Guard perm="feedback:read"><FeedbackPage /></Guard>} />
        <Route path="stats" element={<Guard perm="analytics:read"><StatsPage /></Guard>} />
        <Route path="status-admin" element={<Guard perm="status:read"><StatusPage /></Guard>} />
        <Route path="maintenance" element={<Guard perm={["services:restart", "kb:reindex_all", "backups:read"]}><MaintenancePage /></Guard>} />
        <Route path="audit" element={<Guard perm="audit:read"><AuditPage /></Guard>} />
        <Route path="users" element={<Guard perm="users:manage"><UsersPage /></Guard>} />
      </Route>
      <Route path="*" element={<ResultPage status="404" title="Сторінку не знайдено" />} />
    </Routes>
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routing />
      </BrowserRouter>
    </AuthProvider>
  );
}
