import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { DestaqueModal } from './DestaqueModal';
import React from 'react';

const catalogo = vi.hoisted(() => [
  { id: 'simples-1', name: 'Simples – 1 dia', price_cents: 1500, duration_days: 1 },
  { id: 'simples-3', name: 'Simples – 3 dias', price_cents: 4000, duration_days: 3 },
  { id: 'plus-5', name: 'Simples + Plus – 5 dias', price_cents: 7000, duration_days: 5 },
  { id: 'master-5', name: 'Combo Master – 5 dias', price_cents: 13000, duration_days: 5 },
  { id: 'master-10', name: 'Combo Master – 10 dias', price_cents: 24000, duration_days: 10 },
  { id: 'master-15', name: 'Combo Master – 15 dias', price_cents: 33000, duration_days: 15 },
  { id: 'master-30', name: 'Combo Master – 30 dias', price_cents: 59000, duration_days: 30 },
]);

vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }));

vi.mock('@/data/useHighlightPackages', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/useHighlightPackages')>()),
  useHighlightPackages: () => ({ data: catalogo, isLoading: false }),
}));

vi.mock('@/data/useAppSettings', () => ({
  useAppSettings: () => ({
    data: {
      destaque_evento_titulo: 'Destacar minha festa',
      destaque_cta: 'Enviar mensagem'
    }
  }),
  settingOr: (d: any, k: string) => d?.[k],
  SETTING_KEYS: {
    destaqueEventoTitulo: 'destaque_evento_titulo',
    destaqueCta: 'destaque_cta'
  }
}));

describe('DestaqueModal', () => {
  it('deve exibir os planos ativos e o texto customizado perfeitamente', () => {
    render(<DestaqueModal open={true} onOpenChange={() => {}} />);
    expect(screen.getByText('Destacar minha festa')).toBeInTheDocument();
    expect(screen.getByText('Enviar mensagem')).toBeInTheDocument();
    for (const [i, pacote] of catalogo.entries()) {
      const card = screen.getByRole('button', { name: (name) => name.startsWith(pacote.name) });
      expect(within(card).getByText(['R$ 15,00', 'R$ 40,00', 'R$ 70,00', 'R$ 130,00', 'R$ 240,00', 'R$ 330,00', 'R$ 590,00'][i])).toBeInTheDocument();
      expect(within(card).getByText(['· 1 dia', '· 3 dias', '· 5 dias', '· 5 dias', '· 10 dias', '· 15 dias', '· 30 dias'][i])).toBeInTheDocument();
    }
  });

  it('envia o nome, o preço e o prazo da opção selecionada na solicitação', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      render(<DestaqueModal open={true} onOpenChange={() => {}} />);
      fireEvent.click(screen.getByRole('button', { name: /Combo Master – 30 dias/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Enviar mensagem' }));
      const url = new URL(open.mock.calls[0][0] as string);
      expect(url.searchParams.get('text')).toMatch(/Combo Master – 30 dias — R\$\s590,00 · 30 dias/);
    } finally {
      open.mockRestore();
    }
  });
});
