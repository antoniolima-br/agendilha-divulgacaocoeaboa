import React, { useState, useEffect } from "react";
import Header from "@/components/Header";
import { SidebarMenu } from "@/components/SidebarMenu";
import { AppErrorBoundary } from "@/components/AppErrorBoundary";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuth } from "@/contexts/AuthContext";
import { useAppPermissions } from "@/hooks/usePermissions";
import { useDivulgadorManagementAccess } from "@/hooks/useAppPermissions";
import { cn } from "@/lib/utils";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { useLocation } from "react-router-dom";
import { SiteFooter } from "@/components/layout/SiteFooter";
import { FreeAdsFooter } from "@/components/anuncios/FreeAdsFooter";
import { FreeAdsCarousel } from "@/components/anuncios/FreeAdsCarousel";
import { PwaInstallNotice } from "@/components/pwa/PwaInstallNotice";

interface AppShellProps {
  children: React.ReactNode;
  showSidebar?: boolean;
  maxWidth?: "sm" | "md" | "lg" | "xl" | "full";
}

export function SeniorReadOnlyNotice() {
  return (
    <div role="status" className="mb-4 rounded-lg border border-border bg-muted/50 px-4 py-3 text-sm text-foreground">
      <strong className="block">Administrador Sênior · Somente leitura</strong>
      Seu perfil permite visualizar, mas não alterar configurações do sistema.
    </div>
  );
}

export function AppShell({ 
  children, 
  showSidebar = false,
  maxWidth = "lg" 
}: AppShellProps) {
  const isMobile = useIsMobile();
  const { user } = useAuth();
  const { isAdmin, isMaster, isSenior, isPromoter } = useAppPermissions();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const location = useLocation();

  const divulgadorAccess = useDivulgadorManagementAccess();
  const canManageDivulgadores = divulgadorAccess.data === true && !divulgadorAccess.isError;
  const effectiveShowSidebar = showSidebar || isAdmin || isMaster || isSenior || isPromoter || canManageDivulgadores;
  
  // Close mobile menu when route changes
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const maxWidthClasses = {
    sm: "max-w-3xl",
    md: "max-w-5xl",
    lg: "max-w-7xl",
    xl: "max-w-[1400px]",
    full: "max-w-none"
  };

  return (
    <div className="flex min-h-screen bg-background text-foreground selection:bg-primary/10 overflow-x-hidden relative">
      {/* Sidebar for Desktop */}
      {effectiveShowSidebar && !isMobile && user && (
        <aside className="w-72 fixed inset-y-0 left-0 z-40 border-r border-border bg-sidebar shadow-sm">
          <SidebarMenu />
        </aside>
      )}

      {/* Main Container */}
      <div className={cn(
        "flex-1 flex flex-col min-w-0 transition-all duration-300 w-full",
        effectiveShowSidebar && !isMobile && user ? "md:pl-72" : "pl-0"
      )}>
        {/* Unified Header */}
        <Header onMobileMenuToggle={() => setMobileMenuOpen(true)} />

        {/* Page Content */}
        <main className={cn(
          "flex-1 w-full mx-auto p-4 md:p-8 overflow-x-hidden",
          maxWidthClasses[maxWidth]
        )}>
          <AppErrorBoundary context="AppShellContent">
            {children}
          </AppErrorBoundary>
        </main>

        {/* Anúncios gratuitos (acima do rodapé) */}
        <FreeAdsCarousel />
        <FreeAdsFooter />

        {/* Footer */}
        <SiteFooter variant="muted" className="mt-auto" />
      </div>

      {/* Mobile Menu Drawer */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent side="left" className="p-0 w-[280px] sm:w-80 bg-sidebar border-r border-border">
          <SidebarMenu onClose={() => setMobileMenuOpen(false)} />
        </SheetContent>
      </Sheet>

      <PwaInstallNotice />
    </div>
  );
}
