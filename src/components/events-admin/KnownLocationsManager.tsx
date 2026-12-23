import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { MapPin } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { knownLocationsKey, useKnownLocations, type KnownLocation } from "@/data/knownLocations";
import { supabase } from "@/integrations/supabase/client";

const emptyDraft = { id: "", name: "", neighborhood: "", latitude: "", longitude: "" };

export function KnownLocationsManager() {
  const { user } = useAuth();
  const access = useQuery({
    queryKey: ["can-manage-known-event-locations", user?.id],
    enabled: !!user?.id,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("can_manage_known_event_locations");
      if (error) throw error;
      return data;
    },
  });
  if (access.data !== true || access.isError) return null;
  return <ManagerDialog key={user?.id} />;
}

function ManagerDialog() {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<typeof emptyDraft | null>(null);
  const [formError, setFormError] = useState("");
  const locations = useKnownLocations(open);
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async ({ id, ...values }: Omit<KnownLocation, "id"> & { id: string }) => {
      const table = supabase.from("known_event_locations");
      const { error } = await (id ? table.update(values).eq("id", id) : table.insert(values)).select("id").single();
      if (error) throw error;
    },
    onSuccess: async () => {
      setDraft(null);
      toast.success("Local salvo no dicionário.");
      await client.invalidateQueries({ queryKey: knownLocationsKey });
    },
    onError: (error: { code?: string }) => setFormError(error.code === "23505"
      ? "Já existe um local com esse nome. Edite o item existente."
      : "Não foi possível salvar o local. Confira os dados e tente de novo."),
  });

  function start(location?: KnownLocation) {
    setFormError("");
    setDraft(location ? {
      ...location,
      latitude: location.latitude?.toString() ?? "",
      longitude: location.longitude?.toString() ?? "",
    } : emptyDraft);
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!save.isPending) { setOpen(next); if (!next) setDraft(null); } }}>
      <DialogTrigger asChild><Button variant="outline"><MapPin className="mr-2 h-4 w-4" />Dicionário de locais</Button></DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Dicionário de locais</DialogTitle>
          <DialogDescription>Locais da Ilha do Governador usados para preencher o bairro no cadastro de eventos. As mudanças valem para novos cadastros.</DialogDescription>
        </DialogHeader>
        {draft ? (
          <form className="space-y-3" onSubmit={(event) => {
            event.preventDefault();
            setFormError("");
            const name = draft.name.trim().normalize("NFC");
            const neighborhood = draft.neighborhood.trim();
            const parse = (value: string) => /^[-+]?\d+(?:[.,]\d+)?$/.test(value.trim()) ? Number(value.replace(",", ".")) : NaN;
            const latitude = parse(draft.latitude);
            const longitude = parse(draft.longitude);
            if (name.length < 2 || neighborhood.length < 2) return setFormError("Informe o nome do local e o bairro.");
            if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
              return setFormError("Informe a latitude e a longitude em graus decimais, com ponto ou vírgula.");
            }
            save.mutate({ id: draft.id, name, neighborhood, latitude, longitude });
          }}>
            {[{ key: "name", label: "Nome do local", max: 120 }, { key: "neighborhood", label: "Bairro", max: 100 },
              { key: "latitude", label: "Latitude", max: 25 }, { key: "longitude", label: "Longitude", max: 25 }].map(({ key, label, max }) => {
              const field = key as "name" | "neighborhood" | "latitude" | "longitude";
              return <div key={field} className="space-y-1"><Label htmlFor={`known-location-${field}`}>{label}</Label>
                <Input id={`known-location-${field}`} required maxLength={max} value={draft[field]} disabled={save.isPending}
                  onChange={(event) => setDraft({ ...draft, [field]: event.target.value })} /></div>;
            })}
            {formError && <p role="alert" className="text-sm text-destructive">{formError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" disabled={save.isPending} onClick={() => setDraft(null)}>Cancelar</Button>
              <Button type="submit" disabled={save.isPending}>{save.isPending ? "Salvando…" : "Salvar local"}</Button>
            </div>
          </form>
        ) : (
          <div className="space-y-3">
            <Button type="button" onClick={() => start()}>Adicionar local</Button>
            {locations.isLoading ? <p>Carregando locais…</p> : locations.isError ? <p role="alert">Não foi possível carregar os locais.</p>
              : !locations.data?.length ? <p>Nenhum local cadastrado.</p> : (
                <ul className="space-y-2">{locations.data.map((location) => (
                  <li key={location.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <div className="min-w-0 break-words"><p className="font-medium">{location.name}</p>
                      <p className="text-sm text-muted-foreground">{location.neighborhood}</p>
                      <p className="text-xs text-muted-foreground">{location.latitude == null || location.longitude == null ? "Coordenadas a confirmar" : `${location.latitude}, ${location.longitude}`}</p>
                    </div>
                    <Button type="button" variant="outline" size="sm" aria-label={`Editar ${location.name}`} onClick={() => start(location)}>Editar</Button>
                  </li>
                ))}</ul>
              )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
