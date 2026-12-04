import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { getAdPhotoUrls, AD_PHOTO_URL_TTL_SECONDS } from "@/lib/adPhotos";

/** Renova os links antes do vencimento e não os reutiliza entre contas. */
export function useAdPhotoUrls(paths: string[]) {
  const { user, loading } = useAuth();
  const chave = [...paths].sort().join("|");
  const refreshMs = (AD_PHOTO_URL_TTL_SECONDS - 60) * 1000;
  return useQuery({
    queryKey: ["ad-photo-urls", user?.id, chave],
    enabled: !loading && paths.length > 0,
    staleTime: refreshMs,
    gcTime: refreshMs,
    refetchInterval: refreshMs,
    queryFn: () => getAdPhotoUrls(paths),
  });
}

/** Primeira foto do anúncio (capa) — undefined quando não há foto. */
export function useAdCoverUrl(paths: string[]): string | undefined {
  const { data } = useAdPhotoUrls(paths.slice(0, 1));
  return paths[0] ? data?.[paths[0]] : undefined;
}
