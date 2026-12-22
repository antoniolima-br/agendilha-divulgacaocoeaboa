import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LoadingState } from "@/components/ui/LoadingState";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { listValues, marketingRpc, segmentFields, type Contact, type Criteria, type Segment } from "@/data/marketingDispatch";

const pageSize = 50;
const fields = Object.entries(segmentFields) as [keyof Criteria, string][];
const suggestions: Partial<Record<keyof Criteria, string>> = {
  styles: "Ex.: samba, pagode, rock", ages: "Ex.: 18–24, 25–34", interests: "Ex.: shows, feiras, gastronomia",
  frequencies: "Ex.: semanal, mensal, ocasional", sources: "Ex.: home", tags: "Ex.: família, vip",
};

export function VipAudience({ segments, accountId, readOnly = false }: { segments: Segment[]; accountId: string; readOnly?: boolean }) {
  const [editing, setEditing] = useState<Segment>({ id: "", name: "", criteria: {} });
  const [values, setValues] = useState<Partial<Record<keyof Criteria, string>>>({});
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [contact, setContact] = useState<Contact | null>(null);
  const client = useQueryClient();
  const criteria = Object.fromEntries(fields.map(([key]) => [key, listValues(values[key] || "")]).filter(([, terms]) => terms.length)) as Criteria;
  const audience = useQuery({ queryKey: ["marketing", accountId, "audience", criteria], queryFn: () => marketingRpc<{ total: number; email: number; whatsapp: number }>("audience", { criteria }) });
  const contacts = useQuery({ queryKey: ["marketing", accountId, "contacts", criteria, search, offset], queryFn: () => marketingRpc<Contact[]>("contacts", { criteria, search, offset }) });
  function choose(id: string) {
    const selected = segments.find(s => s.id === id);
    setEditing(selected || { id: "", name: "", criteria: {} });
    setValues(Object.fromEntries(fields.map(([key]) => [key, selected?.criteria[key]?.join(", ") || ""])));
    setOffset(0);
  }
  const save = useMutation({
    mutationFn: () => marketingRpc<string>("save_segment", { id: editing.id, name: editing.name, criteria }),
    onSuccess: async (id) => {
      setEditing(current => ({ ...current, id }));
      await client.invalidateQueries({ queryKey: ["marketing", accountId, "workspace"] });
      toast.success("Segmento salvo.");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const saveContact = useMutation({
    mutationFn: (payload: Record<string, unknown>) => marketingRpc("save_contact", payload),
    onSuccess: async () => {
      setContact(null);
      await client.invalidateQueries({ queryKey: ["marketing", accountId] });
      toast.success("Dados de segmentação atualizados.");
    },
    onError: (error: Error) => toast.error(error.message),
  });
  function submitContact(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contact) return;
    const form = new FormData(event.currentTarget);
    saveContact.mutate({ id: contact.id, age: form.get("age"), frequency: form.get("frequency"), styles: listValues(String(form.get("styles"))), tags: listValues(String(form.get("tags"))) });
  }
  return (
    <div className="space-y-5">
      <form onSubmit={e => { e.preventDefault(); if (!readOnly) save.mutate(); }}>
        <Card>
          <CardHeader><CardTitle className="text-lg">Segmentos da Base VIP</CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="vip-segment">Segmento</Label><Select value={editing.id || "new"} onValueChange={choose} disabled={save.isPending}>
                <SelectTrigger id="vip-segment"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="new">Novo segmento</SelectItem>{segments.map(segment => <SelectItem key={segment.id} value={segment.id}>{segment.name}</SelectItem>)}</SelectContent>
              </Select></div>
              <div className="space-y-1.5"><Label htmlFor="vip-name">Nome do segmento</Label><Input id="vip-name" required maxLength={120} value={editing.name} onChange={e => setEditing(current => ({ ...current, name: e.target.value }))} /></div>
            </div>
            <p className="text-sm text-muted-foreground">Separe os valores por vírgula. O contato precisa combinar com pelo menos um valor de cada campo preenchido. Sem filtros, o segmento inclui toda a Base VIP.</p>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{fields.map(([key, label]) => <div className="space-y-1.5" key={key}>
              <Label htmlFor={`vip-${key}`}>{label}</Label><Input id={`vip-${key}`} placeholder={suggestions[key]} value={values[key] || ""} onChange={e => { setValues({ ...values, [key]: e.target.value }); setOffset(0); }} />
            </div>)}</div>
            <div className="flex flex-wrap items-center gap-3">
              {!readOnly && <Button type="submit" disabled={save.isPending || !editing.name.trim()}>{save.isPending ? "Salvando…" : "Salvar segmento"}</Button>}
              {audience.data && <p className="text-sm text-muted-foreground">{audience.data.total} contatos no segmento · {audience.data.email} elegíveis para e-mail · {audience.data.whatsapp} para WhatsApp</p>}
              {audience.isError && <p role="alert" className="text-sm text-destructive">Não foi possível contar os contatos. Confira os filtros.</p>}
            </div>
          </CardContent>
        </Card>
      </form>
      <Card><CardHeader><CardTitle className="text-lg">Contatos da Base VIP</CardTitle></CardHeader><CardContent className="space-y-3">
        <Label htmlFor="vip-search">Buscar nos contatos filtrados</Label><Input id="vip-search" value={search} maxLength={100} onChange={e => { setSearch(e.target.value); setOffset(0); }} placeholder="Nome ou e-mail" />
        {contacts.isPending ? <LoadingState message="Buscando contatos…" /> : contacts.isError ? <p role="alert" className="text-sm text-destructive">Não foi possível carregar os contatos.</p> : contacts.data.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum contato nesta página.</p> : <ul className="divide-y rounded-xl border px-3">{contacts.data.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0"><p className="text-sm font-medium">{row.name || "Sem nome"}</p><p className="break-all text-xs text-muted-foreground">{row.email} · {row.neighborhood || "Bairro não informado"} · {row.source || "Origem não informada"}</p></div>
          <div className="flex flex-wrap items-center gap-2">{row.email_ok && <Badge variant="secondary">E-mail</Badge>}{row.whatsapp_ok && <Badge variant="secondary">WhatsApp</Badge>}{!row.email_ok && !row.whatsapp_ok && <Badge variant="outline">Sem canal elegível</Badge>}{!readOnly && <Button size="sm" variant="outline" onClick={() => setContact(row)}>Editar perfil</Button>}</div>
        </li>)}</ul>}
        {(offset > 0 || contacts.data?.length === pageSize) && <div className="flex gap-2"><Button variant="outline" size="sm" disabled={offset === 0} onClick={() => setOffset(offset - pageSize)}>Anterior</Button><Button variant="outline" size="sm" disabled={contacts.data?.length !== pageSize} onClick={() => setOffset(offset + pageSize)}>Próxima</Button></div>}
      </CardContent></Card>
      <Dialog open={!!contact} onOpenChange={open => { if (!open && !saveContact.isPending) setContact(null); }}>
        <DialogContent><DialogHeader><DialogTitle>Perfil na Base VIP</DialogTitle><DialogDescription>Edite apenas os dados informados pelo contato. O consentimento e os descadastros não são alterados aqui.</DialogDescription></DialogHeader>
          {contact && <form key={contact.id} onSubmit={submitContact} className="space-y-3">
            <Label htmlFor="contact-styles">Estilos musicais (separados por vírgula)</Label><Input id="contact-styles" name="styles" defaultValue={contact.styles.join(", ")} />
            <Label htmlFor="contact-age">Faixa de idade</Label><Input id="contact-age" name="age" maxLength={100} defaultValue={contact.age || ""} placeholder="Ex.: 25–34" />
            <Label htmlFor="contact-frequency">Frequência de participação</Label><Input id="contact-frequency" name="frequency" maxLength={100} defaultValue={contact.frequency || ""} placeholder="Ex.: mensal" />
            <Label htmlFor="contact-tags">Tags personalizadas (separadas por vírgula)</Label><Input id="contact-tags" name="tags" defaultValue={contact.tags.join(", ")} />
            <Button type="submit" disabled={saveContact.isPending}>Salvar perfil</Button>
          </form>}
        </DialogContent>
      </Dialog>
    </div>
  );
}
