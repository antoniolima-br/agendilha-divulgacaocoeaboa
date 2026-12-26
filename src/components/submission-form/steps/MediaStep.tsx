import { UseFormReturn } from "react-hook-form";
import { Image as ImageIcon, Sparkles, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FileUpload } from "../FormFields";
import { Badge } from "@/components/ui/badge";
import { format } from "date-fns";
import { lazy, Suspense } from "react";
import { PhotoGallery } from "@/components/media/PhotoGallery";
import { useAuth } from "@/contexts/AuthContext";

// Lazy load heavy component
const AIFlyerGenerator = lazy(() => import("../../AIFlyerGenerator").then(m => ({ default: m.AIFlyerGenerator })));

interface MediaStepProps {
  form: UseFormReturn<any>;
  imageSource: "upload" | "ai" | null;
  setImageSource: (val: "upload" | "ai") => void;
  eventImage: File | string | null;
  setEventImage: (val: File | string | null) => void;
}

export function MediaStep({ form, imageSource, setImageSource, eventImage, setEventImage }: MediaStepProps) {
  const { user } = useAuth();
  const fotos: string[] = form.watch("fotos") || [];
  return (
    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="space-y-2">
        <h2 className="text-xl font-bold text-primary flex flex-wrap items-center gap-2">
          <ImageIcon className="h-5 w-5 shrink-0" />
          Flyer ou Banner do Evento <span className="text-xs font-normal text-muted-foreground">(opcional)</span>
        </h2>
        <p className="text-sm text-muted-foreground">
          Não precisa mandar arte — se pular esta etapa, a gente gera um flyer padrão do AgendIlha com os dados do rolê.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Button
          type="button"
          variant={imageSource === "upload" ? "default" : "outline"}
          className="h-auto min-h-20 sm:min-h-24 flex flex-col gap-2 whitespace-normal py-3 transition-all"
          onClick={() => setImageSource("upload")}
        >
          <ImageIcon className="h-6 w-6" />
          <div className="text-center">
            <div className="font-bold">Já tenho a arte</div>
            <div className="text-xs">Fazer upload do flyer</div>
          </div>
        </Button>

        <Button
          type="button"
          variant={imageSource === "ai" ? "default" : "outline"}
          className="h-auto min-h-20 sm:min-h-24 flex flex-col gap-2 whitespace-normal py-3 transition-all"
          onClick={() => setImageSource("ai")}
        >
          <ImageIcon className="h-6 w-6" />
          <div className="text-center">
            <div className="font-bold">Gerar flyer padrão</div>
            <div className="text-xs font-medium">Cria a arte oficial do evento</div>
          </div>
        </Button>
      </div>

      {imageSource === "upload" && (
        <div className="animate-in zoom-in-95 duration-300">
          <FileUpload
            label="Flyer Principal"
            accept="image/jpeg,image/png,image/webp"
            file={eventImage}
            onFileChange={(file) => {
              setEventImage(file);
              // Remover ou trocar a arte não deve reusar a versão anterior do gerador.
              form.setValue("eventImageUrl", undefined);
              form.setValue("eventImageUrlStory", undefined);
              form.setValue("eventImageUrlWhatsapp", undefined);
            }}
          />
        </div>
      )}

      {imageSource === "ai" && (
        <div className="animate-in zoom-in-95 duration-300">
          <Suspense fallback={
            <div className="h-40 flex flex-col items-center justify-center gap-3 bg-muted/20 rounded-3xl border-2 border-dashed border-primary/20">
              <Loader2 className="h-8 w-8 animate-spin text-primary" />
              <p className="text-sm font-bold text-primary uppercase tracking-widest">Carregando...</p>
            </div>
          }>
            <AIFlyerGenerator
              initialData={{
                title: form.watch("eventTitle") || "",
                artist: form.watch("atrativoName") || "",
                date: form.watch("date") ? format(new Date(form.watch("date")), "dd/MM") : "",
                time: form.watch("startTime") || "",
                location: form.watch("locationName") || "",
                neighborhood: "", // Derived if possible
                category: form.watch("category") || "musica"
              }}
              onFlyerGenerated={({ story }) => {
                // O cadastro e o compartilhamento usam a mesma arte em Stories.
                // O arquivo é comprimido e enviado ao armazenamento no envio do formulário.
                setEventImage(story);
                form.setValue("eventImageUrl", story);
                form.setValue("eventImageUrlStory", story);
                form.setValue("eventImageUrlWhatsapp", story);
              }}
            />
          </Suspense>
        </div>
      )}

      {/* Removendo a seção Fotos extras conforme solicitado */}

    </div>
  );
}
