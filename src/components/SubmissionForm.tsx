import { useState, useEffect, useRef } from "react";
import { eventPublishError } from "@/lib/eventPublishError";
import { prepareEventFlyer } from "@/lib/prepareEventFlyer";
import { logger } from "@/lib/logger";
import { toast } from "sonner";
import { useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useSubmissions } from "@/contexts/SubmissionContext";
import { useProfile } from "@/hooks/useProfile";
import { useAuth } from "@/contexts/AuthContext";
import { usePermissions } from "@/hooks/usePermissions";
import { z } from "zod";
import { Send, Loader2, Save, ArrowLeft, ArrowRight, CheckCircle2, RotateCcw, Check, Clock, Crown } from "lucide-react";
import { supabase as supabaseClient } from "@/integrations/supabase/client";
import { Form } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { StepIndicator } from "./submission-form/StepIndicator";
import { PublishChecklist } from "./submission-form/PublishChecklist";
import { Step1Summary } from "./submission-form/Step1Summary";
import { DestaquePremiumSection } from "./submission-form/DestaquePremiumSection";
import { DuvidasWhatsappField } from "./submission-form/DuvidasWhatsappField";
import { 
  ContactStep, EventStep, AtrativoStep, 
  LocationStep, MediaStep, LegalStep 
} from "./submission-form/steps";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { validateBrazilianMobile, formatPhoneDisplay } from "@/lib/whatsapp";
import { generateFallbackFlyer } from "@/lib/generateFallbackFlyer";
import { emitEntityCreated } from "@/lib/entityEvents";
import { usePromotorProfile, useUpsertPromotorProfile } from "@/data/usePromotorProfile";
import { matchKnownLocation, useKnownLocations } from "@/data/knownLocations";
import { measureFlowOperation, startFlowMeasure } from "@/lib/flow-performance";
import { cn } from "@/lib/utils";

