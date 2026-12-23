import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { ROUTES } from "@/routes/config";
import type { AdminArea } from "@/routes/adminAccess";
import AdminHome from "./AdminHome";

const access = vi.hoisted(() => ({ data: [] as AdminArea[], isPending: false, isError: false }));
vi.mock("@/hooks/useAdminAreaAccess", () => ({ useAdminAreaAccess: () => access }));

const common: AdminArea[] = ["comercial", "curadoria", "financeiro", "marketing", "governanca", "usuarios"];
const pending = "Cadastros pendentes";
const technical = "Configurações técnicas";
const leadership = [pending, "Curadoria", "Financeiro", "Marketing", "Comercial", "Governança"];

const cases: [string, AdminArea[], string[]][] = [
  ["Master", [...common, "tecnica"], [...leadership, technical]],
  ["Sênior", common, leadership],
  ["Admin Curadoria", ["curadoria", "usuarios"], [pending, "Curadoria"]],
  ["Admin Financeiro", ["financeiro", "usuarios"], ["Financeiro"]],
  ["Admin MKT", ["marketing", "usuarios"], ["Marketing"]],
  ["Admin Comercial", ["comercial"], ["Comercial"]],
];

describe("Painel inicial administrativo", () => {
  it.each(cases)("mostra apenas os cards de %s", (_profile, areas, expected) => {
    access.data = areas;
    const { container } = render(<MemoryRouter><AdminHome /></MemoryRouter>);
    expect(screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent)).toEqual(expected);
    if (expected.includes(pending)) {
      expect(screen.getByRole("link", { name: /cadastros pendentes/i })).toHaveAttribute("href", `${ROUTES.ADMIN_USERS}?tab=registered&pending=1`);
    }
    expect(container.querySelectorAll("a")).toHaveLength(expected.length);
  });

  it("nega o painel a quem não tem área administrativa", () => {
    access.data = [];
    render(<MemoryRouter><AdminHome /></MemoryRouter>);
    expect(screen.getByRole("alert")).toHaveTextContent("Acesso negado");
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it("não exibe cards se a consulta de permissões falhar, mesmo com dados em cache", () => {
    access.data = [...common, "tecnica"];
    access.isError = true;
    try {
      render(<MemoryRouter><AdminHome /></MemoryRouter>);
      expect(screen.getByRole("alert")).toHaveTextContent("Acesso negado");
      expect(screen.queryByRole("link")).not.toBeInTheDocument();
    } finally {
      access.isError = false;
    }
  });
});
