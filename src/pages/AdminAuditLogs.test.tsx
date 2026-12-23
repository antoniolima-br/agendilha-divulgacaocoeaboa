import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminAuditLogs from './AdminAuditLogs';

const { logSelect, order, limit, profileSelect, inProfiles, filterByActor, permissions } = vi.hoisted(() => ({
  logSelect: vi.fn(),
  order: vi.fn(),
  limit: vi.fn(),
  profileSelect: vi.fn(),
  inProfiles: vi.fn(),
  filterByActor: vi.fn(),
  permissions: { isMaster: true, isSenior: false },
}));

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: auditViewer }),
}));

vi.mock('@/hooks/useAppPermissions', () => ({
  useAppPermissions: () => ({ ...permissions, hasPermission: () => true, loading: false }),
}));

vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    from: (table: string) => {
      if (table === 'audit_logs') return { select: logSelect };
      if (table === 'profiles') return { select: profileSelect };
      throw new Error(`Tabela inesperada: ${table}`);
    },
  },
}));

vi.mock('@/lib/error-handler', () => ({ handleError: vi.fn() }));

const auditViewer = { id: 'viewer-id' };
const logBase = { created_at: '2026-01-01T12:00:00Z', resource_type: 'events', resource_id: 'event-1' };

function renderPage() {
  render(<MemoryRouter><AdminAuditLogs /></MemoryRouter>);
}

beforeEach(() => {
  vi.resetAllMocks();
  permissions.isMaster = true;
  permissions.isSenior = false;
  logSelect.mockReturnValue({ order, eq: filterByActor });
  filterByActor.mockReturnValue({ order });
  order.mockReturnValue({ limit });
  profileSelect.mockReturnValue({ in: inProfiles });
});

afterEach(cleanup);

describe('Logs de Auditoria', () => {
  it('consulta os nomes pelo ID da conta sem perder as linhas de autores ausentes', async () => {
    limit.mockResolvedValue({ data: [
      { ...logBase, id: '1', actor_id: 'account-1', action: 'event_updated' },
      { ...logBase, id: '2', actor_id: 'missing-actor', action: 'event_published' },
      { ...logBase, id: '3', actor_id: null, action: 'event_archived' },
      { ...logBase, id: '4', actor_id: 'account-1', action: 'event_reopened' },
    ], error: null });
    inProfiles.mockResolvedValue({ data: [{ user_id: 'account-1', responsible_name: 'Nome do autor' }], error: null });

    renderPage();

    expect(await screen.findAllByText('Nome do autor')).toHaveLength(2);
    expect(screen.getByText('Usuário removido')).toBeInTheDocument();
    expect(screen.getByText('Sistema / Usuário removido')).toBeInTheDocument();
    expect(screen.getByText('event archived')).toBeInTheDocument();
    expect(logSelect).toHaveBeenCalledWith('id, actor_id, action, resource_type, resource_id, created_at, previous_value, new_value, reason');
    expect(order).toHaveBeenCalledWith('created_at', { ascending: false });
    expect(limit).toHaveBeenCalledWith(100);
    expect(inProfiles).toHaveBeenCalledWith('user_id', ['account-1', 'missing-actor']);
    expect(filterByActor).not.toHaveBeenCalled();
  });

  it('não consulta o histórico para quem não é Master nem Sênior', () => {
    permissions.isMaster = false;
    renderPage();
    expect(logSelect).not.toHaveBeenCalled();
  });

  it('mostra ao Sênior mudanças feitas por outros autores e os valores antes e depois', async () => {
    permissions.isMaster = false;
    permissions.isSenior = true;
    limit.mockResolvedValue({ data: [{ ...logBase, id: '1', actor_id: 'outra-conta', action: 'account_assign_role', previous_value: { profile: 'comercial' }, new_value: { profile: 'financeiro' } }], error: null });
    inProfiles.mockResolvedValue({ data: null, error: { message: 'Consulta indisponível' } });

    renderPage();

    expect(await screen.findByText('Nome indisponível')).toBeInTheDocument();
    expect(screen.getByText('Perfil alterado')).toBeInTheDocument();
    expect(screen.getByText(/"comercial"/)).toBeInTheDocument();
    expect(screen.getByText(/"financeiro"/)).toBeInTheDocument();
    expect(filterByActor).not.toHaveBeenCalled();
  });

  it('exibe o motivo da recusa junto ao autor, à conta afetada e aos valores da auditoria', async () => {
    limit.mockResolvedValue({ data: [{
      ...logBase, id: 'recusa-1', actor_id: 'curadoria-1', action: 'cadastro recusado', resource_type: 'users', resource_id: 'conta-afetada',
      previous_value: { access_state: 'pending' }, new_value: { access_state: 'inactive' }, reason: 'Dados do cadastro inconsistentes.',
    }], error: null });
    inProfiles.mockResolvedValue({ data: [{ user_id: 'curadoria-1', responsible_name: 'Equipe de Curadoria' }], error: null });

    renderPage();

    expect(await screen.findByText('Cadastro recusado')).toBeInTheDocument();
    expect(screen.getByText('Equipe de Curadoria')).toBeInTheDocument();
    expect(screen.getByText('conta-afetada')).toBeInTheDocument();
    expect(screen.getByText(/"pending"/)).toBeInTheDocument();
    expect(screen.getByText(/"inactive"/)).toBeInTheDocument();
    expect(screen.getByText('Dados do cadastro inconsistentes.')).toBeInTheDocument();
    expect(screen.getByText(new Date(logBase.created_at).toLocaleString('pt-BR'))).toBeInTheDocument();
  });

  it('não consulta perfis quando os registros não têm autor identificado', async () => {
    limit.mockResolvedValue({ data: [{ ...logBase, id: '1', actor_id: null, action: 'event_archived' }], error: null });

    renderPage();

    expect(await screen.findByText('Sistema / Usuário removido')).toBeInTheDocument();
    expect(profileSelect).not.toHaveBeenCalled();
  });
});
