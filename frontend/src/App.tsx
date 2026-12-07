import { useEffect, lazy, useState, Suspense, type ComponentType } from "react";
import { Routes, Route, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { HistoryProvider } from "./context/HistoryContext";
import { EnrichProvider } from "./context/EnrichContext";
import { TabActivationProvider } from "./context/TabActivation";
import { Toaster } from "./components/ui/sonner";
import Aurora from "./components/Aurora";
import { Header } from "./components/Header";
import { TabNav } from "./components/TabNav";
import { HistorySidebar } from "./components/HistorySidebar";
import { EnrichBanner } from "./components/EnrichBanner";
import { UpdateBanner } from "./components/UpdateBanner";
import { SetupProvider, useSetup } from "./context/SetupContext";
import { SWUpdatePrompt } from "./components/SWUpdatePrompt";
import { Footer } from "./components/Footer";
import "./style.css";

// Lazy-loaded route-level chunks (pages & tabs)
const LoginPage = lazy(() => import("./pages/LoginPage").then((m) => ({ default: m.LoginPage })));
const ForcePasswordChangePage = lazy(() => import("./pages/ForcePasswordChangePage").then((m) => ({ default: m.ForcePasswordChangePage })));
const AdminUsersPage = lazy(() => import("./pages/AdminUsersPage").then((m) => ({ default: m.AdminUsersPage })));
const AdminLogsPage = lazy(() => import("./pages/AdminLogsPage").then((m) => ({ default: m.AdminLogsPage })));
const AdminDiagnosticsPage = lazy(() => import("./pages/AdminDiagnosticsPage").then((m) => ({ default: m.AdminDiagnosticsPage })));
const ProfilePage = lazy(() => import("./pages/ProfilePage").then((m) => ({ default: m.ProfilePage })));
const MyPage = lazy(() => import("./pages/MyPage").then((m) => ({ default: m.MyPage })));
const WatchedTab = lazy(() => import("./components/WatchedTab").then((m) => ({ default: m.WatchedTab })));
const WishlistTab = lazy(() => import("./components/WishlistTab").then((m) => ({ default: m.WishlistTab })));
const DiscoverTab = lazy(() => import("./components/DiscoverTab").then((m) => ({ default: m.DiscoverTab })));
const RecommendTab = lazy(() => import("./components/RecommendTab").then((m) => ({ default: m.RecommendTab })));
const TopRatedTab = lazy(() => import("./components/TopRatedTab").then((m) => ({ default: m.TopRatedTab })));
const SharePage = lazy(() => import("./pages/SharePage").then((m) => ({ default: m.SharePage })));
const SetupWizardPage = lazy(() => import("./pages/SetupWizardPage").then((m) => ({ default: m.SetupWizardPage })));

/**
 * Main-area tabs keyed by pathname. Once visited, a tab stays mounted and is
 * only hidden — switching back never refetches its 5k-item lists or rebuilds
 * its WebGL / ScrollTrigger scenes, which is what made every switch stutter.
 */
const LIVE_TABS: Record<string, ComponentType> = {
  "/watched": WatchedTab,
  "/wishlist": WishlistTab,
  "/discover": DiscoverTab,
  "/recommend": RecommendTab,
  "/top-rated": TopRatedTab,
  "/profile": MyPage,
  "/settings": ProfilePage,
  "/admin/users": AdminUsersPage,
  "/admin/logs": AdminLogsPage,
  "/admin/diagnostics": AdminDiagnosticsPage,
};
const DEFAULT_TAB = "/watched";

/** Legacy paths that still redirect to a canonical tab (search kept in target). */
const TAB_REDIRECTS: Record<string, string> = {
  "/": "/watched",
  "/playlists": "/profile?tab=playlists",
  "/stats": "/profile?tab=stats",
  "/manage": "/profile?tab=manage",
  "/media-servers": "/profile?tab=servers",
  "/admin": "/admin/users",
};

/** Renders every visited tab once, hiding inactive ones instead of unmounting. */
function LiveTabs() {
  const location = useLocation();
  const pathname = location.pathname;
  // A legacy path redirects to a canonical tab; treat the redirect target as
  // the active tab for this render so no wrong tab flashes before navigation.
  const redirect = TAB_REDIRECTS[pathname];
  const effectivePath = redirect ? redirect.split("?")[0] : pathname;
  const knownPath = !!LIVE_TABS[effectivePath];
  const activePath = knownPath ? effectivePath : DEFAULT_TAB;

  const [visited, setVisited] = useState<string[]>(() => [activePath]);
  // Render-phase state adjustment: add the newly active tab before committing
  // so it mounts immediately instead of flashing one empty frame.
  if (!visited.includes(activePath)) {
    setVisited((prev) => [...prev, activePath]);
  }

  return (
    <TabActivationProvider activeTab={activePath}>
      {/* Navigate renders null — a redirect must NOT replace the tab list,
          otherwise every kept-alive tab unmounts on the way to the target. */}
      {redirect && <Navigate to={redirect} replace />}
      {!redirect && !knownPath && <Navigate to={DEFAULT_TAB} replace />}
      {visited.map((path) => {
        const Tab = LIVE_TABS[path];
        const active = path === activePath;
        return (
          <div key={path} hidden={!active} style={active ? undefined : { display: "none" }}>
            <Tab />
          </div>
        );
      })}
    </TabActivationProvider>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading, mustChangePassword } = useAuth();
  const { needsSetup, isLoading: setupLoading } = useSetup();
  if (isLoading || setupLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-page">
        <div className="w-8 h-8 border-2 border-border border-t-primary rounded-full animate-stream-spin" />
      </div>
    );
  }
  if (!isAuthenticated) {
    // Freshly deployed instances should complete guided setup before login.
    return <Navigate to={needsSetup ? "/setup" : "/login"} replace />;
  }
  // Accounts on the initial/default password may only change it
  if (mustChangePassword) return <Navigate to="/change-password" replace />;
  return <>{children}</>;
}

