import { useEffect, useState } from "react";
import { UNAUTHORIZED_EVENT, clearToken, getToken } from "./api";
import { Layout } from "./components/Layout";
import { navigate, useRoute } from "./router";
import { AgentsPage } from "./pages/Agents";
import { ErrorsPage } from "./pages/Errors";
import { Login } from "./pages/Login";
import { SimulatorPage } from "./pages/Simulator";
import { TenantDetailPage } from "./pages/TenantDetail";
import { TenantsPage } from "./pages/Tenants";

export function App() {
  const [token, setTokenState] = useState<string | null>(() => getToken());
  const route = useRoute();

  useEffect(() => {
    const onUnauthorized = () => setTokenState(null);
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized);
  }, []);

  useEffect(() => {
    if (token && route.segments.length === 0) navigate("tenants");
  }, [token, route.segments.length]);

  if (!token) {
    return (
      <Login
        onLogin={() => {
          setTokenState(getToken());
          if (route.segments.length === 0) navigate("tenants");
        }}
      />
    );
  }

  const [first, second] = route.segments;
  let page = <TenantsPage />;
  if (first === "tenant" && second) page = <TenantDetailPage tenantId={second} />;
  else if (first === "tenants" && second) page = <TenantDetailPage tenantId={second} />;
  else if (first === "errors") page = <ErrorsPage />;
  else if (first === "agents") page = <AgentsPage />;
  else if (first === "simulator") page = <SimulatorPage />;
  else if (first === "login") page = <TenantsPage />;

  return (
    <Layout
      route={route}
      onLogout={() => {
        clearToken();
        setTokenState(null);
      }}
    >
      {page}
    </Layout>
  );
}
