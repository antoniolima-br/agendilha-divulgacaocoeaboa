import { describe, expect, it } from "vitest";
import { accountProfile, accountSubprofile, accountStatuses, canBulkChange, canChangeAccount, canRejectRegistration, inAccountTab, type Account } from "./centralAccounts";

const pending: Account = {
  id: "target", email: null, phone: null, responsible_name: "Pessoa", address_neighborhood: null,
  system_roles: ["divulgador"], is_admin: false, is_master: false, access_state: "pending",
  is_registered: false, pending_request: true, vip: false, source: "WhatsApp",
  created_at: "2026-12-23T12:00:00Z", last_sign_in_at: null,
};

const senior: Account = { ...pending, system_roles: ["senior"], is_admin: true, pending_request: false };
const master: Account = { ...senior, system_roles: ["master"], is_master: true };

describe("Central de Usuários", () => {
  it("filtra VIP como tag sem mudar o perfil nem retirar a conta da aba original", () => {
    const vip = { ...pending, vip: true };
    expect(inAccountTab(vip, "vip")).toBe(true);
    expect(inAccountTab(vip, "promoters")).toBe(true);
    expect(inAccountTab(pending, "vip")).toBe(false);
    expect(accountProfile(vip)).toBe("Divulgador");
  });

  it("separa perfil e subperfil administrativo", () => {
    const marketing = { ...senior, system_roles: ["marketing"] };
    expect(inAccountTab(marketing, "administrators")).toBe(true);
    expect(accountProfile(marketing)).toBe("Admin");
    expect(accountSubprofile(marketing)).toBe("MKT");
  });

  it("permite à Curadoria aprovar cadastros elegíveis sem oferecer ações de gestão", () => {
    expect(canBulkChange(pending, "approve", "actor", false, false, true)).toBe(true);
    expect(canBulkChange(senior, "approve", "actor", false, false, true)).toBe(false);
    expect(canBulkChange(pending, "suspend", "actor", false, false, true)).toBe(false);
    expect(canBulkChange(pending, "vip_add", "actor", false, false, true)).toBe(false);
    expect(canBulkChange(pending, "approve", "actor", false, false, false)).toBe(false);
  });

  it("permite a recusa de pendências de terceiros somente para quem pode decidir", () => {
    const activeWithRequest: Account = { ...pending, access_state: "active" };
    const activeWithoutRequest: Account = { ...activeWithRequest, pending_request: false };
    expect(inAccountTab(activeWithRequest, "registered")).toBe(true);
    expect(canRejectRegistration(pending, "actor", true)).toBe(true);
    expect(canRejectRegistration(activeWithRequest, "actor", true)).toBe(true);
    expect(canRejectRegistration(activeWithoutRequest, "actor", true)).toBe(false);
    expect(canRejectRegistration(pending, "actor", false)).toBe(false);
    expect(canRejectRegistration({ ...senior, pending_request: true }, "actor", true)).toBe(false);
  });

  it("não oferece decisões próprias nem reapresenta uma conta recusada nas pendências", () => {
    const refused: Account = { ...pending, system_roles: [], is_registered: true, access_state: "inactive", pending_request: false };
    expect(canRejectRegistration(pending, pending.id, true)).toBe(false);
    expect(canBulkChange(pending, "approve", pending.id, false, false, true)).toBe(false);
    expect(inAccountTab(refused, "registered")).toBe(true);
    expect(accountStatuses[refused.access_state]).toBe("Inativo");
    expect(canRejectRegistration(refused, "actor", true)).toBe(false);
  });

  it("impede o Sênior de alterar a liderança e impede alterações na própria conta", () => {
    expect(canChangeAccount(senior, "actor", false)).toBe(false);
    expect(canChangeAccount(master, "actor", false)).toBe(false);
    expect(canChangeAccount(senior, "actor", true)).toBe(true);
    expect(canChangeAccount(master, master.id, true)).toBe(false);
  });
});