function MainApp() {
  const location = useLocation();

  // Reset scroll to top on every route change
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' });
  }, [location.pathname]);

  return (
    <HistoryProvider>
      <EnrichProvider>
        {/* Full-width Aurora background */}
        <div className="fixed inset-0 pointer-events-none z-[-1] opacity-15">
          <Aurora
            colorStops={['#e8a838', '#f59e0b', '#e8a838']}
            amplitude={0.15}
            blend={0.8}
            speed={0.2}
          />
        </div>

        {/* Full-width Header */}
        <div className="w-full">
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
            <Header />
          </div>
        </div>

        {/* Main content area */}
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-8 pb-[calc(5rem+env(safe-area-inset-bottom,0px))] sm:pb-8">
          <SWUpdatePrompt />
          <UpdateBanner />
          <EnrichBanner />
          <TabNav />
          <div className="flex flex-col gap-4 sm:gap-8 py-3 sm:py-6">
            <div>
              <Suspense fallback={
                <div className="flex items-center justify-center py-16">
                  <div className="w-6 h-6 border-2 border-border border-t-primary rounded-full animate-stream-spin" />
                </div>
              }>
                <LiveTabs />
              </Suspense>
            </div>
          </div>
          <HistorySidebar />
        </div>

        {/* Full-width Footer */}
        <div className="w-full mt-4 sm:mt-6 border-t border-border-subtle">
          <div className="max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8">
            <Footer />
          </div>
        </div>
      </EnrichProvider>
    </HistoryProvider>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <SetupProvider>
        <Suspense fallback={
          <div className="min-h-screen flex items-center justify-center bg-page">
            <div className="w-8 h-8 border-2 border-border border-t-primary rounded-full animate-stream-spin" />
          </div>
        }>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            {/* Forced password change for accounts on the default password */}
            <Route path="/change-password" element={<ForcePasswordChangePage />} />
            {/* First-run guided setup — public, only valid before initialization */}
            <Route path="/setup" element={<SetupWizardPage />} />
            {/* Public read-only share page — no auth required */}
            <Route path="/share/:token" element={<SharePage />} />
            <Route
              path="/*"
              element={
                <ProtectedRoute>
                  <MainApp />
                </ProtectedRoute>
              }
            />
          </Routes>
        </Suspense>
      </SetupProvider>
      <Toaster position="bottom-center" richColors closeButton />
    </ToastProvider>
  );
}
