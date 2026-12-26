export const FLYER_WIDTH = 1080;
export const FLYER_HEIGHT = 1920;
export const FLYER_MAX_BYTES = 500_000;

export class FlyerPreparationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FlyerPreparationError";
  }
}

// Reuse only files made by this module, never originals that happen to have the same name.
const preparedFlyers = new WeakSet<File>();

export async function prepareEventFlyer(source: Blob): Promise<File> {
  if (source instanceof File && preparedFlyers.has(source)) return source;
  const url = URL.createObjectURL(source);
  try {
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch {
      throw new FlyerPreparationError("Não foi possível ler a imagem do flyer. Escolha um JPEG, PNG ou WebP válido.");
    }
    const canvas = document.createElement("canvas");
    canvas.width = FLYER_WIDTH;
    canvas.height = FLYER_HEIGHT;
    const context = canvas.getContext("2d");
    if (!context || !image.naturalWidth || !image.naturalHeight) {
      throw new FlyerPreparationError("O navegador não conseguiu preparar a imagem do flyer.");
    }
    const scale = Math.min(FLYER_WIDTH / image.naturalWidth, FLYER_HEIGHT / image.naturalHeight);
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    context.fillStyle = "#171717";
    context.fillRect(0, 0, FLYER_WIDTH, FLYER_HEIGHT);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, (FLYER_WIDTH - width) / 2, (FLYER_HEIGHT - height) / 2, width, height);

    for (const quality of [0.82, 0.77, 0.72, 0.65, 0.55, 0.43, 0.3, 0.18, 0.08]) {
      for (const type of ["image/webp", "image/jpeg"]) {
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
        if (blob?.type === type && blob.size < FLYER_MAX_BYTES) {
          const flyer = new File([blob], type === "image/webp" ? "flyer.webp" : "flyer.jpg", { type });
          preparedFlyers.add(flyer);
          return flyer;
        }
      }
    }
    throw new FlyerPreparationError("Não foi possível reduzir o flyer para menos de 500 KB. Escolha outra imagem.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
