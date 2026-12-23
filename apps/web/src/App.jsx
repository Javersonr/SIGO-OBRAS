import { Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
// Toaster do sonner GLOBAL: as telas usam toast() do sonner (Financeiro, RH...);
// antes ele só existia em Configurações/SaaS Admin e os avisos sumiam no resto.
import { Toaster as SonnerToaster } from "sonner";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClientInstance } from "@/lib/query-client";
import NavigationTracker from "@/lib/NavigationTracker";
import { pagesConfig } from "./pages.config";
import { BrowserRouter as Router, Navigate, Route, Routes } from "react-router-dom";
import PageNotFound from "./lib/PageNotFound";
import EntrarSistema from "./pages/EntrarSistema";
import ErrorBoundary from "@/components/ErrorBoundary";

const { Pages, Layout, mainPage } = pagesConfig;
const mainPageKey = mainPage ?? Object.keys(Pages)[0];
const MainPage = mainPageKey ? Pages[mainPageKey] : <></>;

const LayoutWrapper = ({ children, currentPageName }) =>
  Layout ? <Layout currentPageName={currentPageName}>{children}</Layout> : <>{children}</>;

// Fallback exibido enquanto o chunk da rota é baixado (split por React.lazy)
const RouteSpinner = () => (
  <div className="fixed inset-0 flex items-center justify-center">
    <div className="w-8 h-8 border-4 border-slate-200 border-t-slate-800 rounded-full animate-spin"></div>
  </div>
);

// Nunca funcionaram; o checklist do caminhão ficou no lugar. Quem guardou o endereço é levado para lá.
const PAGINAS_DE_INSPECAO_RETIRADAS = [
  "InspecaoFerramenta",
  "InspecaoDetalhes",
  "HistoricoInspecoes",
  "DashboardInspecoes",
];

// Toda a autenticação acontece dentro do Layout (sessionStorage custom_auth).
// Esse wrapper só fornece o shell de rotas + React Query.
const AuthenticatedApp = () => (
  <Suspense fallback={<RouteSpinner />}>
    <Routes>
      <Route
        path="/"
        element={
          <LayoutWrapper currentPageName={mainPageKey}>
            <MainPage />
          </LayoutWrapper>
        }
      />
      {Object.entries(Pages).map(([path, Page]) => (
        <Route
          key={path}
          path={`/${path}`}
          element={
            <LayoutWrapper currentPageName={path}>
              {/* ErrorBoundary por página: se essa página específica quebrar,
                  o resto do app (sidebar, header) continua funcional e o
                  usuário vê uma mensagem clara em vez de tela 100% branca. */}
              <ErrorBoundary scope={path}>
                <Page />
              </ErrorBoundary>
            </LayoutWrapper>
          }
        />
      ))}
      {PAGINAS_DE_INSPECAO_RETIRADAS.map((path) => (
        <Route
          key={path}
          path={`/${path}`}
          element={<Navigate to="/SegurancaTrabalho?tab=inspecao_caminhao&antiga=1" replace />}
        />
      ))}
      <Route path="*" element={<PageNotFound />} />
    </Routes>
  </Suspense>
);

function App() {
  return (
    <Router>
      <Routes>
        {/* Rotas públicas (FORA de AuthenticatedApp) */}
        <Route path="/EntrarSistema" element={<EntrarSistema />} />

        {/* Rotas autenticadas */}
        <Route
          path="/*"
          element={
            <QueryClientProvider client={queryClientInstance}>
              <NavigationTracker />
              <AuthenticatedApp />
              <Toaster />
              {/* pointer-events: com Sheet/Dialog modal aberto o body fica "none" e o
                  clique no aviso vazaria para o overlay (fechando o formulário) */}
              <SonnerToaster position="top-right" richColors style={{ pointerEvents: "auto" }} />
            </QueryClientProvider>
          }
        />
      </Routes>
    </Router>
  );
}

export default App;
