import { Link, useNavigate } from "react-router-dom";
import { LogOut, User as UserIcon, Users, Settings, Crown, KeyRound, ListChecks } from "lucide-react";
import { useAdminAreaAccess } from "@/hooks/useAdminAreaAccess";
import { ROUTES } from "@/routes/config";
 import { cn } from "@/lib/utils";
import { useAuth } from "@/contexts/AuthContext";
import { useUserBadge } from "@/hooks/useUserBadge";
import { useAccountRoleLabel } from "@/hooks/useAccountRoleLabel";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";

interface Props {
   variant?: "desktop" | "mobile";
   onNavigate?: () => void;
   hideContext?: boolean;
}

 export function HeaderUserMenu({ variant = "desktop", onNavigate, hideContext }: Props) {
  const { user, signOut } = useAuth();
  const { name, initials, status, loaded } = useUserBadge();
  const roleLabel = useAccountRoleLabel();
  const access = useAdminAreaAccess();
  const areas = access.isError ? [] : access.data ?? [];
  const canDeleteUsers = areas.includes("usuarios") && areas.includes("governanca") && !areas.includes("tecnica");
  const navigate = useNavigate();

   const { pathname } = window.location;
   const isAgenda = pathname === "/agenda";
 
   if (!user) {
     return (
       <div className={variant === "mobile" ? "flex flex-col gap-2.5" : "flex items-center gap-2"}>
          {variant === "mobile" && !isAgenda && (
            <Link to="/agenda" onClick={onNavigate}>
              <Button
                size="lg"
                variant="outline"
                className="w-full rounded-full border-foreground/15 bg-transparent text-foreground hover:bg-foreground/5 font-medium"
              >
                Ver agenda
              </Button>
            </Link>
          )}
         <Link to="/auth" onClick={onNavigate}>
           <Button
             size="sm"
             variant="ghost"
             className={cn(
               "rounded-full transition-all duration-300",
               variant === "mobile" ? "w-full h-12 bg-muted/50 justify-start px-6 gap-3" : "h-10 px-4 hover:bg-primary/10 text-muted-foreground hover:text-primary"
             )}
             title="Entrar ou Cadastrar"
           >
             <UserIcon className="h-4 w-4" />
             <span className="text-sm font-bold">Entrar</span>
           </Button>
         </Link>
       </div>
     );
   }

  const handleLogout = async () => {
    await signOut();
    onNavigate?.();
    navigate("/");
  };

  if (variant === "mobile") {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3 p-3 rounded-2xl glass">
          <div className="h-10 w-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-display text-sm font-medium">
            {initials}
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-display text-sm font-medium text-foreground truncate">
              {loaded ? name : "Carregando..."}
            </div>
            {roleLabel && (
              <p className="mt-0.5 text-[11px] font-normal leading-tight text-muted-foreground">{roleLabel}</p>
            )}
          </div>
        </div>
         <Link to="/agenda" onClick={onNavigate}>
          <Button size="lg" className="w-full rounded-full bg-primary text-primary-foreground hover:bg-primary/90">
            Ver agenda
          </Button>
        </Link>
         <Button
          size="lg"
          variant="outline"
          className="w-full rounded-full bg-white/70"
          onClick={handleLogout}
        >
          <LogOut className="h-4 w-4 mr-1.5" />
          Sair da Conta
        </Button>
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button aria-label={roleLabel ? `Menu da conta: ${roleLabel}` : "Menu da conta"} className="flex flex-col items-center gap-0.5 px-2 py-1 rounded-xl hover:bg-white/50 transition-colors">
          <div className="flex items-center gap-2.5">
            <div className="h-8 w-8 shrink-0 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-display text-xs font-medium">
              {initials}
            </div>
            {!hideContext && (
              <span className="font-display text-[13px] font-medium text-foreground max-w-[140px] truncate">
                {loaded ? name.split(" ")[0] : "..."}
              </span>
            )}
          </div>
          {roleLabel && (
            <span className="max-w-[90px] text-center text-[11px] font-normal leading-tight text-muted-foreground sm:max-w-none">{roleLabel}</span>
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64 rounded-2xl glass border-white/40 shadow-elevated p-2">
        <DropdownMenuLabel className="px-3 py-2.5">
          <div className="flex items-center gap-2.5">
            <div className="h-10 w-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center font-display text-sm font-medium">
              {initials}
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-display text-sm font-medium text-foreground truncate">{name}</div>
              {roleLabel && (
                <p className="mt-0.5 text-[11px] font-normal leading-tight text-muted-foreground">{roleLabel}</p>
              )}
            </div>
          </div>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {canDeleteUsers && (
          <DropdownMenuItem asChild className="rounded-xl cursor-pointer">
            <Link to={ROUTES.ADMIN_USERS} onClick={onNavigate}>
              <Users className="h-4 w-4 mr-2" />
              Gerenciar usuários
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild className="rounded-xl cursor-pointer">
          <Link to="/perfil">
            <UserIcon className="h-4 w-4 mr-2" />
            Meu Perfil
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="rounded-xl cursor-pointer">
          <Link to="/meus-eventos">
            <ListChecks className="h-4 w-4 mr-2" />
            Meus eventos
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem asChild className="rounded-xl cursor-pointer">
          <Link to="/configuracoes">
            <KeyRound className="h-4 w-4 mr-2" />
            Senha e conta
          </Link>
        </DropdownMenuItem>
        {(status === "admin" || status === "master") && (
          <DropdownMenuItem asChild className="rounded-xl cursor-pointer">
            <Link to="/admin/events">
              <Settings className="h-4 w-4 mr-2" />
              Gestão de Eventos
            </Link>
          </DropdownMenuItem>
        )}
        {status === "master" && (
          <DropdownMenuItem asChild className="rounded-xl cursor-pointer">
            <Link to="/master/dashboard">
              <Crown className="h-4 w-4 mr-2" />
              Painel Master
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onClick={handleLogout}
          className="rounded-xl cursor-pointer text-destructive focus:text-destructive"
        >
          <LogOut className="h-4 w-4 mr-2" />
          Sair
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
