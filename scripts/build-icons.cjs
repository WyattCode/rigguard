// Renders build/icon.svg into all app icon assets. The tile fills the canvas, as Windows icons do.
// build/icon-small.svg is the simplified drawing used up to 32px. build/icon-layers holds the
// unmasked layers for Apple's Icon Composer.
// Run with: npm run icons   (electron scripts/build-icons.cjs)
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SIZE = 1024;
// Every size Windows asks for at 100% to 250% scaling, so none has to be resampled.
const ICO_SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256];
const SMALL_UP_TO = 32;

function buildDib(bgra, w, h) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(w, 4);
  header.writeInt32LE(h * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(0, 16);
  const xorSize = w * h * 4;
  const andRow = Math.ceil(w / 32) * 4;
  const andSize = andRow * h;
  header.writeUInt32LE(xorSize + andSize, 20);
  const xor = Buffer.alloc(xorSize);
  for (let y = 0; y < h; y++) {
    bgra.copy(xor, y * w * 4, (h - 1 - y) * w * 4, (h - y) * w * 4);
  }
  const and = Buffer.alloc(andSize);
  return Buffer.concat([header, xor, and]);
}

function buildIco(frames) {
  const dir = Buffer.alloc(6 + 16 * frames.length);
  dir.writeUInt16LE(0, 0);
  dir.writeUInt16LE(1, 2);
  dir.writeUInt16LE(frames.length, 4);
  let offset = dir.length;
  frames.forEach((f, i) => {
    const o = 6 + i * 16;
    const dim = f.size >= 256 ? 0 : f.size;
    dir.writeUInt8(dim, o);
    dir.writeUInt8(dim, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(f.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += f.data.length;
  });
  return Buffer.concat([dir, ...frames.map((f) => f.data)]);
}

// nativeImage bitmaps may be premultiplied; DIB icon frames need straight alpha.
function ensureStraightAlpha(buf) {
  let semi = 0;
  let premul = true;
  for (let i = 0; i < buf.length; i += 4) {
    const a = buf[i + 3];
    if (a > 0 && a < 255) {
      semi++;
      if (buf[i] > a || buf[i + 1] > a || buf[i + 2] > a) {
        premul = false;
        break;
      }
    }
  }
  if (!premul || semi === 0) return buf;
  const out = Buffer.from(buf);
  for (let i = 0; i < out.length; i += 4) {
    const a = out[i + 3];
    if (a > 0 && a < 255) {
      out[i] = Math.min(255, Math.round((out[i] * 255) / a));
      out[i + 1] = Math.min(255, Math.round((out[i + 1] * 255) / a));
      out[i + 2] = Math.min(255, Math.round((out[i + 2] * 255) / a));
    }
  }
  return out;
}

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();

app.whenReady().then(async () => {
  try {
    const win = new BrowserWindow({
      width: SIZE,
      height: SIZE,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      webPreferences: { offscreen: true, backgroundThrottling: false }
    });
    const render = async (name) => {
      const svg = fs.readFileSync(path.join(ROOT, 'build', name), 'utf8');
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}svg{display:block;width:${SIZE}px;height:${SIZE}px}</style></head><body>${svg}</body></html>`;
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      await new Promise((r) => setTimeout(r, 600));
      const shot = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE });
      const sz = shot.getSize();
      if (shot.isEmpty() || sz.width !== SIZE || sz.height !== SIZE) {
        throw new Error(`unexpected capture of ${name}: empty=${shot.isEmpty()} size=${sz.width}x${sz.height}`);
      }
      return shot;
    };
    const captured = await render('icon.svg');
    const capturedSmall = await render('icon-small.svg');

    for (const d of ['build', 'public', path.join('src', 'assets')]) {
      fs.mkdirSync(path.join(ROOT, d), { recursive: true });
    }

    fs.writeFileSync(path.join(ROOT, 'build', 'icon.png'), captured.toPNG());
    console.log('wrote build/icon.png');

    const frames = [];
    for (const s of ICO_SIZES) {
      const source = s <= SMALL_UP_TO ? capturedSmall : captured;
      const resized = source.resize({ width: s, height: s, quality: 'best' });
      if (s >= 256) {
        const png = resized.toPNG();
        frames.push({ size: s, data: png });
        fs.writeFileSync(path.join(ROOT, 'public', 'icon.png'), png);
        console.log('wrote public/icon.png');
      } else {
        const bmp = ensureStraightAlpha(resized.toBitmap());
        frames.push({ size: s, data: buildDib(bmp, s, s) });
        if (s === 128) {
          fs.writeFileSync(path.join(ROOT, 'src', 'assets', 'icon.png'), resized.toPNG());
          console.log('wrote src/assets/icon.png');
        }
      }
    }

    fs.writeFileSync(path.join(ROOT, 'build', 'icon.ico'), buildIco(frames));
    console.log('wrote build/icon.ico');
    console.log('ICON_BUILD_OK');
    app.exit(0);
  } catch (e) {
    console.error('ICON_BUILD_FAILED', e);
    app.exit(1);
  }
});
