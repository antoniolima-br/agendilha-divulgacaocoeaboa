import { useCallback, useEffect, useState } from "react";
import { handleError } from "@/lib/error-handler";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { Navigate, Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { User, RefreshCcw, ArrowLeft } from "lucide-react";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import { useAppPermissions } from "@/hooks/useAppPermissions";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { LoadingState } from "@/components/ui/LoadingState";
import type { Tables } from "@/integrations/supabase/types";
import { ROUTES } from "@/routes/config";
import { accountActivityLabel } from "@/components/admin/users/centralAccounts";

type AuditLog = Pick<Tables<'audit_logs'>, 'id' | 'action' | 'resource_type' | 'resource_id' | 'created_at' | 'previous_value' | 'new_value'> & {
  actor_name: string;
  reason?: string | null;
};

export default function AdminAuditLogs() {
  const { user } = useAuth();
  const { isMaster, isSenior, loading: permsLoading } = useAppPermissions();
  const canReadAudit = isMaster || isSenior;
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchLogs = useCallback(async () => {
    if (!user || !canReadAudit) return;
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('id, actor_id, action, resource_type, resource_id, created_at, previous_value, new_value, reason')
        .order('created_at', { ascending: false })
        .limit(100);

      if (error) throw error;
      const actorIds = [...new Set(data.flatMap(({ actor_id }) => actor_id ? [actor_id] : []))];
      const actorNames = new Map<string, string | null>();
      let namesUnavailable = false;

      if (actorIds.length > 0) {
        try {
          const { data: profiles, error: profilesError } = await supabase
            .from('profiles')
            .select('user_id, responsible_name')
            .in('user_id', actorIds);

          if (profilesError) throw profilesError;
          for (const profile of profiles ?? []) {
            actorNames.set(profile.user_id, profile.responsible_name?.trim() || null);
          }
        } catch (profilesError) {
          namesUnavailable = true;
          handleError(profilesError, { context: 'AdminAuditLogs.fetchActorNames', silent: true });
        }
      }

      setLogs(data.map(log => ({
        ...log,
        actor_name: log.actor_id === null
          ? 'Sistema / Usuário removido'
          : namesUnavailable || actorNames.has(log.actor_id)
            ? actorNames.get(log.actor_id) || 'Nome indisponível'
            : 'Usuário removido',
      })));
    } catch (error) {
      handleError(error, { context: "AdminAuditLogs.fetch", fallback: "Não deu pra carregar o histórico. Tenta de novo." });
    } finally {
      setLoading(false);
    }
  }, [user, canReadAudit]);

  useEffect(() => {
    void fetchLogs();
  }, [fetchLogs]);

  if (permsLoading) return <LoadingState fullPage message="Verificando permissões..." />;
  if (!canReadAudit) return <Navigate to="/" replace />;

  return (
    <div className="pb-16 animate-fade-in">
      <div className="container max-w-6xl mx-auto px-4 space-y-8">
        <SectionHeader
          title="Logs de Auditoria"
          subtitle="Rastreabilidade completa de ações administrativas"
          rightElement={
            <>
              <Button asChild variant="ghost" size="sm" className="gap-2">
                <Link to={ROUTES.ADMIN_USERS}>
                  <ArrowLeft className="h-4 w-4" />
                  Central de Usuários
                </Link>
              </Button>
              <Button onClick={fetchLogs} disabled={loading} variant="outline" size="sm" className="gap-2">
                <RefreshCcw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                Atualizar
              </Button>
            </>
          }
        />

        <Card className="border-border shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted/50">
                <TableRow>
                  <TableHead className="font-bold text-[10px] uppercase tracking-wider">Data/Hora</TableHead>
                  <TableHead className="font-bold text-[10px] uppercase tracking-wider">Autor</TableHead>
                  <TableHead className="font-bold text-[10px] uppercase tracking-wider">Ação</TableHead>
                  <TableHead className="font-bold text-[10px] uppercase tracking-wider">Recurso</TableHead>
                  <TableHead className="font-bold text-[10px] uppercase tracking-wider">ID do Recurso</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-32 text-center">
                      <LoadingState message="Carregando logs..." />
                    </TableCell>
                  </TableRow>
                ) : logs.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="h-32 text-center text-muted-foreground">
                      Nenhum log encontrado.
                    </TableCell>
                  </TableRow>
                ) : (
                  logs.map((log) => (
                    <TableRow key={log.id} className="hover:bg-muted/5">
                      <TableCell className="text-xs font-mono text-muted-foreground">
                        {log.created_at ? new Date(log.created_at).toLocaleString('pt-BR') : '—'}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <User className="h-3 w-3 text-primary" />
                          <span className="text-sm font-medium">{log.actor_name}</span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="text-[10px] font-bold uppercase">
                          {accountActivityLabel(log.action)}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-sm font-medium text-muted-foreground">
                        {log.resource_type}
                      </TableCell>
                      <TableCell className="text-[10px] font-mono text-muted-foreground">
                        {log.resource_id}
                        {(log.previous_value != null || log.new_value != null) && (
                          <details className="mt-1 text-xs">
                            <summary className="cursor-pointer font-sans font-medium text-primary">Ver antes e depois</summary>
                            <div className="mt-2 min-w-44 space-y-2">
                              <div><strong>Antes</strong><pre className="whitespace-pre-wrap break-all">{log.previous_value == null ? '—' : JSON.stringify(log.previous_value, null, 2)}</pre></div>
                              <div><strong>Depois</strong><pre className="whitespace-pre-wrap break-all">{log.new_value == null ? '—' : JSON.stringify(log.new_value, null, 2)}</pre></div>
                              {log.action === 'cadastro recusado' && log.reason && <div><strong>Motivo</strong><p className="whitespace-pre-wrap break-words font-sans">{log.reason}</p></div>}
                            </div>
                          </details>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        </Card>
      </div>
    </div>
  );
}
