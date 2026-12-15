const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');

const ALLOWED_EXTENSIONS = new Set(['.mp4', '.mov', '.m4v']);
const VALID_GRAVITIES = new Set(['fill', 'fit', 'stretch']);

const WALLPAPER_CATALOG = [
  {
    id: 'aurora-forest',
    title: 'Aurora Boreal',
    category: 'Naturaleza',
    sizeLabel: '6.3 MB',
    accent: 'from-emerald-500/30 via-cyan-500/20 to-slate-900',
    url: 'https://assets.mixkit.co/videos/43187/43187-720.mp4',
  },
  {
    id: 'space-cosmos',
    title: 'Cosmos Profundo',
    category: 'Espacio',
    sizeLabel: '5.9 MB',
    accent: 'from-indigo-500/30 via-purple-500/20 to-slate-900',
    url: 'https://assets.mixkit.co/videos/18791/18791-720.mp4',
  },
  {
    id: 'abstract-flow',
    title: 'Flujo Abstracto',
    category: 'Abstracto',
    sizeLabel: '5.4 MB',
    accent: 'from-fuchsia-500/30 via-cyan-500/20 to-slate-900',
    url: 'https://assets.mixkit.co/videos/31497/31497-720.mp4',
  },
  {
    id: 'nature-calm',
    title: 'Naturaleza Viva',
    category: 'Naturaleza',
    sizeLabel: '4.8 MB',
    accent: 'from-teal-500/30 via-emerald-500/20 to-slate-900',
    url: 'https://assets.mixkit.co/videos/2213/2213-720.mp4',
  },
  {
    id: 'city-night',
    title: 'Ciudad Nocturna',
    category: 'Urbano',
    sizeLabel: '7.3 MB',
    accent: 'from-amber-500/30 via-rose-500/20 to-slate-900',
    url: 'https://assets.mixkit.co/videos/49845/49845-720.mp4',
  },
  {
    id: 'snow-forest',
    title: 'Bosque Nevado',
    category: 'Invierno',
    sizeLabel: '14.2 MB',
    accent: 'from-sky-400/30 via-blue-500/20 to-slate-900',
    url: 'https://assets.mixkit.co/videos/28157/28157-720.mp4',
  },
];

function isValidVideoFile(filePath) {
  if (typeof filePath !== 'string' || !filePath.trim()) return false;
  const ext = path.extname(filePath).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext);
}

function sanitizeWallpaperConfig(raw = {}) {
  const input = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: input.enabled === true,
    videoPath: typeof input.videoPath === 'string' ? input.videoPath : '',
    gravity: VALID_GRAVITIES.has(input.gravity) ? input.gravity : 'fill',
    smartPause: input.smartPause !== false,
    activeCatalogId: typeof input.activeCatalogId === 'string' ? input.activeCatalogId : '',
  };
}

function getCatalogFilePath(id, destDir) {
  const safeId = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '');
  return path.join(destDir, `${safeId}.mp4`);
}

function getCatalogWithStatus(destDir) {
  return WALLPAPER_CATALOG.map((item) => {
    const localPath = getCatalogFilePath(item.id, destDir);
    let downloaded = false;
    try {
      if (fs.existsSync(localPath)) {
        const stat = fs.statSync(localPath);
        downloaded = stat.isFile() && stat.size > 0;
      }
    } catch {
      downloaded = false;
    }
    return {
      ...item,
      downloaded,
      localPath: downloaded ? localPath : '',
    };
  });
}

function downloadFileWithRedirects(targetUrl, tmpPath, onProgress, redirectsLeft = 5) {
  return new Promise((resolve, reject) => {
    const client = targetUrl.startsWith('https:') ? https : http;
    const req = client.get(targetUrl, { timeout: 20000 }, (res) => {
      if (
        res.statusCode >= 300 &&
        res.statusCode < 400 &&
        res.headers.location &&
        redirectsLeft > 0
      ) {
        res.resume();
        const nextUrl = new URL(res.headers.location, targetUrl).toString();
        downloadFileWithRedirects(nextUrl, tmpPath, onProgress, redirectsLeft - 1)
          .then(resolve)
          .catch(reject);
        return;
      }

      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }

      const totalBytes = Number(res.headers['content-length'] || 0);
      let receivedBytes = 0;
      let lastPct = -1;
      const out = fs.createWriteStream(tmpPath);

      res.on('data', (chunk) => {
        receivedBytes += chunk.length;
        if (typeof onProgress === 'function' && totalBytes > 0) {
          const pct = Math.min(99, Math.floor((receivedBytes / totalBytes) * 100));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress(pct);
          }
        }
      });

      out.on('finish', () => {
        out.close(() => {
          if (typeof onProgress === 'function') onProgress(100);
          resolve();
        });
      });

      out.on('error', (err) => {
        res.destroy();
        reject(err);
      });

      res.on('error', (err) => {
        out.destroy();
        reject(err);
      });

      res.pipe(out);
    });

    req.on('timeout', () => {
      req.destroy(new Error('Tiempo de espera agotado al descargar el video'));
    });

    req.on('error', reject);
  });
}

async function downloadCatalogItem(id, destDir, options = {}) {
  const item = WALLPAPER_CATALOG.find((entry) => entry.id === id);
  if (!item) {
    return { ok: false, error: 'Video no encontrado en el catálogo' };
  }

  fs.mkdirSync(destDir, { recursive: true });
  const filePath = getCatalogFilePath(item.id, destDir);
  const tmpPath = `${filePath}.tmp`;
  const url = options.overrideUrl || item.url;

  try {
    await downloadFileWithRedirects(url, tmpPath, options.onProgress);
    fs.renameSync(tmpPath, filePath);
    return { ok: true, id: item.id, filePath };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    return { ok: false, id: item.id, error: err.message || 'Error al descargar' };
  }
}

function deleteCatalogItem(id, destDir) {
  const filePath = getCatalogFilePath(id, destDir);
  try {
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
      return { deleted: true, filePath };
    }
    return { deleted: false, filePath };
  } catch (err) {
    return { deleted: false, error: err.message };
  }
}

module.exports = {
  WALLPAPER_CATALOG,
  isValidVideoFile,
  sanitizeWallpaperConfig,
  getCatalogFilePath,
  getCatalogWithStatus,
  downloadCatalogItem,
  deleteCatalogItem,
};
