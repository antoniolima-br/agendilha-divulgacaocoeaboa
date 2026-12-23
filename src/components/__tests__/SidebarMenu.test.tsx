import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { SidebarMenu } from "../SidebarMenu";
import { BrowserRouter } from "react-router-dom";
import * as useAppPermissionsModule from "@/hooks/useAppPermissions";
import * as routeConfig from "@/routes/config";
import type { AdminArea } from "@/routes/adminAccess";

const { areaAccess, divulgadorStatus, accountRoleLabel, authUser } = vi.hoisted(() => ({
  areaAccess: vi.fn<() => { data: AdminArea[]; isError: boolean }>(() => ({ data: [], isError: false })),
  divulgadorStatus: vi.fn(() => ({ isDivulgador: false })),
  accountRoleLabel: vi.fn<() => string | null>(() => null),
  authUser: vi.fn<() => { id: string; email: string } | null>(() => ({ id: "123", email: "test@example.com" })),
}));
vi.mock("@/hooks/useAccountRoleLabel", () => ({ useAccountRoleLabel: accountRoleLabel }));
vi.mock("@/hooks/useAdminAreaAccess", () => ({ useAdminAreaAccess: areaAccess }));

// Mock hooks
vi.mock("@/data/useDivulgadorStatus", () => ({ useDivulgadorStatus: divulgadorStatus }));
vi.mock("@/hooks/useUserBadge", () => ({
  useUserBadge: () => ({ name: "Test User", initials: "TU", loaded: true }),
}));

vi.mock("@/hooks/useAppPermissions", () => ({
  useAppPermissions: vi.fn(),
  useDivulgadorManagementAccess: vi.fn(() => ({ data: false, isError: false })),
}));

vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({
    user: authUser(),
    signOut: vi.fn(),
  }),
}));

vi.mock("@/contexts/SubmissionContext", () => ({
  useSubmissions: () => ({ savedCount: 0 }),
}));

// Mock routeExists 
vi.mock("@/routes/config", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/routes/config")>(),
  routeExists: vi.fn(),
}));

const renderSidebar = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<SidebarMenu />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={queryClient}>
        <BrowserRouter>{children}</BrowserRouter>
      </QueryClientProvider>
    ),
  });
};

