import {findShortestRoute} from './src/utils/dijkstra';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';

const PORT = Number(process.env.PORT ?? 3199);
const IS_PROD = process.env.NODE_ENV === 'production' || process.argv.includes('--production');
const ROOT_DIR = process.cwd();
const UPLOADS_DIR = path.resolve(ROOT_DIR, 'uploads');
const CONFIG_PATH = path.resolve(ROOT_DIR, 'firebase-applet-config.json');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

let firebaseApiKey = '';
try {
  if (fs.existsSync(CONFIG_PATH)) {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as { apiKey?: string };
    firebaseApiKey = raw.apiKey ?? '';
  }
} catch {
  firebaseApiKey = '';
}

const ALLOWED_FLOOR_PLAN_EXTS = new Set(['.png', '.jpg', '.jpeg', '.pdf', '.svg']);
const ALLOWED_PHOTO_EXTS = new Set(['.png', '.jpg', '.jpeg']);
const SAFE_FILENAME_RE = /^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|pdf|svg)$/;

const EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.svg': 'image/svg+xml',
};

function hasValidMagicBytes(buffer: Buffer, ext: string): boolean {
  if (buffer.length < 4) return false;
  if (ext === '.png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (ext === '.jpg' || ext === '.jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (ext === '.pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (ext === '.svg') {
    const text = buffer.toString('utf8').trim();
    if (!/<svg[\s>]/i.test(text)) return false;
    // Reject active script content or dangerous handlers inside uploaded SVGs
    if (
      /<script[\s>]/i.test(text) ||
      /<foreignObject[\s>]/i.test(text) ||
      /\bon[a-z]+\s*=/i.test(text) ||
      /javascript\s*:/i.test(text)
    ) {
      return false;
    }
    return true;
  }
  return false;
}

async function verifyBearerUser(req: Request): Promise<{ uid: string; email?: string; emailVerified?: boolean } | null> {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const idToken = header.slice('Bearer '.length).trim();
  if (!idToken || !firebaseApiKey) return null;

  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(8000),
      }
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const u = data.users?.[0];
    if (!u?.localId) return null;
    return { uid: u.localId, email: u.email, emailVerified: u.emailVerified };
  } catch {
    return null;
  }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 10 * 1024 * 1024, // 10 MB hard ceiling
    files: 1,
  },
});

function resolveSafeUploadPath(filename: string): string | null {
  if (!SAFE_FILENAME_RE.test(filename)) return null;
  const resolved = path.resolve(UPLOADS_DIR, filename);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) return null;
  return resolved;
}

async function isPlanAdmin(req: Request, user: Awaited<ReturnType<typeof verifyBearerUser>>) {
  if (!user?.emailVerified) return false;
  if (user.email === 'amruthsu725@gmail.com') return true;
  const {projectId, firestoreDatabaseId} = JSON.parse(fs.readFileSync(CONFIG_PATH,'utf8'));
  const url = 'https://firestore.googleapis.com/v1/projects/' + projectId + '/databases/' +
    (firestoreDatabaseId || '(default)') + '/documents/admins/' + encodeURIComponent(user.uid);
  const response = await fetch(url, {headers:{Authorization:req.headers.authorization!}, signal:AbortSignal.timeout(8000)});
  return response.ok;
}

