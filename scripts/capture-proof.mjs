import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const root = path.resolve('dist');
const proofDir = path.resolve('proof');
const basePath = '/sub/path';
const port = Number(process.env.PORT || '8123');

fs.mkdirSync(proofDir, { recursive: true });

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.webm': 'video/webm',
};

function serve() {
  const server = http.createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    if (!url.startsWith(basePath)) {
      res.statusCode = 404;
      res.end('not found');
      return;
    }
    let rel = url.slice(basePath.length) || '/';
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(root, rel.replace(/^\/+/, ''));
    if (!file.startsWith(root)) {
      res.statusCode = 403;
      res.end('forbidden');
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.statusCode = 404;
        res.end('not found');
        return;
      }
      res.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function instrument(page, issues) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') issues.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => issues.push(`pageerror: ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 400) issues.push(`response: ${res.status()} ${res.url()}`);
  });
}

async function waitReady(page) {
  await page.goto(`http://127.0.0.1:${port}${basePath}/`, { waitUntil: 'networkidle' });
}

async function startGame(page) {
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !!window.__fathom);
  await page.evaluate(() => window.__fathom.startNow());
}

async function captureStill(browser, file, setup) {
  const issues = [];
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  await instrument(page, issues);
  await waitReady(page);
  await setup(page);
  await page.screenshot({ path: path.join(proofDir, file) });
  await context.close();
  return issues;
}

async function captureVideo(browser, file, setup, durationMs = 2600) {
  const issues = [];
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: proofDir, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  await instrument(page, issues);
  await waitReady(page);
  await setup(page);
  await page.waitForTimeout(durationMs);
  const video = page.video();
  await context.close();
  const from = await video.path();
  const to = path.join(proofDir, file);
  if (fs.existsSync(to)) fs.rmSync(to);
  fs.renameSync(from, to);
  return issues;
}

const server = await serve();
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const issues = [];

issues.push(
  ...(await captureStill(browser, 'title.png', async () => {
    // Title screen on load.
  })),
);

issues.push(
  ...(await captureStill(browser, 'gameplay.png', async (page) => {
    await startGame(page);
    await page.evaluate(() => {
      window.__fathom.setPlayerTile(17, 13);
      window.__fathom.setBrightness(0.45);
      window.__fathom.setPredatorTile('gloam', 24, 13, true);
      window.__fathom.triggerSonar();
    });
    await page.waitForTimeout(450);
  })),
);

issues.push(
  ...(await captureStill(browser, 'game-over.png', async (page) => {
    await startGame(page);
    await page.evaluate(() => {
      window.__fathomGame.score = 680;
      window.__fathomGame.depth = 3;
      window.__fathom.forceGameOver();
    });
    await page.waitForTimeout(150);
  })),
);

issues.push(
  ...(await captureVideo(browser, 'sonar.webm', async (page) => {
    await startGame(page);
    await page.evaluate(() => {
      window.__fathom.setPlayerTile(17, 13);
      window.__fathom.setBrightness(0.35);
      window.__fathom.setPredatorTile('gloam', 24, 11, false);
      window.__fathom.triggerSonar();
    });
  })),
);

issues.push(
  ...(await captureVideo(browser, 'hunt.webm', async (page) => {
    await startGame(page);
    await page.evaluate(() => {
      window.__fathom.setPlayerTile(17, 13);
      window.__fathom.setBrightness(1);
      const predator = window.__fathomGame.predators.find((entry) => entry.type === 'lantern');
      if (predator) {
        window.__fathom.setPredatorTile('lantern', 22, 13, false);
        predator.state = 'chase';
        predator.fixTile = window.__fathomGame.maze.spawnTile;
        predator.detectionFlash = 0.5;
      }
    });
    await page.waitForTimeout(500);
    await page.keyboard.press('Shift');
    await page.keyboard.down('ArrowLeft');
    await page.waitForTimeout(900);
    await page.keyboard.up('ArrowLeft');
    await page.keyboard.down('ArrowUp');
    await page.waitForTimeout(900);
    await page.keyboard.up('ArrowUp');
  })),
);

await browser.close();
await new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));

if (issues.length > 0) {
  throw new Error(`Verification failed:\n${issues.join('\n')}`);
}

console.log('Proof captured in proof/');
