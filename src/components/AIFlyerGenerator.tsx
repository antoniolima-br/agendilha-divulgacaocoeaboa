import { useState, useRef, useEffect, useCallback } from "react";
import { toPng, toJpeg } from "html-to-image";
import { toast } from "sonner";
import { handleError } from "@/lib/error-handler";
import { 
  Download, RotateCcw, 
  Type, Palette, Layout, Globe, MessageCircle, Share2, 
  Check, Loader2, Info, ChevronRight, ChevronLeft, Save,
  ChevronDown, ArrowUp
} from "lucide-react";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Badge } from "./ui/badge";
import { cn } from "@/lib/utils";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./ui/select";

interface FlyerData {
  title: string;
  artist: string;
  date: string;
  time: string;
  location: string;
  neighborhood: string;
  category: string;
  imageUrl?: string;
}

interface AIFlyerGeneratorProps {
  initialData: FlyerData;
  onFlyerGenerated: (urls: { feed: string; story: string; whatsapp: string }) => void;
}

type FlyerFormat = "feed" | "story" | "whatsapp";

const FLYER_FORMATS: Record<FlyerFormat, { label: string; ratio: string; width: string; icon: any }> = {
  feed: { label: "Instagram Feed (1:1)", ratio: "aspect-square", width: "w-full", icon: Globe },
  story: { label: "Instagram Stories (9:16)", ratio: "aspect-[9/16]", width: "w-[65%]", icon: Share2 },
  whatsapp: { label: "WhatsApp / Feed (4:5)", ratio: "aspect-[4/5]", width: "w-[80%]", icon: MessageCircle },
};

const FLYER_TEMPLATES = {
  musica: {
    bg: "bg-zinc-950",
    accent: "text-primary",
    gradient: "from-primary/20 via-zinc-950 to-zinc-950",
    font: "font-display",
    style: "Modern Show",
    colors: ["#ea384c", "#000000", "#ffffff"]
  },
  samba: {
    bg: "bg-orange-50",
    accent: "text-orange-600",
    gradient: "from-orange-500/10 via-orange-50 to-orange-50",
    font: "font-serif",
    style: "Vibrant Samba",
    colors: ["#ea580c", "#fff7ed", "#000000"]
  },
  rock: {
    bg: "bg-zinc-900",
    accent: "text-red-600",
    gradient: "from-zinc-800 via-zinc-900 to-black",
    font: "font-display",
    style: "Gritty Rock",
    colors: ["#dc2626", "#18181b", "#ffffff"]
  },
  eletronico: {
    bg: "bg-indigo-950",
    accent: "text-cyan-400",
    gradient: "from-indigo-500/20 via-indigo-950 to-black",
    font: "font-mono",
    style: "Cyber Electronic",
    colors: ["#22d3ee", "#1e1b4b", "#ffffff"]
  },
  jazz: {
    bg: "bg-stone-900",
    accent: "text-amber-500",
    gradient: "from-stone-800 via-stone-900 to-black",
    font: "font-serif",
    style: "Elegant Jazz",
    colors: ["#f59e0b", "#1c1917", "#ffffff"]
  },
  funk: {
    bg: "bg-pink-900",
    accent: "text-yellow-400",
    gradient: "from-purple-600/30 via-pink-900 to-black",
    font: "font-black",
    style: "Pop Funk",
    colors: ["#facc15", "#831843", "#ffffff"]
  },
  sertanejo: {
    bg: "bg-amber-900",
    accent: "text-amber-200",
    gradient: "from-amber-800/40 via-amber-900 to-stone-950",
    font: "font-sans",
    style: "Modern Country",
    colors: ["#fde68a", "#451a03", "#ffffff"]
  }
};

const FLYER_LAYOUTS = [
  { id: "center", label: "Centralizado", icon: Layout },
  { id: "bottom", label: "Inferior", icon: ChevronDown },
  { id: "split", label: "Dividido", icon: ArrowUp }
];