const formSchema = z.object({
  imageSource: z.enum(["upload", "ai"]).optional(),
  selectedTemplate: z.string().optional(),
  aiTitle: z.string().optional(),
  aiSubtitle: z.string().optional(),
  aiVariant: z.enum(["modern", "vibrant", "elegant"]).optional(),
  eventImageUrl: z.string().optional(),
  eventImageUrlStory: z.string().optional(),
  eventImageUrlWhatsapp: z.string().optional(),
  fotos: z.array(z.string().url()).default([]),
  // Atrativos adicionais do mesmo evento (o principal continua nos campos atrativo*).
  extraAtrativos: z
    .array(
      z.object({
        name: z.string().trim().max(120).default(""),
        category: z.string().trim().max(80).optional(),
        whatsapp: z.string().trim().max(20).optional(),
      }),
    )
    .default([]),
  
  nickName: z.string().trim().max(50).optional().or(z.literal("")),
  basicPhone: z.string().trim().max(20).optional().superRefine((val, ctx) => {
    if (!val) return;
    const v = validateBrazilianMobile(val);
    if (v.valid === false) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: v.reason });
    }
  }),

  companyName: z.string().trim().max(100).optional(),
  email: z.string().trim().email("E-mail inválido").max(255).optional().or(z.literal("")),
  addressZip: z.string().trim().optional(),
  addressStreet: z.string().trim().optional(),
  addressNumber: z.string().trim().optional(),

  legalAcceptance: z.boolean().optional().default(false),
  // Novo modelo (Fase 7): "Responsável pelo evento".
  // Substitui o antigo seletor promotor/atrativo/estabelecimento.
  responsavelNome: z.string().trim().max(100).optional().or(z.literal("")),
  usarMeuWhatsapp: z.boolean().default(true),
  // duvidasWhatsapp = WhatsApp do responsável (mantivemos o nome do campo p/ compat com backend).
  duvidasWhatsapp: z.string().trim().max(20).optional().superRefine((val, ctx) => {
    if (!val) return;
    const v = validateBrazilianMobile(val);
    if (v.valid === false) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: v.reason });
    }
  }).default(""),
  // Campo legado — mantido em 'promotor' pra compat com telas antigas.
  duvidasSource: z.enum(["promotor", "atrativo", "estabelecimento"]).default("promotor"),
  duvidasAuthorized: z.boolean().optional().default(false),
  // Caracterização opcional do responsável (reaproveitada em divulgações futuras).
  tipoResponsavel: z.enum(["artista", "estabelecimento", "produtor", "outro"]).optional(),
  perfilNomeArtistico: z.string().trim().max(120).optional(),
  perfilEstiloMusical: z.string().trim().max(120).optional(),
  perfilLinkPrincipal: z.string().trim().max(300).optional(),
  perfilNomeEstabelecimento: z.string().trim().max(120).optional(),
  perfilCategoriaLocal: z.string().trim().max(80).optional(),
  perfilEnderecoResumido: z.string().trim().max(200).optional(),
  duvidasWhatsappOutro: z.string().trim().optional(),

  category: z.string().trim().optional(),
  eventTitle: z.string().trim().optional().or(z.literal("")).or(z.null()),
  date: z.string().trim().optional().or(z.literal("")),
  startTime: z.string().trim().optional().or(z.literal("")),
  endTime: z.string().trim().optional(),
  
  atrativoName: z.string().trim().optional().or(z.literal("")),
  atrativoType: z.string().trim().optional(),
  atrativoStyle: z.string().trim().optional(),
  atrativoDescription: z.string().trim().max(500).optional(),
  atrativoContact: z.string().trim().max(20).optional().superRefine((val, ctx) => {
    if (!val) return;
    const v = validateBrazilianMobile(val);
    if (v.valid === false) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: v.reason });
    }
  }),
  atrativoEmail: z.string().trim().email("E-mail inválido").optional().or(z.literal("")).or(z.null()),
  atrativoCategory: z.string().trim().optional().or(z.literal("")),
  atrativoCategoryOther: z.string().trim().optional(),
  // Vínculo com cadastro externo (snapshot: draft NÃO segue mudanças posteriores do perfil)
  // Opcional: o autocomplete preenche quando o usuário escolhe um item da lista,
  // mas o envio segue normalmente mesmo sem vínculo.
  atrativoSourceId: z.string().optional().or(z.literal("")),
  atrativoSourceType: z.enum(["artist", "atrativo"]).optional(),
  atrativoLinkedAt: z.string().optional(),
  atrativoLinkedName: z.string().optional(),

  locationName: z.string().trim().optional().or(z.literal("")),
  eventAddress: z.string().trim().optional().or(z.literal("")),
  locationType: z.enum(["public", "commercial"]).optional(),
  locationContact: z.string().trim().optional(),
  locationCep: z.string().trim().optional().superRefine((val, ctx) => {
    if (!val) return;
    const d = val.replace(/\D/g, "");
    if (d.length !== 8) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "CEP precisa ter 8 dígitos" });
    }
  }),
  localTipo: z.string().trim().optional(),

  description: z.string().trim().max(500).optional(),
  contactSocial: z.string().trim().max(300).optional(),
  videoLink: z.string().trim().optional().or(z.literal("")).or(z.null()),
  additionalDetails: z.string().trim().optional(),
  stage: z.string().optional(),
  responsiblePerson: z.string().trim().optional(),
  addressNeighborhood: z.string().trim().max(100).optional().or(z.literal("")),
  addressCity: z.string().optional(),
  addressState: z.string().optional(),
  ageRating: z.enum(["Livre", "10+", "12+", "14+", "16+", "18+"]).default("Livre"),
  isSuitableForMinors: z.boolean().default(true),
}).superRefine((data, ctx) => {
  // Cadastro de eventos: todos os campos são opcionais, inclusive no modo "Outro".
  // A flag abaixo mantém a checagem desligada para não bloquear o envio quando o WhatsApp ficar vazio.
  const exigirWhatsappModoOutro = false;
  if (exigirWhatsappModoOutro && data.tipoResponsavel === "outro") {
    const outroPhone = (data.duvidasWhatsapp as string || "").trim();
    if (!outroPhone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["duvidasWhatsapp"],
        message: "Informe o WhatsApp para dúvidas",
      });
    } else {
      // Validação não-estrita para o modo "Outro"
      const vOutro = validateBrazilianMobile(outroPhone, false);
      if (vOutro.valid === false) {
        ctx.addIssue({ 
          code: z.ZodIssueCode.custom, 
          path: ["duvidasWhatsapp"], 
          message: vOutro.reason
        });
      }
    }
  }
});

type FormData = z.infer<typeof formSchema>;

const DRAFT_KEY = "agendilha_event_submission_draft";

