export const managedProfiles = [
  { value: "master", label: "Master" },
  { value: "senior", label: "Sênior" },
  { value: "comercial", label: "Admin · Comercial" },
  { value: "curadoria", label: "Admin · Curadoria" },
  { value: "financeiro", label: "Admin · Financeiro" },
  { value: "marketing", label: "Admin · MKT" },
  { value: "divulgador", label: "Divulgador" },
] as const;

export function assignableProfiles(isMaster: boolean) {
  // A Senior must not be able to create a peer who can later act on their behalf.
  return managedProfiles.filter(({ value }) => isMaster || (value !== "master" && value !== "senior"));
}