let analysing = false;
let transcribing = false;
export async function createApp() {
  const app = express();
  app.disable('x-powered-by');
  // Local Windows fallback. Only accept same-origin PCM from the loopback app.
  app.post('/api/voice/local', express.raw({type:'application/octet-stream',limit:384000}), (req,res)=>{
    res.set('Cache-Control','no-store');
    if (process.platform !== 'win32' ||
        !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '') ||
        !['localhost','127.0.0.1','[::1]'].includes(req.hostname) ||
        req.headers.origin !== req.protocol+'://'+req.headers.host) {
      res.sendStatus(403); return;
    }
    if (!Buffer.isBuffer(req.body) || req.body.length < 3200 || req.body.length % 2) {
      res.sendStatus(400); return;
    }
    if (transcribing) { res.sendStatus(429); return; }
    const script=fs.readFileSync(path.join(ROOT_DIR,'voice-reader.ps1'),'utf8');
    transcribing = true;
    const child=execFile('powershell.exe',
      ['-NoProfile','-NonInteractive','-Command',script],
      {timeout:12000,windowsHide:true},(error,stdout)=>{
        transcribing=false;
        if (res.destroyed) return;
        if (error) { res.sendStatus(503); return; }
        res.json({text:stdout.trim()});
      });
    child.stdin?.on('error',()=>child.kill());
    child.stdin?.end(req.body);
    res.on('close',()=>{if (!res.writableEnded) child.kill()});
  });
  app.use(express.json({ limit: '1mb' }));
  // Stateless solver. The authenticated Firestore client supplies its current
  // graph snapshot, never credentials, image data or facility submissions.
  app.post('/api/route',(req,res)=>{
    const {start,destination,nodes,edges,floors,simulation,wheelchairAccessible}=req.body??{};
    if(typeof start!=='string'||typeof destination!=='string'||!Array.isArray(nodes)||!Array.isArray(edges)||
      !Array.isArray(floors)||nodes.length>2000||edges.length>6000||!simulation||
      typeof simulation.emergencyMode!=='boolean'||typeof wheelchairAccessible!=='boolean'){
      res.status(400).json({error:'Invalid route request'});return;
    }
    try{
      for(const key of ['blockedEdgeIds','hazardNodeIds','unavailableExitIds']){
        const list=simulation[key];
        if(list!==undefined&&(!Array.isArray(list)||list.some(id=>typeof id!=='string'))){
          res.status(400).json({error:'Invalid route restrictions'});return;
        }
      }
      if(nodes.some(n=>typeof n?.id!=='string'||typeof n.name!=='string'||!Number.isFinite(n.floor)||
          !Number.isFinite(n.x)||!Number.isFinite(n.y))||
        edges.some(e=>typeof e?.id!=='string'||typeof e.from!=='string'||typeof e.to!=='string')){
        res.status(400).json({error:'Invalid navigation graph'});return;
      }
      res.setHeader('Cache-Control','no-store');
      const mode=simulation.emergencyMode?'emergency':wheelchairAccessible?'accessible':'normal';
      const result=findShortestRoute(start,destination,{mode,wheelchairAccessible,nodes,edges,floors,simulation});
      if(result.status!=='route_found'&&result.status!=='same_location')
        console.warn('Navigation diagnosis',JSON.stringify({start,destination,mode,nodes:nodes.length,edges:edges.length,
          explored:result.nodesExplored,reason:result.message}).slice(0,600));
      res.json(result);
    }catch{
      console.warn('Invalid navigation snapshot');
      res.status(400).json({error:'Invalid navigation graph'});
    }
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'campusnav-server', timestamp: new Date().toISOString() });
  });

  // Upload floor plan image/PDF or facility/blockage photograph
  app.post(
    '/api/uploads',
    upload.single('file'),
    async (req: Request, res: Response) => {
      try {
        // Require authenticated Firebase user when API key is configured
        const user = await verifyBearerUser(req);
        if (!user) {
          res.status(401).json({ error: 'Authentication required to upload files.' });
          return;
        }

        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'No file provided.' });
          return;
        }

        const purposeRaw = typeof req.body?.purpose === 'string' ? req.body.purpose : 'floor-plan';
        const purpose =
          purposeRaw === 'facility-photo' || purposeRaw === 'blockage-photo'
            ? purposeRaw
            : 'floor-plan';

        if (purpose === 'floor-plan' && !(await isPlanAdmin(req,user))) {
          res.status(403).json({error:'Verified administrator required.'});
          return;
        }
        const origExt = path.extname(file.originalname || '').toLowerCase();
        const allowedSet = purpose === 'floor-plan' ? ALLOWED_FLOOR_PLAN_EXTS : ALLOWED_PHOTO_EXTS;
        if (!allowedSet.has(origExt)) {
          res.status(400).json({
            error:
              purpose === 'floor-plan'
                ? 'Unsupported floor plan format. Use PNG, JPG, JPEG, SVG, or PDF.'
                : 'Unsupported photo format. Use PNG, JPG, or JPEG.',
          });
          return;
        }

        const maxBytes = purpose === 'floor-plan' ? 10 * 1024 * 1024 : 6 * 1024 * 1024;
        if (file.size > maxBytes || file.size === 0) {
          res.status(400).json({
            error:
              file.size === 0
                ? 'Uploaded file is empty.'
                : `File exceeds the ${purpose === 'floor-plan' ? '10 MB' : '6 MB'} limit.`,
          });
          return;
        }

        if (!hasValidMagicBytes(file.buffer, origExt)) {
          res.status(400).json({
            error: 'File contents do not match the declared file type or contain unsafe markup.',
          });
          return;
        }

        const id = `${purpose}-${crypto.randomUUID()}`;
        const safeFilename = `${id}${origExt}`;
        const destPath = resolveSafeUploadPath(safeFilename);
        if (!destPath) {
          res.status(400).json({ error: 'Invalid upload destination.' });
          return;
        }

        await fs.promises.writeFile(destPath, file.buffer);
        const mimeType = EXT_TO_MIME[origExt] ?? 'application/octet-stream';
        const safeOrigName = path.basename(file.originalname || safeFilename).slice(0, 120);

        res.status(201).json({
          id,
          filename: safeFilename,
          url: `/api/uploads/${safeFilename}`,
          mimeType,
          originalName: safeOrigName,
          size: file.size,
          purpose,
          uploadedBy: user?.uid ?? 'local',
          uploadedAt: new Date().toISOString(),
        });
      } catch (err) {
        console.error('Upload error:', err);
        res.status(500).json({ error: 'Failed to store uploaded file.' });
      }
    }
  );

  app.post('/api/plans/:filename/analyse', async (req,res) => {
    const name = String(req.params.filename);
    const page = Number(req.body?.page ?? 1);
    const source = resolveSafeUploadPath(name);
    if (!source || !/^floor-plan-[a-f0-9-]+\.(png|jpe?g|pdf)$/.test(name) ||
        !Number.isInteger(page) || page < 1 || page > 1000) {
      return res.status(400).json({error:'Select a PNG, JPEG or PDF and a valid page.'});
    }
    if (!await isPlanAdmin(req,await verifyBearerUser(req))) return res.status(403).json({error:'Admin sign-in required.'});
    if (!fs.existsSync(source)) return res.status(404).json({error:'Original file missing.'});
    if (analysing) return res.status(429).json({error:'Another plan is processing. Retry shortly.'});
    analysing = true;
    try {
      const preview = name.replace(/\.pdf$/, '-page-' + page + '.png');
      const script = await fs.promises.readFile(path.join(ROOT_DIR,'plan-reader.ps1'),'utf8');
      const {stdout} = await promisify(execFile)('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{
        windowsHide:true,timeout:45000,env:{...process.env,PLAN_SOURCE:source,PLAN_PREVIEW:path.join(UPLOADS_DIR,preview),PLAN_PAGE:String(page)}
      });
      return res.json({...JSON.parse(stdout),preview:'/api/uploads/'+preview});
    } catch {
      return res.status(422).json({error:'Unable to decode plan. Check Windows OCR, PDF page and image size (40 MP maximum).'});
    } finally { analysing = false; }
  });

  // Serve uploaded files safely with nosniff header
  app.get('/api/uploads/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename ?? '');
    const filePath = resolveSafeUploadPath(filename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }

    const ext = path.extname(filename).toLowerCase();
    const mime = EXT_TO_MIME[ext] ?? 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    if (ext === '.svg') {
      // Harden SVG serving against inline script execution
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src data:; style-src 'unsafe-inline'");
    }
    res.sendFile(filePath);
  });

  // Delete uploaded file (authenticated)
  app.delete('/api/uploads/:filename', async (req: Request, res: Response) => {
    const user = await verifyBearerUser(req);
    if (!user) {
      res.status(401).json({ error: 'Authentication required to delete files.' });
      return;
    }
    if (!await isPlanAdmin(req,user)) return res.status(403).json({error:'Admin required.'});
    const filename = String(req.params.filename ?? '');
    const filePath = resolveSafeUploadPath(filename);
    if (!filePath) return res.status(400).json({error:'Invalid filename.'});
    if (!fs.existsSync(filePath)) {
      res.json({ deleted: false });
      return;
    }
    await fs.promises.unlink(filePath);
    res.json({ deleted: true, filename });
  });

  // Multer & JSON error handler
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({
        error: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds the 10 MB upload limit.' : err.message,
      });
      return;
    }
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: 'Server error processing API request.' });
      return;
    }
    next(err);
  });

  app.use('/api', (_req,res)=>{res.status(404).json({error:'Unknown API endpoint.'})});
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: 'spa',
    });

    // Vite 8 still injects /@vite/client which attempts ws://localhost:24678 even when hmr/ws are false.
    // Keep all real style/runtime exports intact while skipping the failing WebSocket handshake.
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed?.code) {
          next();
          return;
        }
        const patched = transformed.code
          .replace('await wsTransport.connect(handlers);', 'return;')
          .replace('ws.send(JSON.stringify(data));', 'ws?.send(JSON.stringify(data));');
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        res.send(patched);
      } catch {
        next();
      }
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.use((req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API endpoint not found.' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) createApp().then(app => {
  app.listen(PORT, process.env.HOST || 'localhost', () => {
    console.log(`CampusNav server running at http://localhost:${PORT}`);
  });
}).catch((err) => {
  console.error('Failed to start CampusNav server:', err);
  process.exit(1);
});
