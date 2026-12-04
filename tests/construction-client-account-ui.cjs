'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname,'../src/features/construction/construction-operations.js'),'utf8');
const fixedNow = Date.parse('2026-12-04T13:00:00Z');
const project = {id:'repair',status_id:'active'};
const previewScope = '00000000-0000-4000-8000-000000000001';
const invoice = {id:'invoice-a',project_id:project.id,number:'11'};
const question = {id:'question-a',role:'customer',invoice_id:invoice.id,body:'Объясните <img src=x> по оплате.',created_at:new Date(fixedNow).toISOString()};
const nextPaint = () => new Promise(resolve=>setImmediate(resolve));

function fixture({owner=true}={}){
  const dom=new JSDOM('<div id="objSummary"></div>',{
    url:'https://app.test/arhittek-app/?project=private#detail',runScripts:'outside-only',pretendToBeVisual:true
  });
  const w=dom.window,calls=[],copied=[];
  const settings={published:true,portal_enabled:true,completed:false,account:null,grants:[]};
  const messages=[question];
  let failReply=false,savedPassword=null,holdReveal=null,holdPreview=null,failPreview=false,previewCount=0;
  let scrollTop=0;
  Object.assign(w,{
    TextEncoder,session:{isAdmin:true,token:'admin'},currentObjectId:project.id,state:{invoices:[invoice]},
    isOwner:()=>owner,
    canAccessConstructionProject:id=>id===project.id,financeToday:()=> '2026-12-04',
    findStatus:()=>({name:'В процессе'}),escapeHtml:String,
    renderObjectSummary:()=>w.document.querySelector('#objSummary').replaceChildren(),
    renderObjTabContent:()=>{},
    open:()=>{throw new Error('Preview must run inside the current page');},
    scrollTo:({top})=>{scrollTop=top;}
  });
  Object.defineProperty(w,'scrollY',{get:()=>scrollTop});
  w.Date.now=()=>fixedNow;
  Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async text=>{copied.push(text);}}});
  w.sb={rpc:async(name,args)=>{
    calls.push({name,args:{...args}});
    if(name==='get_construction_client_settings')return {data:{...settings}};
    if(name==='configure_construction_client_account'){
      settings.account={login:args.p_login.toLowerCase(),expires_at:args.p_expires_at};
      if(args.p_password!==null)savedPassword=args.p_password;
      return {data:settings.account};
    }
    if(name==='get_construction_client_credentials'){
      const reveal=holdReveal;holdReveal=null;
      if(reveal)await reveal;
      return {data:{...settings.account,password:savedPassword}};
    }
    if(name==='revoke_construction_client_account'){
      settings.account=null;
      savedPassword=null;
      return {data:true};
    }
    if(name==='issue_construction_client_preview'){
      const id=++previewCount,hold=holdPreview;holdPreview=null;
      if(hold)await hold;
      if(failPreview){failPreview=false;return {error:{message:'Связь прервалась'}};}
      return {data:{grant_id:'preview-'+id,access:id.toString(16).padStart(64,'0'),scope_ref:previewScope,expires_at:new Date(fixedNow+5*60000).toISOString()}};
    }
    if(name==='revoke_construction_client_grant')return {data:[]};
    if(name==='get_construction_client_messages')return {data:[...messages]};
    if(name==='post_construction_client_reply'){
      if(failReply)return {error:{message:'Связь прервалась'}};
      const result={id:'reply-'+messages.length,role:'company',invoice_id:args.p_invoice_id,
        body:args.p_body,created_at:new Date(fixedNow).toISOString()};
      messages.push(result);
      return {data:result};
    }
    throw new Error('Unexpected RPC '+name);
  }};
  w.eval(source);
  return {
    w,calls,copied,settings,failReply:()=>{failReply=true;},
    resetRecovery:()=>{savedPassword=null;},
    holdReveal:()=>{let release;holdReveal=new Promise(resolve=>{release=resolve;});return release;},
    holdPreview:()=>{let release;holdPreview=new Promise(resolve=>{release=resolve;});return release;},
    failPreview:()=>{failPreview=true;},
    get:selector=>w.document.querySelector(selector),
    mount:async()=>{w.renderObjectSummary(project);await nextPaint();},
    submit:async(form)=>{form.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await nextPaint();},
    close:()=>w.close()
  };
}

