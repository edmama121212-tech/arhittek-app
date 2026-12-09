export const instagramButton = Object.freeze({
  type: 'web_url',
  title: 'Открыть Instagram',
  url: 'https://www.instagram.com/arhittek.plans/'
});
const instagramInvite = 'Больше проектов домов, фасады и планировки — в нашем Instagram. Подпишитесь на @arhittek.plans, чтобы видеть новые подборки.';

export async function handleInstagramFollowup(req, {pageId, token, version, send, rpc, now, response}) {
  const ticket = req.headers.get('x-arhittek-dispatch') || '';
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(ticket)) {
    return response('Forbidden', 403);
  }

  try {
    const jobs = await rpc('claim_facebook_instagram_followups', {p_page: pageId, p_ticket: ticket});
    if (!jobs.length) return response('No assigned deliveries', 403);

    const results = await Promise.allSettled(jobs.map(async job => {
      const finish = (state, message = null, error = null) => rpc('finish_facebook_instagram_followup', {
        p_page: pageId, p_ticket: ticket, p_id: job.id, p_state: state, p_message: message, p_error: error
      });
      const deadline = Date.parse(job.deadline_at);
      if (!Number.isFinite(deadline) || deadline <= now() + 15000) return finish('expired');

      let sent;
      try {
        sent = await send('https://graph.facebook.com/'+version+'/'+pageId+'/messages', {
          method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
          headers: {Authorization:'Bearer '+token,'Content-Type':'application/json'},
          body: JSON.stringify({
            recipient: {id: job.sender_id},
            messaging_type: 'UPDATE',
            message: {attachment:{type:'template',payload:{
              template_type:'button', text:instagramInvite,
              buttons:[instagramButton]
            }}}
          })
        });
      } catch {
        return finish('uncertain', null, 'Ambiguous network response');
      }
      const data = await sent.json().catch(() => null);
      if (sent.ok && data?.message_id) return finish('sent', String(data.message_id));
      const state = sent.status === 429 ? 'pending' : sent.status >= 500 || sent.ok ? 'uncertain' : 'failed';
      return finish(state, null, 'Meta status '+sent.status+' code '+String(data?.error?.code||'unknown'));
    }));
    if (results.some(result => result.status !== 'fulfilled' || result.value !== true)) {
      return response('Delivery reconciliation required', 503);
    }
    return response('Batch processed');
  } catch {
    return response('Follow-up service unavailable', 503);
  }
}
