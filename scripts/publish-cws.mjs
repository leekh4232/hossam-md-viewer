// Uploads the packed zip to the Chrome Web Store and submits it for review
// (Chrome Web Store API v2, service-account auth). Run by the release
// workflow; needs CWS_PUBLISHER_ID, CWS_EXTENSION_ID and
// CWS_SERVICE_ACCOUNT_KEY (the service account's JSON key).
import { createSign } from 'node:crypto';
import { readFile } from 'node:fs/promises';

const zipPath = process.argv[2] ?? 'hossam-md-viewer.zip';
const { CWS_PUBLISHER_ID, CWS_EXTENSION_ID, CWS_SERVICE_ACCOUNT_KEY } = process.env;
for (const [k, v] of Object.entries({ CWS_PUBLISHER_ID, CWS_EXTENSION_ID, CWS_SERVICE_ACCOUNT_KEY })) {
  if (!v) throw new Error(`${k} is not set`);
}
const item = `publishers/${CWS_PUBLISHER_ID}/items/${CWS_EXTENSION_ID}`;
const api = 'https://chromewebstore.googleapis.com';

async function accessToken() {
  const key = JSON.parse(CWS_SERVICE_ACCOUNT_KEY);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
    iss: key.client_email,
    scope: 'https://www.googleapis.com/auth/chromewebstore',
    aud: key.token_uri ?? 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })}`;
  const jwt = `${body}.${createSign('RSA-SHA256').update(body).sign(key.private_key, 'base64url')}`;
  const res = await fetch(key.token_uri ?? 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`token: ${JSON.stringify(json)}`);
  return json.access_token;
}

const token = await accessToken();
async function call(method, url, body) {
  const res = await fetch(url, { method, headers: { Authorization: `Bearer ${token}` }, body });
  const json = await res.json().catch(() => ({}));
  console.log(method, url.replace(api, ''), res.status, JSON.stringify(json));
  if (!res.ok) throw new Error(`${url} failed with ${res.status}`);
  return json;
}

let upload = await call('POST', `${api}/upload/v2/${item}:upload`, await readFile(zipPath));
let state = upload.uploadState;
for (let i = 0; i < 30 && /IN_PROGRESS/.test(state ?? ''); i++) {
  await new Promise((r) => setTimeout(r, 10_000));
  state = (await call('GET', `${api}/v2/${item}:fetchStatus`)).lastAsyncUploadState;
}
if (state !== 'SUCCEEDED') throw new Error(`upload ended in state ${state}`);

await call('POST', `${api}/v2/${item}:publish`);
console.log('Submitted for review. It goes live with the visibility set in the Developer Dashboard once approved.');
