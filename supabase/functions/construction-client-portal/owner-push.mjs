const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const NONCE = /^[a-f0-9]{64}$/;
const MAX_REQUEST = 512;
const RETRYABLE_LEASE = 'retry';

function safeEndpoint(value) {
  if (typeof value !== 'string') return false;
  let url;
  try { url = new URL(value); } catch (_) { return false; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) return false;
  return url.hostname === 'fcm.googleapis.com' || url.hostname.endsWith('.push.apple.com') ||
    url.hostname.endsWith('.push.services.mozilla.com') || url.hostname.endsWith('.notify.windows.com');
}

async function requestBody(request) {
  const declared = request.headers.get('content-length');
  if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > MAX_REQUEST)) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_REQUEST);
  let offset = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      if (offset + part.value.byteLength > MAX_REQUEST) {
        await reader.cancel();
        return null;
      }
      bytes.set(part.value, offset);
      offset += part.value.byteLength;
    }
    return JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(0, offset)));
  } catch (_) {
    return null;
  } finally {
    reader.releaseLock();
  }
}

export function createOwnerPush({supabaseUrl, serviceKey, fetcher = fetch, deliver}) {
  const base = new URL(supabaseUrl);
  const headers = {apikey:serviceKey, Authorization:'Bearer '+serviceKey, 'Content-Type':'application/json'};
  async function rpc(name, params) {
    const response = await fetcher(new URL('rest/v1/rpc/'+name, base), {
      method:'POST', headers, body:JSON.stringify(params), redirect:'error', signal:AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error('Customer push queue is unavailable');
    return response.json();
  }

  async function send(messageId, dispatchKey = null) {
    if (typeof messageId !== 'string' || !UUID.test(messageId)) return;
    const job = await rpc('claim_construction_client_push', {p_message_id:messageId, p_dispatch_key:dispatchKey});
    if (job === null) return;
    if (typeof job?.project_id !== 'string' || !UUID.test(job.project_id) ||
      !Array.isArray(job.deliveries) || job.deliveries.length > 20) throw new Error('Invalid customer push job');
    const payload = JSON.stringify({
      type:'customer-comments',
      title:'ARHITTEK',
      body:'Новое сообщение от заказчика',
      tag:'customer-comments-'+messageId,
      url:'./index.html?customer-comments='+job.project_id
    });
    const options = {TTL:3600, topic:messageId.replace(/-/g,''), timeout:10000};
    await Promise.all(job.deliveries.map(async device => {
      if (typeof device?.id !== 'string' || !/^\d{1,19}$/.test(device.id) ||
        typeof device.lease !== 'string' || !UUID.test(device.lease)) return;
      let status = 'unavailable';
      if (safeEndpoint(device.endpoint) && typeof device.p256dh === 'string' && /^[A-Za-z0-9_-]{87}=?$/.test(device.p256dh) &&
        typeof device.auth === 'string' && /^[A-Za-z0-9_-]{22}(?:==)?$/.test(device.auth)) {
        try {
          await deliver({endpoint:device.endpoint, keys:{p256dh:device.p256dh, auth:device.auth}}, payload, options);
          status = 'sent';
        } catch (error) {
          if (![404,410].includes(error?.statusCode)) status = RETRYABLE_LEASE;
        }
      }
      await rpc('finish_construction_client_push', {
        p_message_id:messageId, p_subscription_id:device.id, p_lease:device.lease, p_status:status
      });
    }));
  }

  async function recover(request) {
    const response = status => new Response(null, {status, headers:{'Cache-Control':'no-store'}});
    const url = new URL(request.url);
    if (request.method !== 'POST' || request.headers.has('origin') || url.search || url.hash) return response(403);
    if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return response(400);
    const body = await requestBody(request);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 2 ||
      typeof body.message_id !== 'string' || !UUID.test(body.message_id) ||
      typeof body.dispatch_key !== 'string' || !NONCE.test(body.dispatch_key)) return response(400);
    try {
      await send(body.message_id, body.dispatch_key);
      return response(204);
    } catch (_) {
      return response(503);
    }
  }

  return {send,recover};
}
