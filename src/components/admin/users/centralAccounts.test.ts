import { describe, expect, it } from "vitest";
import { accountProfile, accountSubprofile, canBulkChange, canChangeAccount, inAccountTab, type Account } from "./centralAccounts";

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

  it("permite à Curadoria apenas aprovar cadastros elegíveis; leitura não oferece mutações", () => {
    expect(canBulkChange(pending, "approve", "actor", false, false, true)).toBe(true);
    expect(canBulkChange(senior, "approve", "actor", false, false, true)).toBe(false);
    expect(canBulkChange(pending, "suspend", "actor", false, false, true)).toBe(false);
    expect(canBulkChange(pending, "vip_add", "actor", false, false, true)).toBe(false);
    expect(canBulkChange(pending, "approve", "actor", false, false, false)).toBe(false);
  });

  it("impede o Sênior de alterar a liderança e impede alterações na própria conta", () => {
    expect(canChangeAccount(senior, "actor", false)).toBe(false);
    expect(canChangeAccount(master, "actor", false)).toBe(false);
    expect(canChangeAccount(senior, "actor", true)).toBe(true);
    expect(canChangeAccount(master, master.id, true)).toBe(false);
  });
});