(async()=>{
  const f=fixture(),get=f.get;
  try{
    await f.mount();
    assert.equal(get('[data-issue], [data-grants], [data-link-result]'),null);
    const form=()=>get('[data-client-account]');
    const login=()=>get('#client-account-login'),password=()=>get('#client-account-password');
    const eye=()=>get('[data-account-password-eye]');
    const writeCalls=()=>f.calls.filter(call=>call.name==='configure_construction_client_account');
    const revealCalls=()=>f.calls.filter(call=>call.name==='get_construction_client_credentials');
    assert.equal(get('[data-copy-installer]'),null);
    login().value='Клиент';password().value='demo-pass';
    await f.submit(form());
    assert.equal(writeCalls().length,0);

    const chosenPassword=' demo-pass ';
    login().value='  Client.A  ';password().value=chosenPassword;
    eye().click();
    assert.equal(password().type,'text');
    assert.equal(password().value,chosenPassword);
    assert.equal(eye().getAttribute('aria-label'),'Скрыть пароль');
    eye().click();
    assert.equal(password().type,'password');
    assert.equal(password().value,chosenPassword);
    assert.equal(revealCalls().length,0);
    await f.submit(form());
    assert.deepEqual(writeCalls()[0].args,{
      p_project_id:project.id,p_login:'Client.A',p_password:chosenPassword,p_expires_at:null
    });
    assert.equal(password().type,'password');
    assert.equal(password().value,'');
    assert.equal(password().readOnly,true);
    assert.equal(login().value,'client.a');
    assert.equal(login().readOnly,true);
    assert.equal(revealCalls().length,0);
    eye().click();await nextPaint();
    assert.deepEqual(revealCalls()[0].args,{p_project_id:project.id});
    assert.equal(password().type,'text');
    assert.equal(password().value,chosenPassword);
    eye().click();
    assert.equal(password().value,'');
    assert.equal(password().type,'password');
    const release=f.holdReveal();eye().click();
    f.w.dispatchEvent(new f.w.Event('pagehide'));release();await nextPaint();
    assert.equal(password().value,'');
    assert.equal(password().type,'password');
    get('[data-copy-installer]').click();await nextPaint();
    assert.deepEqual(f.copied,['https://app.test/arhittek-app/client-portal.html?install=1']);
    assert.equal(f.w.localStorage.length,0);
    assert.equal(f.w.sessionStorage.length,0);

    const expiresAt='2026-12-23T12:00:00Z';
    f.settings.account={login:'client.a',expires_at:expiresAt};await f.mount();
    assert.equal(get('[data-link-term]').value,'current');
    get('[data-edit-account]').click();
    assert.equal(login().readOnly,false);
    assert.equal(login().value,'client.a');
    assert.equal(password().value,'');
    login().value='updated.client';await f.submit(form());
    assert.deepEqual(writeCalls().at(-1).args,{
      p_project_id:project.id,p_login:'updated.client',p_password:null,p_expires_at:expiresAt
    });
    eye().click();await nextPaint();assert.equal(password().value,chosenPassword);
    f.w.dispatchEvent(new f.w.Event('pagehide'));
    assert.equal(password().type,'password');assert.equal(password().value,'');

    f.resetRecovery();eye().click();await nextPaint();
    assert.match(get('[data-access-status]').textContent,/Старый пароль можно заменить/);
    assert.equal(password().type,'password');assert.equal(password().value,'');
    get('[data-edit-account]').click();password().value='new-pass';await f.submit(form());
    assert.deepEqual(writeCalls().at(-1).args,{
      p_project_id:project.id,p_login:'updated.client',p_password:'new-pass',p_expires_at:expiresAt
    });
    eye().click();await nextPaint();assert.equal(password().value,'new-pass');
    get('[data-edit-account]').click();password().value='unsaved-pass';get('[data-cancel-account]').click();
    assert.equal(password().value,'');assert.equal(password().type,'password');
    get('[data-revoke-account]').click();await nextPaint();
    assert.equal(f.calls.at(-2).name,'revoke_construction_client_account');
    assert.equal(get('[data-copy-installer]'),null);
    console.log('PASS: Owner account fields, gated password reveal, separate changes and credential-free install link');

    const thread=get('[data-client-messages]');
    assert.equal(f.calls.some(call=>call.name==='get_construction_client_messages'),false);
    thread.open=true;thread.dispatchEvent(new f.w.Event('toggle'));await nextPaint();
    const list=get('[data-message-list]'),reply=get('[data-reply-form]'),body=reply.querySelector('textarea');
    assert.match(list.textContent,/Накладная № 11/);
    assert.match(list.textContent,/<img src=x>/);
    assert.equal(list.querySelector('img'),null);
    list.querySelector('button').click();
    body.value='Это оплата за материал.';
    await f.submit(reply);
    const replyCall=f.calls.at(-1);
    assert.match(replyCall.args.p_message_id,/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
    assert.notEqual(replyCall.args.p_message_id,question.id);
    assert.deepEqual(replyCall,{
      name:'post_construction_client_reply',
      args:{p_project_id:project.id,p_message_id:replyCall.args.p_message_id,p_body:'Это оплата за материал.',p_invoice_id:invoice.id}
    });
    assert.equal(body.value,'');
    assert.match(list.textContent,/Это оплата за материал/);
    f.failReply();body.value='Общий ответ';await f.submit(reply);
    assert.equal(f.calls.at(-1).args.p_invoice_id,null);
    const pendingReply=f.calls.at(-1).args.p_message_id;
    assert.match(pendingReply,/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
    assert.notEqual(pendingReply,replyCall.args.p_message_id);
    assert.equal(body.value,'Общий ответ');
    await f.submit(reply);
    assert.equal(f.calls.at(-1).args.p_message_id,pendingReply);

    f.settings.completed=true;f.settings.published=false;await f.mount();
    assert.ok(get('[data-client-messages]'));
    assert.equal(get('[data-reply-form]').hidden,true);
    assert.equal(form(),null);
    console.log('PASS: Scoped conversation, invoice replies and read-only history after completion');
  }finally{f.close();}

  const staff=fixture({owner:false});
  try{
    staff.settings.account={login:'private.customer',expires_at:null};
    await staff.mount();
    assert.equal(staff.get('[data-client-account]'),null);
    assert.equal(staff.get('[data-account-password-eye]'),null);
    assert.equal(staff.get('[data-preview]'),null);
    assert.ok(staff.get('[data-client-messages]'));
    assert.doesNotMatch(staff.w.document.body.textContent,/private\.customer/);
    assert.ok(staff.calls.every(call=>call.name==='get_construction_client_settings'));
    console.log('PASS: An administrative flag alone does not show account credentials');
  }finally{staff.close();}

  const owner=fixture(),ownerGet=owner.get;
  try{
    const issueCalls=()=>owner.calls.filter(call=>call.name==='issue_construction_client_preview');
    const revoked=()=>owner.calls.filter(call=>call.name==='revoke_construction_client_grant').map(call=>call.args.p_grant_id);
    const dialog=()=>ownerGet('#owner-customer-preview');
    const frame=()=>dialog()?.querySelector('iframe');
    const back=()=>dialog()?.querySelector('[data-preview-back]');
    const trigger=()=>ownerGet('[data-preview]');
    await owner.mount();
    const originalUrl=owner.w.location.href;
    owner.w.scrollTo({top:320});
    const pending=owner.holdPreview();
    trigger().click();trigger().click();
    assert.equal(dialog().open,true);
    assert.equal(frame(),null);
    assert.equal(issueCalls().length,1);
    assert.deepEqual(issueCalls()[0].args,{p_project_id:project.id});
    assert.equal(owner.w.document.activeElement,back());
    back().click();
    assert.equal(dialog(),null);
    assert.equal(owner.w.document.activeElement,trigger());
    assert.equal(owner.w.location.href,originalUrl);
    assert.equal(owner.w.scrollY,320);

    // A stale response after cancellation cannot replace the active frame.
    trigger().click();await nextPaint();
    const current=frame();
    assert.equal(new URL(current.src).pathname,'/arhittek-app/client-portal.html');
    assert.equal(new URL(current.src).search,'?preview=1');
    assert.equal(new URL(current.src).hash,'');
    const posts=[];
    current.contentWindow.postMessage=(data,origin)=>posts.push({data:{...data},origin});
    current.dispatchEvent(new owner.w.Event('load'));
    assert.deepEqual(posts,[{
      data:{type:'arhittek-owner-preview',access:String(2).padStart(64,'0'),ownerSession:owner.w.session.token,scopeRef:previewScope},
      origin:owner.w.location.origin
    }]);
    pending();await nextPaint();
    assert.equal(frame(),current);
    assert.deepEqual(revoked(),['preview-1']);
    assert.equal(owner.w.localStorage.length+owner.w.sessionStorage.length,0);
    assert.equal(ownerGet('[data-link-result]'),null);

    owner.w.scrollTo({top:600});
    dialog().dispatchEvent(new owner.w.Event('cancel',{cancelable:true}));
    assert.equal(dialog(),null);
    assert.equal(owner.w.scrollY,320);
    assert.equal(owner.w.document.activeElement,trigger());
    assert.deepEqual(revoked(),['preview-1','preview-2']);

    owner.failPreview();trigger().click();await nextPaint();
    assert.match(dialog().textContent,/Не удалось открыть предпросмотр/);
    assert.equal(frame(),null);
    back().click();assert.equal(dialog(),null);
    assert.equal(owner.w.document.activeElement,trigger());

    trigger().click();await nextPaint();
    dialog().dispatchEvent(new owner.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    assert.equal(dialog(),null);
    assert.deepEqual(revoked(),['preview-1','preview-2','preview-4']);

    trigger().click();await nextPaint();
    owner.w.dispatchEvent(new owner.w.Event('pagehide'));
    assert.equal(dialog(),null);
    assert.deepEqual(revoked(),['preview-1','preview-2','preview-4','preview-5']);

    const switched=owner.holdPreview();trigger().click();
    owner.w.currentObjectId='next-card';
    owner.w.renderObjectSummary({id:'next-card',status_id:'active'});
    switched();await nextPaint();
    assert.equal(dialog(),null);
    assert.deepEqual(revoked(),['preview-1','preview-2','preview-4','preview-5','preview-6']);

    owner.w.currentObjectId=project.id;await owner.mount();
    trigger().click();await nextPaint();
    owner.w.session=null;
    owner.w.document.documentElement.dataset.access='signed-out';
    await nextPaint();
    assert.equal(dialog(),null);
    assert.deepEqual(revoked(),['preview-1','preview-2','preview-4','preview-5','preview-6','preview-7']);
    console.log('PASS: Scoped in-app owner preview, immediate return, retry, keyboard, stale requests and session/page exit');
  }finally{owner.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
