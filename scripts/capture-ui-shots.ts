import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "playwright";

/**
 * Capture live StackCard web-app screenshots for the README.
 *
 * Usage: npm run shots
 * Override the target site with STACKCARD_SITE_URL when needed.
 *
 * Viewport is 1440x900 in the site's rendered dark theme. Screenshots are
 * viewport-only (not full page). Pages whose key proof sits below the fold are
 * scrolled so the proof is visible below the 64px sticky navbar.
 */

const BASE_URL = (process.env.STACKCARD_SITE_URL ?? "https://stackcard-one.vercel.app").replace(
  /\/$/,
  "",
);
const OUT_DIR = path.resolve(process.cwd(), "docs/assets");
const VIEWPORT = { width: 1440, height: 900 };
const STICKY_NAV_HEIGHT = 64;

type Shot = {
  file: string;
  route: string;
  /** Scroll the page so the proof section is visible in the 900px viewport. */
  prepare: (page: Page) => Promise<void>;
};

async function waitForAnimationsToSettle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const running = document.getAnimations().filter((animation) => animation.playState === "running");
      if (running.length === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  });
  await page.waitForTimeout(400);
}

async function scrollToTop(page: Page): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  await waitForAnimationsToSettle(page);
}

async function scrollBelowNavTo(page: Page, selector: string): Promise<void> {
  await scrollToTop(page);
  const scrollY = await page.locator(selector).first().evaluate((element, navHeight) => {
    const rect = element.getBoundingClientRect();
    return Math.max(0, rect.top + window.scrollY - navHeight);
  }, STICKY_NAV_HEIGHT);
  await page.evaluate((y) => window.scrollTo(0, y), scrollY);
  await waitForAnimationsToSettle(page);
}

const SHOTS: Shot[] = [
  {
    file: "ui-landing.png",
    route: "/",
    // Keep the hero headline below the sticky navbar and let the Verified strip enter the fold.
    prepare: (page) => scrollBelowNavTo(page, ".hero-title"),
  },
  {
    file: "ui-fund.png",
    route: "/fund",
    // Show the full payment heading, chain picker, and Live Relay quote panel.
    prepare: (page) => scrollBelowNavTo(page, ".page-title"),
  },
  {
    file: "ui-guard.png",
    route: "/guard",
    // The active anti-fraud rules panel is below the fold; align its section card cleanly.
    prepare: (page) => scrollBelowNavTo(page, ".selector-bar"),
  },
  {
    file: "ui-benchmarks.png",
    route: "/benchmarks",
    // First viewport already shows the run metadata and Part A benchmark summary.
    prepare: scrollToTop,
  },
];

async function captureShot(browser: Awaited<ReturnType<typeof chromium.launch>>, shot: Shot) {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    colorScheme: "dark",
    locale: "en-US",
  });
  const page = await context.newPage();
  try {
    const response = await page.goto(`${BASE_URL}${shot.route}`, {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    if (!response || !response.ok()) {
      throw new Error(
        `${shot.route} returned ${response ? response.status() : "no response"}`,
      );
    }
    await page.locator("h1").first().waitFor({ state: "visible", timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready);
    await scrollToTop(page);
    await shot.prepare(page);
    const outputPath = path.join(OUT_DIR, shot.file);
    await page.screenshot({
      path: outputPath,
      type: "png",
      fullPage: false,
      animations: "disabled",
    });
    console.log(`captured ${shot.file} (${shot.route})`);
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  await mkdir(OUT_DIR, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  try {
    for (const shot of SHOTS) {
      await captureShot(browser, shot);
    }
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
