'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const source = fs.readFileSync(path.join(__dirname,'../src/features/construction/construction-operations.js'),'utf8');
const fixedNow = Date.parse('2026-12-04T13:00:00Z');
const project = {id:'repair',status_id:'active'};
const invoice = {id:'invoice-a',project_id:project.id,number:'11'};
const question = {id:'question-a',role:'customer',invoice_id:invoice.id,body:'Объясните <img src=x> по оплате.',created_at:new Date(fixedNow).toISOString()};
const nextPaint = () => new Promise(resolve=>setImmediate(resolve));

function fixture(){
  const dom=new JSDOM('<div id="objSummary"></div>',{
    url:'https://app.test/arhittek-app/?project=private#detail',runScripts:'outside-only'
  });
  const w=dom.window,calls=[],copied=[];
  const settings={published:true,portal_enabled:true,completed:false,account:null,grants:[]};
  const messages=[question];
  let failReply=false;
  Object.assign(w,{
    TextEncoder,session:{isAdmin:true,token:'admin'},currentObjectId:project.id,state:{invoices:[invoice]},
    canAccessConstructionProject:id=>id===project.id,financeToday:()=> '2026-12-04',
    findStatus:()=>({name:'В процессе'}),escapeHtml:String,
    renderObjectSummary:()=>w.document.querySelector('#objSummary').replaceChildren(),
    renderObjTabContent:()=>{}
  });
  w.Date.now=()=>fixedNow;
  Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async text=>{copied.push(text);}}});
  w.sb={rpc:async(name,args)=>{
    calls.push({name,args:{...args}});
    if(name==='get_construction_client_settings')return {data:{...settings}};
    if(name==='configure_construction_client_account'){
      settings.account={login:args.p_login.toLowerCase(),expires_at:args.p_expires_at};
      return {data:settings.account};
    }
    if(name==='revoke_construction_client_account'){
      settings.account=null;
      return {data:true};
    }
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
    const form=()=>get('[data-client-account]');
    const login=()=>get('#client-account-login'),password=()=>get('#client-account-password');
    const writeCalls=()=>f.calls.filter(call=>call.name==='configure_construction_client_account');
    assert.equal(get('[data-copy-installer]'),null);
    login().value='Клиент';password().value='demo-pass';
    await f.submit(form());
    assert.equal(writeCalls().length,0);

    const chosenPassword=' demo-pass ';
    login().value='  Client.A  ';password().value=chosenPassword;
    await f.submit(form());
    assert.deepEqual(writeCalls()[0].args,{
      p_project_id:project.id,p_login:'Client.A',p_password:chosenPassword,p_expires_at:null
    });
    assert.equal(password().type,'password');
    assert.equal(password().value,'');
    assert.equal(login().value,'client.a');
    get('[data-copy-installer]').click();await nextPaint();
    assert.deepEqual(f.copied,['https://app.test/arhittek-app/client-portal.html?install=1']);
    assert.equal(f.w.localStorage.length,0);
    assert.equal(f.w.sessionStorage.length,0);

    const expiresAt='2026-12-23T12:00:00Z';
    f.settings.account={login:'client.a',expires_at:expiresAt};await f.mount();
    assert.equal(get('[data-link-term]').value,'current');
    password().value='new-pass';await f.submit(form());
    assert.equal(writeCalls().at(-1).args.p_expires_at,expiresAt);
    get('[data-revoke-account]').click();await nextPaint();
    assert.equal(f.calls.at(-2).name,'revoke_construction_client_account');
    assert.equal(get('[data-copy-installer]'),null);
    console.log('PASS: Owner account lifecycle, stored term and credential-free install link');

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
    assert.deepEqual(f.calls.at(-1),{
      name:'post_construction_client_reply',
      args:{p_project_id:project.id,p_message_id:question.id,p_body:'Это оплата за материал.',p_invoice_id:invoice.id}
    });
    assert.equal(body.value,'');
    assert.match(list.textContent,/Это оплата за материал/);
    f.failReply();body.value='Общий ответ';await f.submit(reply);
    assert.equal(f.calls.at(-1).args.p_invoice_id,null);
    assert.equal(f.calls.at(-1).args.p_message_id,null);
    assert.equal(body.value,'Общий ответ');

    f.settings.completed=true;f.settings.published=false;await f.mount();
    assert.ok(get('[data-client-messages]'));
    assert.equal(get('[data-reply-form]').hidden,true);
    assert.equal(form(),null);
    console.log('PASS: Scoped conversation, invoice replies and read-only history after completion');
  }finally{f.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
