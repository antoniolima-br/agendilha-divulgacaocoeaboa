import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { vi, describe, it, expect } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as authContext from '@/contexts/AuthContext';
import { AppRoutes } from '@/App';
import { ROUTES } from '@/routes/config';
import type { AdminArea } from '@/routes/adminAccess';

const { access } = vi.hoisted(() => ({
  access: vi.fn<() => { data: AdminArea[]; isError: boolean; isPending: boolean }>(),
}));
vi.mock('@/contexts/AuthContext');
vi.mock('@/hooks/useAdminAreaAccess', () => ({ useAdminAreaAccess: access }));
vi.mock('@/components/layout/AppShell', () => ({ AppShell: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('@/components/admin/DivulgadorRequestsPanel', () => ({ DivulgadorRequestsPanel: () => null }));
vi.mock('@/pages/AdminEvents', () => ({ default: () => <div>Curadoria autorizada</div> }));
vi.mock('@/pages/AdminMaster', () => ({ default: () => <div>Governança autorizada</div> }));
vi.mock('@/pages/AdminSettings', () => ({ default: () => <div>Configuração autorizada</div> }));
vi.mock('@/pages/promotor/ContaCorrente', () => ({ default: () => <div>Financeiro autorizado</div> }));
vi.mock('@/pages/Auth', () => ({ default: () => <div>Entrar na conta</div> }));

const operacao: AdminArea[] = ['comercial', 'curadoria', 'financeiro', 'marketing', 'governanca'];

function renderAt(path: string, areas: AdminArea[], signedIn = true, isError = false) {
  access.mockReturnValue({ data: areas, isError, isPending: false });
  vi.mocked(authContext.useAuth).mockReturnValue({
    user: signedIn ? { id: '1', email: 'user@test.com' } : null,
    loading: false,
    signOut: vi.fn(),
  } as ReturnType<typeof authContext.useAuth>);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><AppRoutes /></MemoryRouter></QueryClientProvider>);
}

describe('Rotas administrativas por área', () => {
  it('pede login a um visitante', async () => {
    renderAt(ROUTES.ADMIN_EVENTS, [], false);
    expect(await screen.findByText('Entrar na conta')).toBeInTheDocument();
  });

  it('libera a curadoria sem exigir o papel legado de Admin', async () => {
    renderAt(ROUTES.ADMIN_EVENTS, ['curadoria']);
    expect(await screen.findByText('Curadoria autorizada')).toBeInTheDocument();
  });

  it('libera a conciliação ao Financeiro', async () => {
    renderAt(ROUTES.FINANCEIRO_CONCILIACAO_CREDITOS, ['financeiro']);
    expect(await screen.findByText('Financeiro autorizado')).toBeInTheDocument();
  });

  it.each([ROUTES.ADMIN_EVENTS, ROUTES.COMERCIAL_DIVULGADORES, ROUTES.MARKETING_DISPATCH, ROUTES.ADMIN_AUDIT])('bloqueia Financeiro em %s', (path) => {
    renderAt(path, ['financeiro']);
    expect(screen.getByRole('heading', { name: 'Acesso negado' })).toBeInTheDocument();
  });

  it('bloqueia as configurações técnicas para Sênior', () => {
    renderAt(ROUTES.ADMIN_CONFIGURACOES, operacao);
    expect(screen.getByRole('heading', { name: 'Acesso negado' })).toBeInTheDocument();
    expect(screen.queryByText('Configuração autorizada')).not.toBeInTheDocument();
  });

  it('libera governança para Sênior', async () => {
    renderAt('/admin/master', operacao);
    expect(await screen.findByText('Governança autorizada')).toBeInTheDocument();
  });

  it('libera configurações somente com a área técnica', async () => {
    renderAt(ROUTES.ADMIN_CONFIGURACOES, [...operacao, 'tecnica']);
    expect(await screen.findByText('Configuração autorizada')).toBeInTheDocument();
  });

  it('nega acesso se a consulta de áreas falhar', () => {
    renderAt(ROUTES.ADMIN_EVENTS, ['curadoria'], true, true);
    expect(screen.getByRole('heading', { name: 'Acesso negado' })).toBeInTheDocument();
  });
});
