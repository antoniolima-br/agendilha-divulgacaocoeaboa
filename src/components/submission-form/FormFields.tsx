import { UseFormReturn } from "react-hook-form";
import {
  FormField,
  FormItem,
  FormLabel,
  FormControl,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Upload, X } from "lucide-react";
import { useRef, useState, useCallback, useEffect } from "react";
import { toast } from "sonner";
import { prepareEventFlyer } from "@/lib/prepareEventFlyer";
import { eventPublishError } from "@/lib/eventPublishError";
import { logger } from "@/lib/logger";


interface ViaCepData {
  logradouro?: string;
  bairro?: string;
  localidade?: string;
  uf?: string;
  erro?: boolean;
}

export function CepField({ control, onCepFound }: { control: any; onCepFound: (data: ViaCepData) => void }) {
  const [loading, setLoading] = useState(false);

  const fetchCep = useCallback(async (cep: string) => {
    const clean = cep.replace(/\D/g, "");
    if (clean.length !== 8) return;
    setLoading(true);
    try {
      const res = await fetch(`https://viacep.com.br/ws/${clean}/json/`);
      const data: ViaCepData = await res.json();
      if (!data.erro) onCepFound(data);
    } catch { /* silently ignore */ }
    setLoading(false);
  }, [onCepFound]);

  return (
    <FormField
      control={control}
      name="addressZip"
      render={({ field }) => (
        <FormItem>
          <FormLabel>CEP</FormLabel>
          <FormControl>
            <Input
              {...field}
              inputMode="numeric"
              placeholder="00000-000"
              className="h-12 text-base"
              onChange={(e) => {
                field.onChange(e);
                fetchCep(e.target.value);
              }}
            />
          </FormControl>
          {loading && <p className="text-xs text-muted-foreground">Buscando endereço...</p>}
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

interface FileUploadProps {
  label: string;
  accept: string;
  file: File | string | null;
  onFileChange: (file: File | null) => void;
  required?: boolean;
}

export function FileUpload({ label, accept, file, onFileChange, required }: FileUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const task = useRef(0);
  const [preparing, setPreparing] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string>();
  useEffect(() => () => { task.current += 1; }, []);
  useEffect(() => {
    if (!(file instanceof File)) {
      setPreviewUrl(undefined);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  async function selectFlyer(selectedFile: File) {
    const currentTask = ++task.current;
    setPreparing(true);
    // Retém o original só em memória enquanto a imagem é preparada. Se o usuário
    // avançar antes da prévia, o envio também passa pela mesma preparação.
    onFileChange(selectedFile);
    try {
      const flyer = await prepareEventFlyer(selectedFile);
      if (task.current === currentTask) onFileChange(flyer);
    } catch (error) {
      if (task.current !== currentTask) return;
      logger.error("[flyer] preparation failed", error);
      toast.error(eventPublishError(error, "upload"));
      onFileChange(null);
    } finally {
      if (task.current === currentTask) setPreparing(false);
    }
  }

  return (
    <div className="space-y-2">
      <Label className="font-medium text-foreground">
        {label} {required && <span className="text-accent">*</span>}
      </Label>
      {preparing ? (
        <p role="status" className="text-sm text-muted-foreground">Preparando o flyer…</p>
      ) : file && (typeof file === "string" || previewUrl) && (
        <img src={typeof file === "string" ? file : previewUrl} alt="Prévia do flyer" className="mx-auto block aspect-[9/16] w-full max-w-60 rounded-lg bg-neutral-900 object-contain" />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={preparing} onClick={() => inputRef.current?.click()} className="flex items-center gap-2 rounded-lg border border-dashed border-primary/40 px-4 py-3 text-sm hover:bg-primary/10 disabled:opacity-50">
          <Upload className="h-4 w-4" /> {file ? "Trocar flyer" : "Escolher flyer"}
        </button>
        {file && (
          <button type="button" aria-label="Remover flyer" onClick={() => { task.current += 1; setPreparing(false); onFileChange(null); }} className="rounded-full p-2 hover:bg-muted">
            <X className="h-5 w-5" />
          </button>
        )}
        <input ref={inputRef} type="file" accept={accept} disabled={preparing} className="hidden" onChange={(e) => {
          const selectedFile = e.currentTarget.files?.[0];
          e.currentTarget.value = "";
          if (!selectedFile) return;
          if (selectedFile.size > 30_000_000) {
            toast.error("O arquivo original passa de 30 MB. Escolha uma imagem menor.");
            return;
          }
          void selectFlyer(selectedFile);
        }} />
      </div>
      <p className="text-xs text-muted-foreground">A arte será ajustada para Stories (9:16), sem corte.</p>
    </div>
  );
}
