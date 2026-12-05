-- Cadastra e exibe os quatro pacotes iniciais de créditos
-- Aplicada no Lovable Cloud pela extensão, com autorização do usuário.
-- Registrada por GeckoAI em 2026-12-05T15:11:12.996Z

INSERT INTO public.credit_packages (id, name, price_cents, bonus_percent, is_active, validity_days)
SELECT seed.id::uuid, seed.name, seed.price_cents, 10, true, NULL
FROM (VALUES
  ('1c15dd87-376e-4a79-8f34-96abffac6201', 'Pacote Inicial', 5000),
  ('1c15dd87-376e-4a79-8f34-96abffac6202', 'Pacote Essencial', 10000),
  ('1c15dd87-376e-4a79-8f34-96abffac6203', 'Pacote Profissional', 20000),
  ('1c15dd87-376e-4a79-8f34-96abffac6204', 'Pacote Premium', 50000)
) AS seed(id, name, price_cents)
WHERE NOT EXISTS (
  SELECT 1 FROM public.credit_packages AS existing
  WHERE lower(btrim(existing.name)) = lower(seed.name)
)
ON CONFLICT (id) DO NOTHING;
