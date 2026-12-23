import { Link } from "react-router-dom";
import { ArrowRight, CalendarCheck, ClipboardList, Megaphone, Settings2, Shield, Wallet, Users } from "lucide-react";
import { useAdminAreaAccess } from "@/hooks/useAdminAreaAccess";
import { adminAreaForPath } from "@/routes/adminAccess";
import { ROUTES } from "@/routes/config";
import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { LoadingState } from "@/components/ui/LoadingState";

const areaCards = [
  { title: "Curadoria", description: "Gerencie eventos e publicações.", to: ROUTES.ADMIN_EVENTS, icon: CalendarCheck },
  { title: "Financeiro", description: "Concilie créditos e pagamentos.", to: ROUTES.FINANCEIRO_CONCILIACAO_CREDITOS, icon: Wallet },
  { title: "Marketing", description: "Gerencie a base e os disparos.", to: ROUTES.MARKETING_DISPATCH, icon: Megaphone },
  { title: "Comercial", description: "Acompanhe a gestão de divulgadores.", to: ROUTES.COMERCIAL_DIVULGADORES, icon: Users },
  { title: "Governança", description: "Consulte indicadores e relatórios.", to: ROUTES.MASTER_DASHBOARD, icon: Shield },
  { title: "Configurações técnicas", description: "Gerencie as configurações do sistema.", to: ROUTES.ADMIN_CONFIGURACOES, icon: Settings2 },
];

export default function AdminHome() {
  const access = useAdminAreaAccess();
  if (access.isPending) return <LoadingState message="Verificando acesso…" />;
  const areas = access.isError ? [] : access.data ?? [];
  if (!areas.length) return <PageContainer><section role="alert"><SectionHeader title="Acesso negado" subtitle="Sua conta não tem acesso ao painel administrativo." /></section></PageContainer>;

  const cards = areaCards.filter(({ to }) => {
    const area = adminAreaForPath(to);
    return area !== undefined && areas.includes(area);
  });
  if (areas.includes("usuarios") && (areas.includes("governanca") || areas.includes("curadoria"))) {
    cards.unshift({ title: "Cadastros pendentes", description: "Abra a aba Cadastrados na Central de Usuários para revisar pendências.", to: `${ROUTES.ADMIN_USERS}?tab=registered&pending=1`, icon: ClipboardList });
  }

  return <PageContainer className="space-y-6">
    <SectionHeader title="Painel inicial" subtitle="Acesse as ferramentas disponíveis para seu perfil." />
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {cards.map(({ title, description, to, icon: Icon }) => <Link key={to} to={to} className="group block rounded-xl border bg-card p-5 text-card-foreground transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="mb-4 flex items-center justify-between"><span className="rounded-lg bg-primary/10 p-2 text-primary"><Icon className="h-5 w-5" aria-hidden="true" /></span><ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary" aria-hidden="true" /></div>
        <h2 className="font-semibold">{title}</h2><p className="mt-1 text-sm text-muted-foreground">{description}</p>
      </Link>)}
    </div>
  </PageContainer>;
}
