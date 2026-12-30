import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";

const SITE_URL = "https://stackcard-one.vercel.app";

describe("robots and sitemap", () => {
  it("allows all crawlers and points at the sitemap", () => {
    expect(robots()).toEqual({
      rules: { userAgent: "*", allow: "/" },
      sitemap: `${SITE_URL}/sitemap.xml`,
    });
  });

  it("lists every route in the sitemap", () => {
    expect(sitemap().map((entry) => entry.url)).toEqual([
      `${SITE_URL}/`,
      `${SITE_URL}/fund`,
      `${SITE_URL}/card`,
      `${SITE_URL}/guard`,
      `${SITE_URL}/sandbox`,
      `${SITE_URL}/benchmarks`,
      `${SITE_URL}/mcp`,
    ]);
  });

  it("ships a 1200x630 PNG OG image at /og.png", () => {
    const ogPath = path.join(process.cwd(), "public", "og.png");
    expect(existsSync(ogPath)).toBe(true);
    const buffer = readFileSync(ogPath);
    expect(buffer.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
    expect(buffer.readUInt32BE(16)).toBe(1200);
    expect(buffer.readUInt32BE(20)).toBe(630);
  });

  it("ships the short demo video at /stackcard-ad.mp4", () => {
    const videoPath = path.join(process.cwd(), "public", "stackcard-ad.mp4");
    expect(existsSync(videoPath)).toBe(true);
    const buffer = readFileSync(videoPath);
    expect(buffer.length).toBeGreaterThan(0);
    expect(buffer.subarray(4, 8).toString("ascii")).toBe("ftyp");
  });

  it("ships the compressed web video under 3 MB with a poster image", () => {
    const videoPath = path.join(process.cwd(), "public", "stackcard-ad-web.mp4");
    expect(existsSync(videoPath)).toBe(true);
    const buffer = readFileSync(videoPath);
    expect(buffer.subarray(4, 8).toString("ascii")).toBe("ftyp");
    expect(buffer.length).toBeLessThan(3 * 1024 * 1024);

    const posterPath = path.join(process.cwd(), "public", "stackcard-ad-poster.jpg");
    expect(existsSync(posterPath)).toBe(true);
    const poster = readFileSync(posterPath);
    expect(poster.subarray(0, 2).toString("hex")).toBe("ffd8");
  });
});
