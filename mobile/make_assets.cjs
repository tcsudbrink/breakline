// Renders the app icon + splash from ../icon.svg (run: node make_assets.cjs, then npx capacitor-assets generate)
const sharp = require('sharp');
const fs = require('fs');
const svg = fs.readFileSync('../icon.svg');
(async () => {
  await sharp(svg, { density: 600 }).resize(1024, 1024).flatten({ background: '#0b1622' }).png().toFile('assets/icon-only.png');
  await sharp(svg, { density: 600 }).resize(1024, 1024).png().toFile('assets/icon-foreground.png');
  await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#0b1622' } }).png().toFile('assets/icon-background.png');
  const mark = await sharp(svg, { density: 600 }).resize(640, 640).png().toBuffer();
  for (const n of ['splash.png', 'splash-dark.png'])
    await sharp({ create: { width: 2732, height: 2732, channels: 4, background: '#0b1622' } }).composite([{ input: mark, gravity: 'center' }]).png().toFile(`assets/${n}`);
  console.log('assets ok');
})();
