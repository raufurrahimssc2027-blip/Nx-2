import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const rootDir = process.cwd();
const iconSource = path.join(rootDir, 'assets', 'icon.png');

if (!fs.existsSync(iconSource)) {
  console.error('[Icons] Error: Source icon not found at', iconSource);
  process.exit(1);
}

console.log('[Icons] Generating Android & Web launcher icons from', iconSource);

const densities = [
  { name: 'mipmap-mdpi', size: 72, fgSize: 162, fgLogo: 146 },
  { name: 'mipmap-hdpi', size: 96, fgSize: 216, fgLogo: 194 },
  { name: 'mipmap-xhdpi', size: 144, fgSize: 324, fgLogo: 292 },
  { name: 'mipmap-xxhdpi', size: 192, fgSize: 432, fgLogo: 389 },
  { name: 'mipmap-xxxhdpi', size: 384, fgSize: 648, fgLogo: 584 }
];

const resDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'res');
const sharpFilter = '-filter Lanczos -define filter:blur=0.95 -unsharp 0x0.45+0.32+0.02 -strip';

densities.forEach(({ name, size, fgSize, fgLogo }) => {
  const targetDir = path.join(resDir, name);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }

  // 1. Standard ic_launcher.png (exact design preserved with high-DPI Lanczos sharpness)
  const launcherPath = path.join(targetDir, 'ic_launcher.png');
  execSync(`convert "${iconSource}" ${sharpFilter} -resize ${size}x${size} PNG32:"${launcherPath}"`);

  // 2. Round ic_launcher_round.png (circle-safe framing on crisp white canvas)
  const roundPath = path.join(targetDir, 'ic_launcher_round.png');
  const roundInner = Math.round(size * 0.92);
  const half = size / 2;
  execSync(
    `convert "${iconSource}" ${sharpFilter} -resize ${roundInner}x${roundInner} -gravity center -background "#FFFFFF" -extent ${size}x${size} -alpha set ` +
      `\\( +clone -alpha extract -fill black -colorize 100 -fill white -draw "circle ${half},${half} ${half},0" \\) ` +
      `-compose CopyOpacity -composite PNG32:"${roundPath}"`
  );

  // 3. Adaptive foreground ic_launcher_foreground.png (fits 66.7% Android safe zone cleanly)
  const fgPath = path.join(targetDir, 'ic_launcher_foreground.png');
  execSync(`convert "${iconSource}" ${sharpFilter} -resize ${fgLogo}x${fgLogo} -gravity center -background none -extent ${fgSize}x${fgSize} PNG32:"${fgPath}"`);

  console.log(`[Icons] Generated ${name} icons (${size}x${size}, fg: ${fgSize}x${fgSize})`);
});

// Legacy fallback splash PNGs (modern minimal light canvas; Android 12+ & SplashScreen plugin use adaptive vector splash_screen.xml)
const splashes = [
  { dir: 'drawable', w: 480, h: 320, logo: 128 },
  { dir: 'drawable-port-mdpi', w: 320, h: 480, logo: 128 },
  { dir: 'drawable-port-hdpi', w: 480, h: 800, logo: 192 },
  { dir: 'drawable-port-xhdpi', w: 720, h: 1280, logo: 288 },
  { dir: 'drawable-port-xxhdpi', w: 960, h: 1600, logo: 384 },
  { dir: 'drawable-port-xxxhdpi', w: 1280, h: 1920, logo: 512 },
  { dir: 'drawable-land-mdpi', w: 480, h: 320, logo: 128 },
  { dir: 'drawable-land-hdpi', w: 800, h: 480, logo: 192 },
  { dir: 'drawable-land-xhdpi', w: 1280, h: 720, logo: 288 },
  { dir: 'drawable-land-xxhdpi', w: 1600, h: 960, logo: 384 },
  { dir: 'drawable-land-xxxhdpi', w: 1920, h: 1280, logo: 512 }
];

splashes.forEach(({ dir, w, h, logo }) => {
  const targetDir = path.join(resDir, dir);
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const splashPath = path.join(targetDir, 'splash.png');
  execSync(`convert "${iconSource}" ${sharpFilter} -resize ${logo}x${logo} -gravity center -background "#F8FAFC" -extent ${w}x${h} "${splashPath}"`);
});
console.log('[Icons] Generated minimal fallback splash screens');

// Web / PWA / Capacitor icons (keep 1024x1024 full-res master for icon.png)
const publicDir = path.join(rootDir, 'public');
const capPublicDir = path.join(rootDir, 'android', 'app', 'src', 'main', 'assets', 'public');
[publicDir, capPublicDir].forEach((dir) => {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.copyFileSync(iconSource, path.join(dir, 'icon.png'));
  execSync(`convert "${iconSource}" ${sharpFilter} -resize 192x192 PNG32:"${path.join(dir, 'icon-192.png')}"`);
  execSync(`convert "${iconSource}" ${sharpFilter} -resize 128x128 PNG32:"${path.join(dir, 'favicon.png')}"`);
  execSync(`convert "${iconSource}" ${sharpFilter} -resize 64x64 "${path.join(dir, 'favicon.ico')}"`);
});

console.log('[Icons] All high-resolution launcher icons & splashes generated successfully!');
