import { existsSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { once } from 'node:events';

const port = 3199;
const url = 'http://localhost:' + port;
async function ready() {
  try {
    const response = await fetch(url + '/api/health', {signal: AbortSignal.timeout(2500)});
    const health = await response.json();
    return response.ok && health.ok && health.service === 'campusnav-server';
  } catch { return false; }
}

async function launch() {
  if (!await ready()) {
    if (existsSync('dist/index.html')) process.env.NODE_ENV = 'production';
    const {createApp} = await import('./server.ts');
    const app = await createApp();
    const listeners = [];
    for (const host of ['127.0.0.1','::1']) {
      const server = app.listen(port, host);
      try {
        await once(server, 'listening');
        listeners.push(server);
      } catch (error) {
        if (!['EADDRNOTAVAIL','EAFNOSUPPORT'].includes(error.code)) throw error;
      }
    }
    if (!listeners.length || !await ready()) {
      throw Error('Local health check failed. Run Start-CampusNav.cmd directly from Windows File Explorer.');
    }
  }
  console.log('CampusNav is ready at ' + url);
  if (process.platform === 'win32' && !process.argv.includes('--no-open')) {
    execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},
      error => { if(error) console.log('Open ' + url + ' in your browser.'); });
  }
}
launch().catch(error=>{
  console.error(error.code==='EADDRINUSE' ? 'Port 3199 is busy. Close the previous CampusNav window and try again.' : error.message);
  process.exit(1);
});
