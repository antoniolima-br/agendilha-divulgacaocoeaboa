import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { FormProvider, useForm } from "react-hook-form";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LocationStep } from "./LocationStep";

const LOCAL = {
  id: "local-1",
  nome: "Quiosque da Praia",
  endereco: "Praia da Bica",
  numero: "10",
  bairro: "Jardim Guanabara",
  cep: "21931-570",
  complemento: null,
  tipo: "quiosque",
  contato: "21999998888",
};

vi.mock("@/components/estabelecimentos/EstabelecimentoAutocomplete", () => ({
  EstabelecimentoAutocomplete: ({ value, onChange, onSelect }: any) => (
    <div>
      <input
        aria-label="Local autocomplete"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      <button type="button" onClick={() => { onChange(LOCAL.nome); onSelect(LOCAL); }}>
        Selecionar local
      </button>
    </div>
  ),
}));

vi.mock("@/components/estabelecimentos/NovoEstabelecimentoDialog", () => ({
  NovoEstabelecimentoDialog: () => null,
}));

function Harness() {
  const [visible, setVisible] = useState(true);
  const form = useForm({
    defaultValues: {
      locationName: "",
      localTipo: "",
      addressNeighborhood: "",
      eventAddress: "",
      locationCep: "",
      locationContact: "",
      locationType: "commercial",
      estabelecimentoId: "",
    },
  });
  return (
    <FormProvider {...form}>
      {visible && <LocationStep form={form as any} />}
      <button type="button" onClick={() => setVisible((current) => !current)}>
        Alternar etapa
      </button>
      <output data-testid="location-values">{JSON.stringify(form.watch())}</output>
    </FormProvider>
  );
}

vi.mock("@/data/knownLocations", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/data/knownLocations")>();
  return {
    ...original,
    useKnownLocations: () => ({
      data: [{ id: "praia", name: "Praia da Guanabara", neighborhood: "Freguesia", latitude: null, longitude: null }],
      isError: false,
    }),
  };
});

describe("LocationStep autocomplete", () => {
  beforeEach(() => vi.clearAllMocks());

  it("preenche e protege o bairro do dicionário até o nome do local mudar", () => {
    render(<Harness />);
    const name = screen.getByLabelText("Local autocomplete");
    fireEvent.change(name, { target: { value: "  PRAIA   DA GUANABARA  " } });

    const neighborhood = screen.getByLabelText("Bairro do local");
    expect(neighborhood).toHaveValue("Freguesia");
    expect(neighborhood).toHaveAttribute("readonly");
    expect(screen.getByText(/Bairro preenchido pelo dicionário/)).toBeVisible();
    expect(JSON.parse(screen.getByTestId("location-values").textContent || "{}").addressNeighborhood).toBe("Freguesia");

    fireEvent.change(name, { target: { value: "Outro local" } });
    expect(screen.getByPlaceholderText("Ex.: Jardim Guanabara")).not.toHaveAttribute("readonly");
    expect(JSON.parse(screen.getByTestId("location-values").textContent || "{}").addressNeighborhood).toBe("");
  });

  it("preenche o local e preserva os valores ao avançar e voltar", () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole("button", { name: "Selecionar local" }));

    let values = JSON.parse(screen.getByTestId("location-values").textContent || "{}");
    expect(values).toMatchObject({
      locationName: "Quiosque da Praia",
      estabelecimentoId: "local-1",
      eventAddress: "Praia da Bica, 10, Jardim Guanabara",
      addressNeighborhood: "Jardim Guanabara",
      localTipo: "quiosque",
      locationContact: "(21) 99999-8888",
      locationCep: "21931-570",
    });

    fireEvent.click(screen.getByRole("button", { name: "Alternar etapa" }));
    fireEvent.click(screen.getByRole("button", { name: "Alternar etapa" }));

    expect(screen.getByLabelText("Local autocomplete")).toHaveValue("Quiosque da Praia");
    values = JSON.parse(screen.getByTestId("location-values").textContent || "{}");
    expect(values.estabelecimentoId).toBe("local-1");
  });
});