export default function SubmissionForm() {
  const [eventImage, setEventImage] = useState<File | string | null>(null);
  const [imageSource, setImageSource] = useState<"upload" | "ai" | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [destaqueRecolhido, setDestaqueRecolhido] = useState(false);
  const [tipoAnuncio, setTipoAnuncio] = useState<"gratuito" | "destaque">("gratuito");
  const [submitted, setSubmitted] = useState(false);
  const navigate = useNavigate();
  const { addSubmission } = useSubmissions();
  const { user } = useAuth();
  const { data: knownLocations } = useKnownLocations(!!user?.id);
  const { isCollaborator, isPromoter } = usePermissions();
  const { profile, loaded } = useProfile();
  const { data: promotorProfile, isLoading: promotorLoading } = usePromotorProfile(user?.id);
  const { mutateAsync: upsertPromotorProfile } = useUpsertPromotorProfile();
  const [currentStep, setCurrentStep] = useState(1);
  const [draftSavedAt, setDraftSavedAt] = useState<Date | null>(null);
  const draftLoadedRef = useRef(false);
  const stepTimerRef = useRef<ReturnType<typeof startFlowMeasure> | null>(null);

  const form = useForm<FormData>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      nickName: "", basicPhone: "", companyName: "", email: "",
      category: "", eventTitle: "", date: "", startTime: "",
      ageRating: "Livre", isSuitableForMinors: true,
      atrativoName: "", atrativoType: "", atrativoContact: "", atrativoEmail: "", atrativoCategory: undefined as any,
      locationName: "", eventAddress: "", locationType: "commercial" as const, locationCep: "",
      fotos: [],
      duvidasSource: "promotor",
      duvidasWhatsapp: "",
      responsavelNome: "",
      usarMeuWhatsapp: false,
      duvidasWhatsappOutro: "",
    },
    mode: "onChange",
  });

  // Load profile data into form when ready + limpa rascunho stale de contato.
  useEffect(() => {
    if (loaded && profile) {
      const currentValues = form.getValues();
      // Contato: o perfil é a fonte da verdade. Sobrescreve o rascunho
      // pra evitar que um telefone/e-mail antigo salvo no navegador continue vencendo.
      if (profile.responsible_name) form.setValue("nickName", profile.responsible_name, { shouldDirty: false });
      if (profile.phone) form.setValue("basicPhone", profile.phone, { shouldDirty: false, shouldValidate: true });
      // Cadastro base → pré-preenche o "Responsável" da Fase 7.
      if (profile.responsible_name && !currentValues.responsavelNome) {
        form.setValue("responsavelNome", profile.responsible_name, { shouldDirty: false });
      }
      if (profile.phone && !currentValues.duvidasWhatsapp) {
        form.setValue("duvidasWhatsapp", formatPhoneDisplay(profile.phone), { shouldDirty: false });
      }
      if (profile.company_name || profile.responsible_name) {
        form.setValue("companyName", profile.company_name || profile.responsible_name || "", { shouldDirty: false });
      }
      if (profile.email) form.setValue("email", profile.email, { shouldDirty: false });
      // Endereço permanece só-se-vazio (usuário costuma variar por evento)
      if (!currentValues.addressZip) form.setValue("addressZip", profile.address_zip || "");
      if (!currentValues.addressStreet) form.setValue("addressStreet", profile.address_street || "");
      if (!currentValues.addressNumber) form.setValue("addressNumber", profile.address_number || "");

      // Limpa do localStorage os campos de contato salvos no rascunho —
      // assim, se o usuário atualizar o perfil, o rascunho não sobrescreve com dado velho.
      try {
        const saved = localStorage.getItem(DRAFT_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (parsed?.data) {
            parsed.data.nickName = profile.responsible_name || parsed.data.nickName || "";
            parsed.data.basicPhone = profile.phone || "";
            parsed.data.companyName = profile.company_name || profile.responsible_name || parsed.data.companyName || "";
            parsed.data.email = profile.email || "";
            localStorage.setItem(DRAFT_KEY, JSON.stringify(parsed));
          }
        }
      } catch (e) {
        logger.warn("[SubmissionForm] não deu pra sincronizar o rascunho com o perfil", e);
      }
    }
  }, [loaded, profile, form]);

  // Perfil de Promotor/Divulgador (por usuário) tem prioridade sobre o cadastro base
  // pra reaproveitar nome/WhatsApp/tipo em divulgações futuras.
  useEffect(() => {
    if (promotorLoading || !promotorProfile) return;
    const current = form.getValues();
    if (promotorProfile.promotor_nome) {
      form.setValue("responsavelNome", promotorProfile.promotor_nome, { shouldDirty: false });
    }
    if (promotorProfile.promotor_whatsapp) {
      form.setValue("usarMeuWhatsapp", false, { shouldDirty: false });
      form.setValue("duvidasWhatsapp", formatPhoneDisplay(promotorProfile.promotor_whatsapp), { shouldDirty: false });
    }
    if (promotorProfile.tipo_promotor && !current.tipoResponsavel) {
      form.setValue("tipoResponsavel", promotorProfile.tipo_promotor as any, { shouldDirty: false });
    }
  }, [promotorLoading, promotorProfile, form]);

  // Restaura a etapa 1 com os dados mais recentes do perfil (sobrepondo o rascunho).
  const restoreContactFromProfile = () => {
    if (!profile) return;
    form.setValue("nickName", profile.responsible_name || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("basicPhone", profile.phone || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("companyName", profile.company_name || profile.responsible_name || "", { shouldDirty: true, shouldValidate: true });
    form.setValue("email", profile.email || "", { shouldDirty: true, shouldValidate: true });
    toast.success("Etapa 1 atualizada com os dados do seu perfil.");
  };

  // Handle draft loading
  useEffect(() => {
    const saved = localStorage.getItem(DRAFT_KEY);
    if (saved) {
      try {
        const { data, step, savedAt } = JSON.parse(saved);
        form.reset(data);
        setCurrentStep(step === 2 ? 2 : 1);
        if (savedAt) setDraftSavedAt(new Date(savedAt));
        toast.info("Rascunho do evento recuperado.");
      } catch (e) {
        logger.warn("[SubmissionForm] rascunho inválido, começando do zero", e);
      }
    }
    draftLoadedRef.current = true;
  }, []);

  // Save draft on change (debounced, only after initial load)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const subscription = form.watch((value) => {
      if (!draftLoadedRef.current) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        const now = new Date();
        try {
          localStorage.setItem(DRAFT_KEY, JSON.stringify({
            data: value,
            step: currentStep,
            savedAt: now.toISOString(),
          }));
          setDraftSavedAt(now);
        } catch (e) {
          logger.warn("[SubmissionForm] não deu pra salvar o rascunho", e);
        }
      }, 600);
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscription.unsubscribe();
    };
  }, [form.watch, currentStep]);

  const steps = [
    { id: 1, title: "Informações do evento" },
    { id: 2, title: "Termos e contato" },
  ];

  useEffect(() => {
    stepTimerRef.current?.finish({ outcome: "success" });
    stepTimerRef.current = startFlowMeasure("event-submission", "step-visible", currentStep);
  }, [currentStep]);

  useEffect(() => {
    return () => {
      stepTimerRef.current?.finish({ outcome: "cancelled" });
      stepTimerRef.current = null;
    };
  }, []);


  const FIELD_LABELS: Record<string, string> = {
    nickName: "Seu nome",
    basicPhone: "WhatsApp para contato",
    companyName: "Nome completo / Empresa",
    email: "E-mail",
    date: "Data do evento",
    startTime: "Horário de início",
    ageRating: "Classificação",
    eventTitle: "Nome do evento",
    endTime: "Horário previsto para término",
    atrativoName: "Nome do atrativo",
    atrativoContact: "WhatsApp do atrativo",
    atrativoEmail: "E-mail do atrativo",
    atrativoCategory: "Categoria do atrativo",
    locationName: "Nome do local/estabelecimento",
    eventAddress: "Endereço resumido do local",
    locationType: "Categoria do espaço",
    locationContact: "Contato do local/estabelecimento",
    locationCep: "CEP do local",
    localTipo: "Tipo de local",
    addressNeighborhood: "Bairro do local",
    legalAcceptance: "Aceite dos termos",
    duvidasWhatsapp: "WhatsApp do responsável pelas informações",
    duvidasAuthorized: "Autorização de uso do WhatsApp",
  };

  const nextStep = async () => {
    const fields = getFieldsForStep(currentStep);
    const validationTimer = startFlowMeasure("event-submission", "step-validation", currentStep);
    let isValid = false;
    try {
      isValid = await form.trigger(fields as any, { shouldFocus: true });
      validationTimer.finish({
        outcome: isValid ? "success" : "blocked",
        fieldCount: fields.length,
      });
    } catch (error) {
      validationTimer.finish({ outcome: "failure", fieldCount: fields.length, error });
      throw error;
    }
    if (isValid) {
      setCurrentStep((prev) => Math.min(prev + 1, steps.length));
      window.scrollTo(0, 0);
      return;
    }
    // Foca no primeiro campo inválido e mostra qual é.
    const errors = form.formState.errors as any;
    const firstInvalid = (fields as string[]).find((f) => errors?.[f]);
    if (firstInvalid) {
      const label = FIELD_LABELS[firstInvalid] ?? firstInvalid;
      const msg = errors[firstInvalid]?.message || "Preencha esse campo pra continuar.";
      toast.error(`Falta preencher: ${label}`, { description: String(msg) });
      form.setFocus(firstInvalid as any);
    } else {
      toast.error("Alguns campos precisam de ajuste antes de continuar.");
    }
  };

  const getFieldsForStep = (step: number) => {
    switch (step) {
      // Etapa 1 — todos os campos agora são opcionais; validamos só formato quando preenchidos
      case 1: return [
        "basicPhone", "atrativoContact", "duvidasWhatsapp",
      ];
      // Etapa 2 — sem campos obrigatórios; valida só formato de contato se preenchido
      case 2: return [
        "basicPhone",
      ];
      default: return [];
    }
  };


  const onSubmit = async (values: FormData) => {
    setSubmitting(true);
    const submissionTimer = startFlowMeasure("event-submission", "complete-submission", currentStep);
    let operation: "upload" | "save" = "save";
    try {
      if (!user) {
        toast.error("Sua sessão expirou. Entre de novo para enviar o evento.");
        submissionTimer.finish({ outcome: "blocked" });
        return;
      }
      const clean = (v?: string | null) => {
        if (v == null) return null;
        const s = String(v).trim();
        if (!s) return null;
        if (/^não informado$/i.test(s)) return null;
        return s;
      };

      const eventTitle = values.eventTitle?.trim() || null;

      const selectedFlyer = eventImage ?? values.eventImageUrl;
      let imageUrl = typeof selectedFlyer === "string" ? selectedFlyer : undefined;

      if (selectedFlyer instanceof File || (typeof selectedFlyer === "string" && selectedFlyer.startsWith("data:"))) {
        operation = "upload";
        const source = selectedFlyer instanceof File ? selectedFlyer : await (await fetch(selectedFlyer)).blob();
        const flyer = await prepareEventFlyer(source);
        const filePath = `${user.id}/${crypto.randomUUID()}-${flyer.name}`;
        const { error: uploadError } = await measureFlowOperation(
          "event-submission",
          "flyer-upload",
          () => supabaseClient.storage.from("event-flyers").upload(filePath, flyer, { contentType: flyer.type }),
          currentStep,
        );
        if (uploadError) throw uploadError;
        imageUrl = supabaseClient.storage.from("event-flyers").getPublicUrl(filePath).data.publicUrl;
        operation = "save";
      }

      // Fallback: se o usuário não enviou flyer nem escolheu imagem, gera um flyer
      // genérico da marca para o espaço do evento nunca ficar vazio.
      if (!imageUrl) {
        try {
          const { flyer, filePath } = await measureFlowOperation(
            "event-submission",
            "fallback-flyer-generation",
            async () => {
              const dataUrl = await generateFallbackFlyer({
                title: clean(values.eventTitle) || clean(values.atrativoName) || "Evento",
                date: clean(values.date),
                startTime: clean(values.startTime),
                location: clean(values.locationName),
                category: clean(values.atrativoCategory) || clean(values.category),
              });
              const flyer = await prepareEventFlyer(await (await fetch(dataUrl)).blob());
              return {
                flyer,
                filePath: `${user.id}/fallback-${crypto.randomUUID()}-${flyer.name}`,
              };
            },
            currentStep,
          );
          const { error: fbErr } = await measureFlowOperation(
            "event-submission",
            "fallback-flyer-upload",
            () => supabaseClient.storage
              .from("event-flyers")
              .upload(filePath, flyer, { contentType: flyer.type, upsert: false }),
            currentStep,
          );
          if (!fbErr) {
            const { data: { publicUrl } } = supabaseClient.storage
              .from("event-flyers")
              .getPublicUrl(filePath);
            imageUrl = publicUrl;
          }
        } catch (e) {
          // Segue sem flyer se algo der errado — não bloqueia o envio.
          logger.warn("[fallback flyer] falhou, seguindo sem imagem", e);
        }
      }

      const knownLocation = matchKnownLocation(knownLocations, values.locationName);

      // Map camelCase form fields → snake_case DB columns
      const payload: any = {
        company_name: clean(values.companyName) || clean(values.nickName) || clean(profile?.responsible_name) || null,
        // responsible_name é preenchido abaixo com o nome do responsável (Fase 7).
        email: clean(values.email),
        phone: clean(values.basicPhone),
        event_title: eventTitle,
        date: clean(values.date),
        start_time: clean(values.startTime),
        end_time: clean(values.endTime),
        location: clean(values.locationName),
        address_street: clean(values.addressStreet),
        address_number: clean(values.addressNumber),
        address_neighborhood: knownLocation?.neighborhood ?? clean(values.addressNeighborhood),
        ...(knownLocation ? { latitude: knownLocation.latitude, longitude: knownLocation.longitude } : {}),
        address_city: clean(values.addressCity),
        address_state: clean(values.addressState),
        address_zip: clean(values.addressZip),
        description: clean(values.description),
        video_link: clean(values.videoLink),
        category: clean(values.atrativoCategory) || clean(values.category),
        contact_social: clean(values.contactSocial),
        additional_details: clean(values.additionalDetails),
        stage: clean(values.stage) || 'submitted',
        responsible_person: clean(values.responsiblePerson),
        atrativo_name: clean(values.atrativoName),
        atrativo_type: clean(values.atrativoType),
        atrativo_style: clean(values.atrativoStyle),
        atrativo_contact: clean(values.atrativoContact),
        location_type: values.locationType,
        location_contact: clean(values.locationContact),
        local_tipo: clean((values as any).localTipo),
        legal_acceptance: values.legalAcceptance,
        legal_acceptance_date: values.legalAcceptance ? new Date().toISOString() : null,
        terms_accepted: values.legalAcceptance,
        terms_accepted_at: values.legalAcceptance ? new Date().toISOString() : null,
        age_rating: values.ageRating,
        is_suitable_for_minors: values.isSuitableForMinors,
        duvidas_source: 'promotor',
        responsavel_duvidas_whatsapp: clean(values.duvidasWhatsapp),
        // Responsável pelo evento (nova Fase 7). O nome do responsável
        // sobrescreve `responsible_name` no registro do evento.
        responsible_name: clean(values.responsavelNome) || clean(values.nickName),
        responsavel_tipo: values.tipoResponsavel || null,
        responsavel_perfil: {
          nome_artistico: clean(values.perfilNomeArtistico),
          estilo_musical: clean(values.perfilEstiloMusical),
          link_principal: clean(values.perfilLinkPrincipal),
          nome_estabelecimento: clean(values.perfilNomeEstabelecimento),
          categoria_local: clean(values.perfilCategoriaLocal),
          endereco_resumido: clean(values.perfilEnderecoResumido),
        },
        image_url: imageUrl || null,
        image_url_story: imageUrl || null,
        image_url_whatsapp: imageUrl || null,
        fotos: values.fotos || [],
        status: 'pendente',
      };

      // Vincula Local/Estabelecimento existente (se o usuário selecionou pelo autocomplete).
      const selectedEstabId = (values as any).estabelecimentoId || null;
      if (selectedEstabId) payload.estabelecimento_id = selectedEstabId;

      const submissionInsertTimer = startFlowMeasure("event-submission", "submission-insert", currentStep);
      const result = await addSubmission(payload as any);
      submissionInsertTimer.finish({ outcome: result ? "success" : "failure" });

      if (!result) {
        submissionTimer.finish({ outcome: "failure" });
        return; // toast already shown by ctx
      }

      // Atrativos do evento: o principal + os incluídos pelo botão "Incluir atrativo".
      try {
        const extras = (values.extraAtrativos || []).filter((a) => clean(a?.name));
        if (extras.length) {
          const rows = [
            {
              submission_id: result.id,
              name: clean(values.atrativoName)!,
              category: clean(values.atrativoCategory),
              whatsapp: clean(values.atrativoContact),
              display_order: 0,
            },
            ...extras.map((a, i) => ({
              submission_id: result.id,
              name: clean(a.name)!,
              category: clean(a.category),
              whatsapp: clean(a.whatsapp),
              display_order: i + 1,
            })),
          ];
          await measureFlowOperation(
            "event-submission",
            "additional-attractions-insert",
            async () => supabaseClient.from("submission_atrativos").insert(rows).then((response) => {
              if (response.error) throw response.error;
              return response;
            }),
            currentStep,
          );
        }
      } catch (e) {
        logger.warn("[SubmissionForm] atrativos adicionais falharam", e);
      }


      // "Primeira vez grava, próximas vezes reaproveita".
      // Cria Local/Estabelecimento e Atrativo quando o usuário digitou nomes novos,
      // pra que apareçam no autocomplete em divulgações futuras (após aprovação).
      try {
        if (!knownLocation && !selectedEstabId && user?.id && clean(values.locationName)) {
          const { data: novoLocal } = await supabaseClient
            .from("estabelecimentos")
            .insert({
              nome: clean(values.locationName)!,
              tipo: clean((values as any).localTipo),
              bairro: clean(values.addressNeighborhood),
              endereco: clean(values.eventAddress),
              cep: clean((values as any).locationCep),
              contato: clean(values.locationContact),
              responsavel_id: user.id,
              created_by: user.id,
            })
            .select("id")
            .maybeSingle();
          if (novoLocal?.id) {
            await supabaseClient
              .from("submissions")
              .update({ estabelecimento_id: novoLocal.id })
              .eq("id", result.id);
            emitEntityCreated("estabelecimento");
          }
        }

        const atrativoLinkedType = (values as any).atrativoSourceType;
        const atrativoLinkedId = (values as any).atrativoSourceId;
        
        if (!atrativoLinkedId && user?.id && clean(values.atrativoName)) {
          await supabaseClient.from("atrativos").insert({
            name: clean(values.atrativoName)!,
            tipo_atrativo: clean(values.atrativoCategory),
            type: clean(values.atrativoType),
            style: clean(values.atrativoStyle),
            contact_whatsapp: clean(values.atrativoContact),
            contact_info: clean(values.atrativoContact),
            description: clean(values.atrativoDescription),
            created_by: user.id,
            responsavel_id: user.id
          });
          emitEntityCreated("atrativo");
        }
      } catch (e) {
        // Não bloqueia o envio se o reuso falhar (ex.: nome duplicado).
        logger.warn("[SubmissionForm] auto-create local/atrativo falhou", e);
      }

      // Atualiza/cria o perfil de Promotor/Divulgador do usuário logado,
      // pra pré-preencher os campos nas próximas divulgações.
      try {
        if (user?.id && clean(values.responsavelNome)) {
          await upsertPromotorProfile({
            user_id: user.id,
            promotor_nome: clean(values.responsavelNome)!,
            promotor_whatsapp: clean(values.duvidasWhatsapp),
            tipo_promotor: values.tipoResponsavel || null,
          });
        }
      } catch (e) {
        logger.warn("[SubmissionForm] upsert promotor_profile falhou", e);
      }

      localStorage.removeItem(DRAFT_KEY);
      submissionTimer.finish({ outcome: "success" });
      navigate(`/evento-enviado/${result.id}`, { replace: true });
    } catch (error) {
      submissionTimer.finish({ outcome: "failure", error });
      logger.error("[SubmissionForm] event submission failed", { operation, error });
      toast.error(eventPublishError(error, operation));
    } finally {
      setSubmitting(false);
    }
  };

  const onInvalid = (errors: any) => {
    const firstKey = Object.keys(errors)[0];
    const invalidTimer = startFlowMeasure("event-submission", "final-validation", currentStep);
    invalidTimer.finish({ outcome: "blocked", fieldCount: Object.keys(errors).length });
    const firstMsg = errors[firstKey]?.message || "Verifique os campos obrigatórios";
    toast.error("Não foi possível finalizar o envio", { description: String(firstMsg) });
    // Jump to the first step that has an error
    const stepMap: Record<string, number> = {
      date: 1, startTime: 1, endTime: 1, eventTitle: 1, description: 1,
      atrativoSourceId: 1, atrativoName: 1, atrativoType: 1, atrativoStyle: 1, atrativoDescription: 1, atrativoContact: 1, atrativoEmail: 1,
      locationName: 1, eventAddress: 1, locationCep: 1, addressNeighborhood: 1,
      category: 1, ageRating: 1, atrativoCategory: 1, localTipo: 1,
      locationType: 1, locationContact: 1, duvidasWhatsapp: 1,
      nickName: 2, basicPhone: 2, companyName: 2, email: 2,
      addressZip: 2, addressStreet: 2, addressNumber: 2,
      legalAcceptance: 2, responsavelNome: 2,
      duvidasAuthorized: 2,
    };

    const target = stepMap[firstKey];
    if (target) setCurrentStep(target);
  };

  const resetDraft = () => {
    localStorage.removeItem(DRAFT_KEY);
    form.reset({
      nickName: profile?.responsible_name || "",
      basicPhone: profile?.phone || "",
      companyName: profile?.company_name || profile?.responsible_name || "",
      email: profile?.email || "",
    });
    setCurrentStep(1);
    setDraftSavedAt(null);
    toast.success("Rascunho limpo.");
  };

  if (submitted) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] text-center space-y-4 animate-in zoom-in-95 duration-500">
        <CheckCircle2 className="h-20 w-20 text-green-500" />
        <h1 className="text-3xl font-bold">Sucesso!</h1>
        <p className="text-muted-foreground">Seu evento foi enviado para moderação.</p>
        <Button onClick={() => navigate("/agenda")}>Voltar para a Agenda</Button>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-8">
      <div className="mb-6 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-widest text-primary">
            Etapa {currentStep} de {steps.length} · {steps[currentStep - 1]?.title}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {draftSavedAt && (
              <span className="inline-flex items-center gap-1 text-xs uppercase font-bold tracking-widest text-emerald-600">
                <Check className="h-3 w-3 shrink-0" />
                Rascunho salvo {draftSavedAt.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              onClick={resetDraft}
              className="text-muted-foreground hover:text-destructive gap-1"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="text-[10px] uppercase font-bold tracking-widest">Limpar</span>
            </Button>
          </div>
        </div>
        <StepIndicator steps={steps} currentStep={currentStep} />
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit, onInvalid)} className="space-y-8">
          {/* ETAPA 1 — informações principais do evento */}
          {currentStep === 1 && (
            <div className="space-y-6">
              <div className="space-y-1">
                <h1 className="text-2xl font-bold">Divulgar um rolê</h1>
                <p className="text-sm text-muted-foreground">
                  Comece pelo essencial: data, atrativo, local e horário. Leva menos de 2 minutos.
                </p>
              </div>

              <div className="border rounded-2xl px-4 py-5 bg-card/30">
                <EventStep form={form} section="core" />
              </div>

              <div className="border rounded-2xl px-4 py-5 bg-card/30">
                <AtrativoStep form={form} />
              </div>

              <div className="border rounded-2xl px-4 py-5 bg-card/30">
                <LocationStep form={form} />
              </div>

              <div className="border rounded-2xl px-4 py-5 bg-card/30">
                <EventStep form={form} section="selections" />
              </div>

              <div className="border rounded-2xl px-4 py-5 bg-card/30">
                <DuvidasWhatsappField form={form} />
              </div>


              <Accordion type="single" collapsible className="w-full">
                <AccordionItem value="extras" className="border rounded-2xl px-4 bg-muted/20">
                  <AccordionTrigger className="gap-2 text-left font-semibold hover:no-underline">
                    <span className="min-w-0">
                      <span className="block">Complementos opcionais</span>
                      <span className="mt-1 block text-xs font-normal text-muted-foreground">
                        título, término, flyer e descrição
                      </span>
                    </span>
                  </AccordionTrigger>
                  <AccordionContent className="pt-2 pb-6 space-y-6">
                    <EventStep form={form} section="optional" />
                    <MediaStep
                      form={form}
                      imageSource={imageSource}
                      setImageSource={setImageSource}
                      eventImage={eventImage}
                      setEventImage={setEventImage}
                    />
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </div>
          )}

          {/* ETAPA 2 — seleções obrigatórias restantes */}
          {currentStep === 2 && (
            <div className="space-y-6">
              <div className="space-y-1">
                <h1 className="text-2xl font-bold">Falta pouco</h1>
                <p className="text-sm text-muted-foreground">
                  Confira o resumo, confirme o contato oficial e aceite os termos de responsabilidade.
                </p>
              </div>

              {/* Quadro de Conferência Não Editável */}
              <div className="border-2 border-primary/20 rounded-2xl bg-card shadow-sm overflow-hidden relative">
                <div className="bg-muted/30 px-4 py-3 border-b border-primary/10 flex items-center flex-wrap gap-2 justify-between">
                  <h3 className="font-bold flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                    Quadro de Conferência
                  </h3>
                  <div className="flex flex-wrap gap-2 text-xs uppercase font-bold tracking-wide items-center">
                    <span className="text-muted-foreground">Status:</span>
                    <span className="bg-amber-500/10 text-amber-900 px-2 py-1 rounded-xl border border-amber-500/20 flex items-center gap-1">
                      <Clock className="h-3 w-3 shrink-0" /> Em Análise (Aguardando Curadoria)
                    </span>
                  </div>
                </div>
                <div className="p-4 space-y-4 pointer-events-none">
                  <Step1Summary form={form} onEdit={() => {}} />
                </div>
                <div className="bg-amber-500/5 px-4 py-3 border-t border-amber-500/10 text-xs text-amber-900 dark:text-amber-200 font-medium z-20 relative">
                  Aviso de análise: Este é um fluxo de pré-cadastro. Os dados confirmados neste quadro formarão um evento que estará sujeito à aprovação da curadoria antes de ser veiculado publicamente.
                </div>
              </div>

              <PublishChecklist form={form} goToStep={setCurrentStep} variant="compact" />

              <Accordion type="single" collapsible className="w-full">
                <AccordionItem value="contato" className="border rounded-2xl px-4 bg-muted/20">
                  <AccordionTrigger className="hover:no-underline font-semibold">
                    Contato oficial do rolê
                  </AccordionTrigger>
                  <AccordionContent className="pt-2 pb-6 space-y-6">
                    <ContactStep
                      form={form}
                      onRestoreFromProfile={restoreContactFromProfile}
                      hasProfile={!!(profile?.phone || profile?.responsible_name || profile?.email)}
                    />
                  </AccordionContent>
                </AccordionItem>
              </Accordion>

              <div className="border rounded-2xl px-4 py-5 bg-card/30">
                <LegalStep form={form} />
              </div>

              {/* Seletor: evento gratuito x evento com destaque */}
              <div className="space-y-3">
                <div className="space-y-1">
                  <h2 className="text-base font-bold text-foreground">Visibilidade do evento</h2>
                  <p className="text-sm text-muted-foreground">
                    Escolha como seu rolê será publicado. Com destaque, você vê os planos de visibilidade.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    aria-pressed={tipoAnuncio === "gratuito"}
                    onClick={() => setTipoAnuncio("gratuito")}
                    className={cn(
                      "rounded-2xl border p-4 text-left transition-all",
                      tipoAnuncio === "gratuito"
                        ? "border-primary ring-2 ring-primary/30 bg-primary/5"
                        : "border-border bg-card/30 hover:border-primary/40"
                    )}
                  >
                    <div className="font-bold text-foreground">Evento gratuito</div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Publicação normal na agenda, sem custo.
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-pressed={tipoAnuncio === "destaque"}
                    onClick={() => setTipoAnuncio("destaque")}
                    className={cn(
                      "rounded-2xl border p-4 text-left transition-all",
                      tipoAnuncio === "destaque"
                        ? "border-amber-400 ring-2 ring-amber-400/30 bg-amber-400/5"
                        : "border-border bg-card/30 hover:border-amber-400/40"
                    )}
                  >
                    <div className="font-bold text-foreground flex items-center gap-2">
                      <Crown className="h-4 w-4 text-amber-500" aria-hidden />
                      Evento com destaque
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Flyer em evidência no carrossel e mais alcance.
                    </p>
                  </button>
                </div>
              </div>

              {tipoAnuncio === "destaque" && (
                <DestaquePremiumSection
                  submitting={submitting}
                  eventTitle={form.watch("eventTitle")}
                  dismissed={false}
                  onDismissedChange={setDestaqueRecolhido}
                />
              )}
            </div>
          )}

          <div className="flex flex-wrap justify-between items-center gap-3 pt-8 border-t">
            <Button
              type="button"
              variant="outline"
              onClick={() => { setCurrentStep(prev => Math.max(prev - 1, 1)); window.scrollTo(0, 0); }}
              disabled={currentStep === 1}
              className="gap-2"
            >
              <ArrowLeft className="h-4 w-4" /> Voltar
            </Button>

            {currentStep < steps.length ? (
              <Button type="button" onClick={nextStep} className="gap-2 min-h-12 h-auto px-4 sm:px-6 font-bold">
                Continuar <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold min-h-12 h-auto px-4 py-2 sm:px-6 bg-amber-300 transition-colors enabled:hover:bg-amber-400 disabled:pointer-events-none disabled:bg-amber-200 disabled:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ring-offset-background"
              >
                {submitting ? (
                  <Loader2 aria-hidden="true" className="pointer-events-none h-4 w-4 shrink-0 animate-spin" stroke="#1A1A1A" />
                ) : (
                  <Send aria-hidden="true" className="pointer-events-none h-4 w-4 shrink-0" stroke="#1A1A1A" />
                )}
                <span style={{ color: "#1A1A1A", WebkitTextFillColor: "#1A1A1A" }}>Enviar</span>
              </button>
            )}
          </div>
        </form>
      </Form>
    </div>
  );
}

