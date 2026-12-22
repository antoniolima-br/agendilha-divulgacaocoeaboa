import { describe, expect, it } from "vitest";
import { newsletterSubscribeSchema } from "./newsletter";

describe("inscrição no Canal VIP", () => {
  it.each([
    ["(21) 98765-4321", "5521987654321"],
    ["+55 21 98765-4321", "5521987654321"],
    ["(55) 98765-4321", "5555987654321"],
  ])("aceita só o WhatsApp %s com consentimento", (phone, normalized) => {
    expect(newsletterSubscribeSchema.parse({ phone, whatsappConsent: true })).toEqual({
      phone: normalized,
      whatsappConsent: true,
    });
  });

  it("exige um celular válido e autorização para receber mensagens", () => {
    expect(newsletterSubscribeSchema.safeParse({ phone: "", whatsappConsent: true }).success).toBe(false);
    expect(newsletterSubscribeSchema.safeParse({ phone: "21987654321", whatsappConsent: false }).success).toBe(false);
  });
});