describe("SidebarMenu", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    authUser.mockReturnValue({ id: "123", email: "test@example.com" });
    accountRoleLabel.mockReturnValue(null);
    areaAccess.mockReturnValue({ data: [], isError: false });
    divulgadorStatus.mockReturnValue({ isDivulgador: false });
  });

  it("renders correctly for a regular user", () => {
    vi.mocked(routeConfig.routeExists).mockReturnValue(true);
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: false,
      isAdmin: false,
      isPromoter: false,
      loading: false,
      permissions: new Set(),
      roles: [],
      hasPermission: () => false,
      hasRole: () => false,
      isCollaborator: false,
      canSubmit: false,
      canApprove: false,
      canEdit: false,
      canDelete: false,
      loaded: true
    } as any);

    renderSidebar();
    expect(screen.getByText("AgendIlha")).toBeDefined();
    expect(screen.getByText("Test User")).toBeDefined();
    expect(screen.queryByText("Usuário", { exact: true })).not.toBeInTheDocument();
    
    // Um usuário comum vê a área pública, mas não os links de operação.
    expect(screen.getByRole("button", { name: "Anúncios e Destaques" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Conta Corrente" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Conciliação de Créditos" })).not.toBeInTheDocument();
    // "Atrativos" é só de Divulgador/Admin — usuário comum não vê
    expect(screen.queryByText("Atrativos")).toBeNull();
    
    // Admin items should NOT be visible
    expect(screen.queryByText("Painel Master")).toBeNull();
  });

  it("shows the correct role label for master", () => {
    vi.mocked(routeConfig.routeExists).mockReturnValue(true);
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: true,
      isAdmin: true,
      isPromoter: false,
      loading: false,
      permissions: new Set(),
      roles: ['master'],
      hasPermission: () => true,
      hasRole: (r) => r === 'master',
      isCollaborator: true,
      canSubmit: true,
      canApprove: true,
      canEdit: true,
      canDelete: true,
      loaded: true
    } as any);
    
    accountRoleLabel.mockReturnValue("Master");
    renderSidebar();
    expect(screen.getByText("Test User").nextElementSibling).toHaveTextContent("Master");
  });

  it("keeps the name when the account role changes", () => {
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: false, isAdmin: true, isPromoter: false,
    } as ReturnType<typeof useAppPermissionsModule.useAppPermissions>);
    accountRoleLabel.mockReturnValue("Administrador sênior");
    const { rerender } = renderSidebar();
    expect(screen.getByText("Test User").nextElementSibling).toHaveTextContent("Administrador sênior");
    accountRoleLabel.mockReturnValue("Curadoria");
    rerender(<SidebarMenu />);
    expect(screen.getByText("Test User").nextElementSibling).toHaveTextContent("Curadoria");
    expect(screen.queryByText("Administrador sênior")).not.toBeInTheDocument();
  });

  it("shows no role for a visitor without an account", () => {
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: false, isAdmin: false, isPromoter: false,
    } as ReturnType<typeof useAppPermissionsModule.useAppPermissions>);
    authUser.mockReturnValue(null);
    accountRoleLabel.mockReturnValue("Master");
    renderSidebar();
    expect(screen.getByText("Visitante").nextElementSibling).toBeNull();
  });

  it.each([
    { isAdmin: true, allowed: false },
    { isAdmin: false, allowed: true },
  ])("uses server authorization for ads management: %o", ({ isAdmin, allowed }) => {
    vi.mocked(routeConfig.routeExists).mockReturnValue(true);
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: false, isAdmin, isPromoter: false,
    } as ReturnType<typeof useAppPermissionsModule.useAppPermissions>);
    areaAccess.mockReturnValue({ data: allowed ? ["curadoria"] : [], isError: false });
    renderSidebar();
    // The management link is a child of this expandable group.
    fireEvent.click(screen.getByRole("button", { name: /Anúncios e Destaques/i }));
    expect(!!screen.queryByText("Anúncios (Gestão)")).toBe(allowed);
  });

  it.each([true, false])("checks the account area and finance access independently (%s)", (allowed) => {
    areaAccess.mockReturnValue({ data: allowed ? ["financeiro"] : [], isError: false });
    divulgadorStatus.mockReturnValue({ isDivulgador: !allowed });
    vi.mocked(routeConfig.routeExists).mockReturnValue(true);
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: false, isAdmin: false, isPromoter: false,
    } as ReturnType<typeof useAppPermissionsModule.useAppPermissions>);
    renderSidebar();
    const wallet = screen.queryByRole("link", { name: "Conta Corrente" });
    const reconciliation = screen.queryByRole("link", { name: "Conciliação de Créditos" });
    if (allowed) {
      expect(wallet).toBeNull();
      expect(reconciliation).toHaveAttribute("href", routeConfig.ROUTES.FINANCEIRO_CONCILIACAO_CREDITOS);
    } else {
      expect(wallet).toHaveAttribute("href", routeConfig.ROUTES.PROMOTOR_CONTA_CORRENTE);
      expect(reconciliation).toBeNull();
    }
  });

  it.each([true, false])("mostra a Gestão de Divulgadores só com autorização do banco (%s)", (allowed) => {
    vi.mocked(routeConfig.routeExists).mockReturnValue(true);
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: false, isAdmin: !allowed, isPromoter: false,
    } as ReturnType<typeof useAppPermissionsModule.useAppPermissions>);
    areaAccess.mockReturnValue({ data: allowed ? ["comercial"] : ["curadoria"], isError: false });

    renderSidebar();

    const link = screen.queryByRole("link", { name: "Gestão de Divulgadores" });
    if (allowed) expect(link).toHaveAttribute("href", routeConfig.ROUTES.COMERCIAL_DIVULGADORES);
    else expect(link).not.toBeInTheDocument();
  });

  it("mostra a operação e a governança ao Sênior sem mostrar configurações técnicas", () => {
    vi.mocked(routeConfig.routeExists).mockReturnValue(true);
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: false, isSenior: true, isAdmin: false, isPromoter: false,
    } as ReturnType<typeof useAppPermissionsModule.useAppPermissions>);
    areaAccess.mockReturnValue({
      data: ["comercial", "curadoria", "financeiro", "marketing", "governanca", "usuarios"], isError: false,
    });

    renderSidebar();
    expect(screen.getByRole("heading", { name: "Administração" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Central de Usuários" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Logs de Auditoria" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Gerenciar Eventos" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Configurações técnicas" })).not.toBeInTheDocument();
  });

  it.each(["curadoria", "financeiro", "marketing"] as const)("mostra apenas o link da Central na Administração para o Admin de %s", (area) => {
    vi.mocked(routeConfig.routeExists).mockReturnValue(true);
    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: false, isSenior: false, isAdmin: true, isPromoter: false,
    } as ReturnType<typeof useAppPermissionsModule.useAppPermissions>);
    areaAccess.mockReturnValue({ data: [area, "usuarios"], isError: false });
    renderSidebar();
    expect(screen.getByRole("link", { name: "Central de Usuários" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Logs de Auditoria" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Configurações técnicas" })).not.toBeInTheDocument();
  });

  it("hides items whose routes do not exist", () => {
    vi.mocked(useAppPermissionsModule.useDivulgadorManagementAccess).mockReturnValue({
      data: false, isError: false,
    } as ReturnType<typeof useAppPermissionsModule.useDivulgadorManagementAccess>);
    vi.mocked(routeConfig.routeExists).mockReturnValue(false);

    vi.mocked(useAppPermissionsModule.useAppPermissions).mockReturnValue({
      isMaster: true,
      isAdmin: true,
      isPromoter: true,
      loading: false,
      permissions: new Set(),
      roles: ['master'],
      hasPermission: () => true,
      hasRole: () => true,
      isCollaborator: true,
      canSubmit: true,
      canApprove: true,
      canEdit: true,
      canDelete: true,
      loaded: true
    } as any);

    renderSidebar();
    
    // Since all routes return false for routeExists, no items should be shown
    expect(screen.queryByText("Eventos")).toBeNull();
    expect(screen.queryByText("Painel Master")).toBeNull();
  });
});
