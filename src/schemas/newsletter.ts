import { z } from "zod";
import { isValidBrazilianMobile, normalizePhone } from "@/lib/whatsapp";

export const newsletterSubscribeSchema = z.object({
  phone: z
    .string()
    .refine(isValidBrazilianMobile, "Informe um celular brasileiro válido")
    .transform((phone) => {
      const digits = phone.replace(/\D/g, "");
      return digits.length === 11 ? `55${digits}` : normalizePhone(phone);
    }),
  whatsappConsent: z.boolean().refine((accepted) => accepted, "Autorize o recebimento de mensagens para entrar no Canal VIP."),
});

export type NewsletterSubscribeInput = z.infer<typeof newsletterSubscribeSchema>;