export function AIFlyerGenerator({ initialData, onFlyerGenerated }: AIFlyerGeneratorProps) {
  const flyerRef = useRef<HTMLDivElement>(null);
  const [data, setData] = useState<FlyerData>(initialData);
  const [format, setFormat] = useState<FlyerFormat>("story");
  const [isGenerating, setIsGenerating] = useState(false);
  const [template, setTemplate] = useState<string>(initialData.category || "musica");
  const [layout, setLayout] = useState("center");
  const [bgImage, setBgImage] = useState<string | null>(null);
  const [customAccent, setCustomAccent] = useState<string | null>(null);

  const currentTemplate = (FLYER_TEMPLATES as any)[template] || FLYER_TEMPLATES.musica;

  const fetchNewBg = useCallback(async () => {
    const randomId = Math.floor(Math.random() * 1000);
    setBgImage(`https://images.unsplash.com/photo-1470225620780-dba8ba36b745?auto=format&fit=crop&w=1200&q=80&sig=${randomId}`);
  }, []);

  useEffect(() => {
    fetchNewBg();
  }, [template, fetchNewBg]);

  const generateAllFormats = async () => {
    if (!flyerRef.current) return;
    setIsGenerating(true);
    try {
      const formats: FlyerFormat[] = ["feed", "story", "whatsapp"];
      const urls: any = {};

      for (const f of formats) {
        setFormat(f);
        await new Promise(resolve => setTimeout(resolve, 300));
        
        const dataUrl = await toPng(flyerRef.current, {
          quality: 0.95,
          pixelRatio: 2,
        });
        urls[f] = dataUrl;
      }

      onFlyerGenerated(urls);
      toast.success("Versões otimizadas prontas!");
    } catch (err) {
      handleError(err, { context: "AIFlyerGenerator.export", fallback: "Não deu pra gerar as versões. Tenta de novo." });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownload = async () => {
    if (!flyerRef.current) return;
    try {
      const dataUrl = await toJpeg(flyerRef.current, { quality: 1.0, pixelRatio: 3 });
      const link = document.createElement('a');
      link.download = `flyer-${format}-${data.title.replace(/\s+/g, '-').toLowerCase()}.jpg`;
      link.href = dataUrl;
      link.click();
      toast.success("Download iniciado!");
    } catch (err) {
      toast.error("Erro no download.");
    }
  };

  const accentColor = customAccent || currentTemplate.colors[0];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
      {/* Left: Preview */}
      <div className="space-y-4">
        <div className="flex flex-col gap-4">
          <div className="flex items-center justify-between px-2">
            <h3 className="text-sm font-bold uppercase tracking-widest text-muted-foreground">Formato</h3>
            <Badge variant="secondary" className="bg-primary/10 text-primary border-none animate-pulse">
              ✨ Preview flyer
            </Badge>
          </div>
          <div className="flex flex-wrap gap-2 rounded-xl bg-muted/30 p-1">
            {(Object.keys(FLYER_FORMATS) as FlyerFormat[]).map((f) => {
              const FIcon = FLYER_FORMATS[f].icon;
              return (
                <Button
                  key={f}
                  type="button"
                  variant={format === f ? "default" : "outline"}
                  size="sm"
                  onClick={() => setFormat(f)}
                  className="flex-1 rounded-xl h-auto min-h-9 py-2 whitespace-normal transition-colors"
                >
                  <FIcon className="h-4 w-4" />
                  <span>{FLYER_FORMATS[f].label.split(' ')[0]}</span>
                </Button>
              );
            })}
          </div>
        </div>

        <div className={cn(
          "relative mx-auto overflow-hidden shadow-2xl rounded-2xl ring-1 ring-white/10 transition-all duration-500",
          FLYER_FORMATS[format].ratio,
          FLYER_FORMATS[format].width
        )}>
          <div 
            ref={flyerRef}
            className={cn(
              "relative w-full h-full flex flex-col overflow-hidden",
              currentTemplate.bg,
              currentTemplate.font
            )}
          >
            {/* Background Image Layer */}
            {bgImage && (
              <div className="absolute inset-0 z-0">
                <img src={bgImage} className="w-full h-full object-cover opacity-40 mix-blend-overlay scale-110 blur-[1px]" alt="" />
                <div 
                  className={cn("absolute inset-0 bg-gradient-to-t opacity-90", currentTemplate.gradient)} 
                  style={{ backgroundImage: layout === 'split' ? `linear-gradient(to top, black 40%, transparent 80%)` : undefined }}
                />
              </div>
            )}

            {/* Keep the design legible even when a background photo has bright or dark areas. */}
            <div className={cn("absolute inset-0", template === 'samba' ? "bg-orange-50/85" : "bg-black/60")} />
            <div className={cn(
              "relative z-10 flex min-h-full flex-col gap-2 p-3 text-center sm:gap-4 sm:p-6",
              template === 'samba' ? "text-orange-950" : "text-white",
              layout === 'bottom' ? "justify-end" : "justify-between items-center"
            )}>
              <div className={cn(layout === 'bottom' && "hidden")}>
                <div className="inline-block rounded-full border border-current px-2 py-1 text-xs font-black uppercase tracking-wide">
                  {template} Event
                </div>
              </div>

              <div className={cn("min-w-0 max-w-full space-y-2", layout === 'bottom' && "text-left")}>
                <h2 className="break-words text-2xl font-black uppercase leading-tight sm:text-4xl">
                  {data.title || "AgendIlha"}
                </h2>
                <div className={cn(
                  "flex items-center gap-2",
                  layout === 'center' ? "justify-center" : "justify-start"
                )}>
                  {layout === 'center' && <div className="h-0.5 w-4 shrink-0" style={{ backgroundColor: accentColor }} />}
                  <p className="min-w-0 break-words text-sm font-bold uppercase">
                    {data.artist || "Convidados Especiais"}
                  </p>
                  {layout === 'center' && <div className="h-0.5 w-4 shrink-0" style={{ backgroundColor: accentColor }} />}
                </div>
              </div>

              <div className={cn("w-full space-y-2", layout === 'bottom' && "text-left")}>
                <div className="space-y-1">
                  <p className="text-sm font-black uppercase tracking-wide sm:text-lg">
                    {data.date} • {data.time}
                  </p>
                  <div className={cn(
                    "flex flex-wrap items-center gap-x-2 text-xs font-medium",
                    layout === 'center' ? "justify-center" : "justify-start"
                  )}>
                    <span className="max-w-full break-words uppercase">{data.location}</span>
                    <span>|</span>
                    <span className="max-w-full break-words uppercase">{data.neighborhood}</span>
                  </div>
                </div>
                <div className="flex flex-wrap justify-between gap-x-2 border-t border-current pt-2 text-xs font-bold uppercase">
                  <span>@coeaboa</span>
                  <span>#agendilha</span>
                  <span>Ilha do Governador</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Right: Controls */}
      <div className="bg-card border border-border p-6 rounded-3xl shadow-lg space-y-8 h-fit sticky top-24">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-display font-black text-xl flex items-center gap-2 mb-1">
              <Palette className="h-5 w-5 text-primary" /> Estúdio
            </h3>
            <p className="text-sm text-muted-foreground">Customize cada detalhe da sua arte.</p>
          </div>
          <Button variant="ghost" size="icon" onClick={fetchNewBg} className="rounded-full h-10 w-10">
            <RotateCcw className="h-4 w-4" />
          </Button>
        </div>

        <div className="space-y-6">
          <div className="space-y-4">
            <Label className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground flex items-center gap-2">
              <Layout className="h-3 w-3" /> Layout & Estilo
            </Label>
            <div className="grid grid-cols-2 gap-2">
              <Select value={template} onValueChange={setTemplate}>
                <SelectTrigger className="h-11 rounded-xl">
                  <SelectValue placeholder="Estilo Visual" />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(FLYER_TEMPLATES).map(([key, value]) => (
                    <SelectItem key={key} value={key}>{value.style}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              
              <Select value={layout} onValueChange={setLayout}>
                <SelectTrigger className="h-11 rounded-xl">
                  <SelectValue placeholder="Alinhamento" />
                </SelectTrigger>
                <SelectContent>
                  {FLYER_LAYOUTS.map((l) => (
                    <SelectItem key={l.id} value={l.id}>{l.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-4">
            <Label className="text-[10px] font-bold uppercase tracking-[0.2em] text-muted-foreground flex items-center gap-2">
              <Type className="h-3 w-3" /> Conteúdo do Flyer
            </Label>
            <div className="space-y-3">
              <Input 
                value={data.title}
                onChange={(e) => setData({...data, title: e.target.value})}
                placeholder="Título do Evento"
                className="h-11 bg-muted/30 border-none rounded-xl"
              />
              <Input 
                value={data.artist}
                onChange={(e) => setData({...data, artist: e.target.value})}
                placeholder="Artista / Atração"
                className="h-11 bg-muted/30 border-none rounded-xl"
              />
            </div>
          </div>

          <div className="pt-6 border-t border-border flex flex-col gap-3">
            <div className="flex flex-wrap gap-3">
              <Button
                type="button"
                onClick={handleDownload}
                variant="outline"
                className="min-h-12 h-auto flex-1 rounded-xl px-3 font-bold uppercase tracking-wide text-xs"
              >
                <Download className="h-4 w-4" /> Baixar
              </Button>
              <Button
                type="button"
                onClick={generateAllFormats}
                disabled={isGenerating}
                className="min-h-12 h-auto flex-1 rounded-xl px-3 font-black uppercase tracking-wide text-xs shadow-lg"
              >
                {isGenerating ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Check className="h-4 w-4" />
                )}
                Finalizar
              </Button>
            </div>
          </div>

          <div className="bg-primary/5 p-4 rounded-2xl flex items-start gap-3 border border-primary/10">
            <Info className="h-5 w-5 text-primary shrink-0 mt-0.5" />
            <p className="text-[10px] text-primary/80 font-bold leading-relaxed uppercase tracking-wider">
              Ao finalizar, serão criadas automaticamente versões otimizadas para Story, Feed e WhatsApp.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
