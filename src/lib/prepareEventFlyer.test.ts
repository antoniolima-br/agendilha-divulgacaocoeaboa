import { afterEach, describe, expect, it, vi } from "vitest";
import { prepareEventFlyer } from "./prepareEventFlyer";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("prepareEventFlyer", () => {
  it("encaixa uma arte quadrada sem deformar, respeita o limite e reaproveita a saída", async () => {
    const decode = vi.fn().mockResolvedValue(undefined);
    const drawImage = vi.fn();
    const fillRect = vi.fn();
    const context = { drawImage, fillRect };
    let output = new Blob([new Uint8Array(500_000)], { type: "image/webp" });
    const toBlob = vi.fn((callback: BlobCallback, mime: string) => {
      callback(mime === "image/webp" ? output : new Blob(["jpeg"], { type: mime }));
    });
    const canvas = { width: 0, height: 0, getContext: () => context, toBlob };
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: () => "blob:original", revokeObjectURL });
    vi.stubGlobal("Image", class {
      naturalWidth = 2400;
      naturalHeight = 2400;
      decode = decode;
    });
    vi.spyOn(document, "createElement").mockReturnValue(canvas as unknown as HTMLElement);

    const flyer = await prepareEventFlyer(new File(["original"], "arte.png", { type: "image/png" }));
    expect([canvas.width, canvas.height]).toEqual([1080, 1920]);
    expect(fillRect).toHaveBeenCalledWith(0, 0, 1080, 1920);
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 420, 1080, 1080);
    expect(toBlob).toHaveBeenNthCalledWith(1, expect.any(Function), "image/webp", 0.82);
    expect(flyer.type).toBe("image/jpeg");
    expect(flyer.size).toBeLessThan(500_000);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:original");
    output = new Blob(["webp"], { type: "image/webp" });
    expect(await prepareEventFlyer(flyer)).toBe(flyer);
    expect(decode).toHaveBeenCalledTimes(1);
  });
});
