import { describe, expect, it } from "vitest";
import { blitBgra } from "../src/helper/screenshot.ts";

function pixel(b: number, g: number, r: number, a: number): Buffer {
  return Buffer.from([b, g, r, a]);
}

describe("复合截图像素叠加", () => {
  it("按偏移复制并裁剪越界区域", () => {
    const canvas = Buffer.alloc(2 * 2 * 4, 0);
    const source = Buffer.concat([
      pixel(1, 1, 1, 255),
      pixel(2, 2, 2, 255),
      pixel(3, 3, 3, 255),
      pixel(4, 4, 4, 255),
    ]);

    blitBgra({
      canvas,
      canvasWidth: 2,
      canvasHeight: 2,
      source,
      sourceWidth: 2,
      sourceHeight: 2,
      offsetX: 1,
      offsetY: 1,
    });

    // 只有 source(0,0) 落在 canvas(1,1)，其余三个越界。
    expect(canvas[12]).toBe(1);
    expect(canvas.readUInt32LE(0)).toBe(0);
  });

  it("layered 源跳过 alpha 为 0 的像素", () => {
    const canvas = Buffer.alloc(1 * 1 * 4, 0);
    const source = pixel(9, 9, 9, 0);

    blitBgra({
      canvas,
      canvasWidth: 1,
      canvasHeight: 1,
      source,
      sourceWidth: 1,
      sourceHeight: 1,
      offsetX: 0,
      offsetY: 0,
      skipTransparent: true,
    });

    expect(canvas.readUInt32LE(0)).toBe(0);
  });

  it("非 layered 源复制 alpha 为 0 的像素", () => {
    const canvas = Buffer.alloc(1 * 1 * 4, 0);
    const source = pixel(9, 8, 7, 0);

    blitBgra({
      canvas,
      canvasWidth: 1,
      canvasHeight: 1,
      source,
      sourceWidth: 1,
      sourceHeight: 1,
      offsetX: 0,
      offsetY: 0,
    });

    expect(canvas.readUInt32LE(0)).toBe(source.readUInt32LE(0));
  });
});
