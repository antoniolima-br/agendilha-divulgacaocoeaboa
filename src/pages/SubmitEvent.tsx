import { useState } from "react";
import SubmissionForm from "@/components/SubmissionForm";
import { useProfile } from "@/hooks/useProfile";
import { LoadingState } from "@/components/ui/LoadingState";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Megaphone, ExternalLink, ShieldCheck } from "lucide-react";
import "./SubmitEvent.css";

/**
 * Gate para divulgar evento.
 * Disponível para qualquer usuário logado sem restrição de perfil.
 */
const SubmitEvent = () => {
  const { loaded } = useProfile();
  const [adModalOpen, setAdModalOpen] = useState(false);

  if (!loaded) return <LoadingState />;

  return (
    <div className="submit-event-surface min-h-screen bg-background pb-12">
      <div className="mx-auto w-full px-2 pt-4 sm:px-4 sm:pt-8">
        <div className="max-w-4xl mx-auto space-y-6">
          
          {/* Espaço de Publicidade (Carrossel / Banner) */}
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => setAdModalOpen(true)}
            className="w-full rounded-xl border border-input bg-gradient-to-r from-primary/15 via-primary/10 to-transparent p-3 text-left text-foreground transition-colors hover:bg-primary/5 sm:p-4"
          >
            <span className="mb-2 inline-block rounded-full bg-primary/10 px-2 py-0.5 text-xs font-bold uppercase tracking-wide">Patrocinado</span>
            <span className="flex items-start gap-3 sm:items-center">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/10 sm:h-12 sm:w-12">
                <Megaphone aria-hidden="true" className="h-5 w-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-bold">Destaque sua marca ou evento aqui!</span>
                <span className="block text-sm">Clique e conheça o carrossel de anúncios premium rotativos.</span>
              </span>
              <ExternalLink aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 sm:mt-0" />
            </span>
          </button>

          <Dialog open={adModalOpen} onOpenChange={setAdModalOpen}>
            <DialogContent className="submit-event-surface">
              <DialogHeader>
                <DialogTitle>Espaço de Publicidade e Mídia Kit</DialogTitle>
                <DialogDescription>
                  Maximize seu alcance oferecendo anúncios impactantes dentro da nossa plataforma.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 pt-2">
                <div className="bg-muted/50 p-4 rounded-lg">
                  <h4 className="font-bold text-sm mb-1">Carrossel de Anúncios Rotativo</h4>
                  <p className="text-sm text-muted-foreground">Sua marca exibida diretamente no formulário visual para o púbico alvo que navega todos os dias na agenda.</p>
                </div>
                <div className="bg-muted/50 p-4 rounded-lg">
                  <h4 className="font-bold text-sm mb-1">Destaques Premium</h4>
                  <p className="text-sm text-muted-foreground">Coloque seu conteúdo no topo do mural, se tornando prioridade ao longo de todo o mapa de eventos.</p>
                </div>
                <Button className="w-full" onClick={() => setAdModalOpen(false)}>Falar com a Curadoria (WhatsApp)</Button>
              </div>
            </DialogContent>
          </Dialog>

          <SubmissionForm />
          
          {/* Seção de anúncios gratuitos de eventos */}
          <div className="mt-8 border-t pt-8">
            <h3 className="font-bold text-lg mb-4 flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-700" aria-hidden="true" />
              Anúncios Gratuitos e Pré-cadastro Inteligente
            </h3>
            <p className="text-sm text-muted-foreground">
              A Plataforma permite a inclusão em seção de anúncios gratuitos de eventos. Qualquer usuário logado pode sugerir, pela ferramenta de autocomplete global nos campos acima, atrativos ou contatos vindos da base existente. Caso o item não exista, nossa ferramenta permite abrir facilmente a opção do seu pré-cadastro atrelado à criação do evento. 
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SubmitEvent;
