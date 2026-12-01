import { describe, expect, it } from "vitest";
import { clampCrop, cropRect, initialCrop } from "@/lib/photo-crop";

describe("photo-crop", () => {
  it("keeps crop inside the photo", () => {
    const c = clampCrop(1000, 2000, { zoom: 3, cx: -1, cy: 5 });
    const r = cropRect(1000, 2000, c);
    expect(r.sx).toBeGreaterThanOrEqual(0);
    expect(r.sy + r.side).toBeLessThanOrEqual(2000 + 1e-6);
  });
  it("frames the top of tall portraits", () => {
    const c = initialCrop(1000, 2000);
    expect(c.cy).toBeLessThan(0.5);
    expect(c.zoom).toBeGreaterThan(1);
  });
  it("centers landscape and square photos", () => {
    expect(initialCrop(1000, 1000)).toEqual({ zoom: 1, cx: 0.5, cy: 0.5 });
    expect(initialCrop(2000, 1000).cx).toBe(0.5);
  });
  it("frames the known 648x1011 card tightly on the portrait", () => {
    const c = initialCrop(648, 1011);
    const r = cropRect(648, 1011, c);
    expect(r.side).toBeLessThan(300);
    expect(r.sy).toBeGreaterThan(150);
    expect(r.sy + r.side).toBeLessThan(520);
  });
});
