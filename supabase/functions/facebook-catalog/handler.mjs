// ARHITTEK Facebook Page private replies. Disabled until explicit Page-token configuration.
// Independent from Instagram; no account transfer, cross-posting, or ownership changes.
import {hasProjectKeyword} from './keywords.mjs';
import {catalogReplyText, handleMessengerEntry} from './messenger.mjs';
import {handleInstagramFollowup, instagramButton} from './followup.mjs';
const response=(text,status=200)=>new Response(text,{status,headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
async function validSignature(secret,bytes,signature){
  if(!secret||!/^sha256=[a-f0-9]{64}$/i.test(signature||''))return false;
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const hex=signature.slice(7).match(/../g);
  return crypto.subtle.verify('HMAC',key,Uint8Array.from(hex.map(v=>parseInt(v,16))),bytes);
}
export function createHandler(env,{send=fetch,now=()=>Date.now(),log=console.info}={}){
  const pageId=String(env.FACEBOOK_PAGE_ID||'1384422664746307');
  const host='graph.facebook.com';
  const version=String(env.META_GRAPH_VERSION||'v27.0');
  const appSecret=env.FACEBOOK_APP_SECRET||env.META_APP_SECRET;
  const token=String(env.FACEBOOK_PAGE_ACCESS_TOKEN||'');
  async function rpc(method,args){
    const result=await send(env.SUPABASE_URL+'/rest/v1/rpc/'+method,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json',apikey:env.SUPABASE_SERVICE_ROLE_KEY,Authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY},
      body:JSON.stringify(args)
    });
    if(!result.ok)throw new Error('Private outbox unavailable');
    return result.json();
  }
  async function catalog(commentId,medium='comment'){
    const created=now();
    const code=crypto.randomUUID().replace(/-/g,'');
    const item={label:'Facebook Arhitter.plans · '+commentId,token:code,floors_filter:'all',
      project_id:null,created_at:new Date(created).toISOString(),
      expires_at:new Date(created+48*3600*1000).toISOString()};
    const r=await send(env.SUPABASE_URL+'/rest/v1/share_links',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
      headers:{'Content-Type':'application/json',apikey:env.SUPABASE_SERVICE_ROLE_KEY,
       Authorization:'Bearer '+env.SUPABASE_SERVICE_ROLE_KEY,Prefer:'return=minimal'},
      body:JSON.stringify(item)
    });
    if(!r.ok)throw new Error('Catalog link unavailable');
    const link=new URL('https://edmama121212-tech.github.io/arhittek-app/catalog.html');
    link.searchParams.set('t',code);
    link.searchParams.set('utm_source','facebook');
    link.searchParams.set('utm_medium',medium);
    return {url:link.toString(),expiresAt:item.expires_at};
  }
  return async req=>{
    const url=new URL(req.url);
    if(req.method==='GET'){
      const candidate=url.searchParams.get('hub.verify_token');
      if(url.searchParams.get('hub.mode')!=='subscribe'||!candidate||!url.searchParams.has('hub.challenge'))
        return response('Forbidden',403);
      let matches=false;
      if(env.FACEBOOK_WEBHOOK_VERIFY_TOKEN){
        matches=candidate===env.FACEBOOK_WEBHOOK_VERIFY_TOKEN;
      }else if(/^[a-f0-9]{64}$/.test(candidate)){
        try{matches=await rpc('match_facebook_catalog_verifier',{p_candidate:candidate})===true;}
        catch(_){return response('Verification service unavailable',503);}
      }
      return matches?response(url.searchParams.get('hub.challenge')):response('Forbidden',403);
    }
    if(req.method!=='POST')return response('Method not allowed',405);
    if(!appSecret||!env.SUPABASE_URL||!env.SUPABASE_SERVICE_ROLE_KEY
      ||!token||!/^[0-9]{1,50}$/.test(pageId)||!/^v\d+\.\d+$/.test(version))
      return response('Facebook is not connected',503);
    if(url.pathname.endsWith('/instagram-followup')){
      return handleInstagramFollowup(req,{pageId,token,version,send,rpc,now,response});
    }
    if(Number(req.headers.get('content-length')||0)>262144)return response('Payload too large',413);
    const raw=await req.arrayBuffer();if(raw.byteLength>262144)return response('Payload too large',413);
    if(!await validSignature(appSecret,raw,req.headers.get('x-hub-signature-256')))
      return response('Invalid signature',401);
    let body;try{body=JSON.parse(new TextDecoder().decode(raw));}
    catch(_){return response('Invalid JSON',400);}
    if(body.object!=='page')return response('Ignored');
    try{
      for(const entry of body.entry||[]){
        if(String(entry.id)!==pageId){
          if(entry.changes?.some(change=>change.field==='feed'&&change.value?.item==='comment'))
            log('facebook_catalog_comment', 'other_page');
          continue;
        }
        const messengerResult=await handleMessengerEntry(entry,{
          pageId,token,version,send,rpc,catalog,now,response
        });
        if(messengerResult)return messengerResult;
        for(const change of entry.changes||[]){
          const v=change.value;
          if(change.field!=='feed'||v?.item!=='comment'||v?.verb!=='add')continue;
          const commentId=String(v?.comment_id||'');
          const eventTime=Number(v.created_time||entry.time)*1000;
          let decision='accepted';
          let from=v.from;
          let commentText=typeof v.message==='string'?v.message:'';
          if(String(from?.id||'')===pageId)decision='page_author';
          else if(!v.post_id||!/^[0-9_]{1,100}$/.test(commentId))decision='missing_or_invalid_id';
          else if(!Number.isFinite(eventTime)||eventTime<now()-3*86400000||eventTime>now()+300000)decision='time_window';

          // Read the exact signed comment if the feed notification omitted its text.
          if(decision==='accepted'&&!commentText.trim()){
            let lookup;
            try{
              lookup=await send('https://'+host+'/'+version+'/'+commentId+'?fields=id,message,from',{
                method:'GET',redirect:'error',signal:AbortSignal.timeout(6000),
                headers:{Authorization:'Bearer '+token}
              });
            }catch(_){
              log('facebook_catalog_comment','lookup_retry');
              return response('Comment lookup temporarily unavailable',503);
            }
            if(lookup.status===429||lookup.status>=500){
              log('facebook_catalog_comment','lookup_retry');
              return response('Comment lookup temporarily unavailable',503);
            }
            if(!lookup.ok){
              const data=await lookup.json().catch(()=>null);
              const code=Number(data?.error?.code);
              log('facebook_catalog_comment','lookup_denied',lookup.status,Number.isInteger(code)?code:0);
              continue;
            }
            const data=await lookup.json().catch(()=>null);
            if(String(data?.id||'')!==commentId)decision='lookup_id_mismatch';
            else{
              commentText=typeof data.message==='string'?data.message:'';
              if(String(data.from?.id||'')===pageId)decision='page_author';
              else from=data.from||from;
            }
          }
          if(decision==='accepted'&&!commentText.trim())decision='text_missing';
          if(decision==='accepted'&&!hasProjectKeyword(commentText))decision='keyword_missing';
          // Record only the decision after signature verification.
          log('facebook_catalog_comment',decision);
          if(decision!=='accepted')continue;
          const job=await rpc('claim_facebook_catalog_reply',{
            p_comment:commentId,p_page:pageId,p_observed:new Date(eventTime).toISOString()});
          if(!job?.claimed){if(job?.state==='sending')return response('Delivery in progress',503);continue;}
          const finish=(state,message=null,error=null)=>
            rpc('finish_facebook_catalog_reply',{
              p_comment:commentId,p_lease:job.lease,p_state:state,p_message:message,p_error:error,
              p_sender:String(from?.name||'').slice(0,100),p_text:commentText.slice(0,500)
            });
          let link;try{link=await catalog(commentId);}
          catch(_){await finish('pending',null,'Catalog unavailable');return response('Catalog unavailable',503);}
          // Meta Page Messages supports one private reply to a Facebook comment
          // by passing recipient.comment_id (distinct from Instagram comment IDs).
          let sent;
          try{
            sent=await send('https://'+host+'/'+version+'/'+pageId+'/messages',{
              method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
              headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
              body:JSON.stringify({
                recipient:{comment_id:commentId},
                message:{attachment:{type:'template',payload:{
                  template_type:'button',text:catalogReplyText + '\n\nБольше проектов — в нашем Instagram. Чтобы получить напоминание завтра, ответьте «Ещё проекты».',
                  buttons:[{type:'web_url',title:'Открыть каталог',url:link.url},instagramButton]
                }}}
              })
            });
          }catch(_){await finish('uncertain',null,'Ambiguous network response');return response('Reconciliation required',503);}
          const data=await sent.json().catch(()=>null);
          if(sent.ok&&data?.message_id){
            const confirmed=await rpc('confirm_facebook_report_delivery',{
              p_page:pageId,p_channel:'comment',p_event:commentId,p_sender:String(from?.name||'').slice(0,100),
              p_text:commentText.slice(0,500),p_lease:job.lease,p_message:String(data.message_id),p_expires_at:link.expiresAt
            });
            if(!confirmed)return response('Delivery reconciliation required',503);
            continue;
          }
          const pending=sent.status===429;
          await finish(pending?'pending':sent.status>=500||sent.ok?'uncertain':'failed',
            null,'Meta status '+sent.status+' code '+String(data?.error?.code||'unknown'));
          if(pending||sent.status>=500||sent.ok)return response('Delivery not confirmed',503);
        }
      }
      return response('EVENT_RECEIVED');
    }catch(_){return response('Delivery service unavailable',503);}
  };
}
