const fs=require('node:fs');
const vm=require('node:vm');
const assert=require('node:assert/strict');
const {File}=require('node:buffer');

function setup(){
  const files=[],downloads=[],messages=[],revoked=[];
  let shares=0;
  const button={disabled:false,textContent:'↓ Скачать PDF'};
  const ctx={
    isOwner:()=>true,File,Blob,console,cardViewerList:[{id:'a',project_number:'5524'}],cardViewerIndex:0,
    navigator:{canShare:()=>true,share:()=>{shares++;}},
    document:{
      createElement:()=>({click(){downloads.push({name:this.download,url:this.href});},remove(){}}),
      body:{appendChild(){}},
    },
    URL:{
      createObjectURL:file=>{files.push(file);return 'blob:catalog';},
      revokeObjectURL:url=>revoked.push(url),
    },
    setTimeout:fn=>fn(),
    showToast:message=>messages.push(message),
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('src/features/catalog/card-pdf-export.js','utf8'),ctx);
  ctx.createCatalogCardPdf=async()=>({doc:{output:()=>new Blob(['%PDF'])},missing:[]});
  return {ctx,button,files,downloads,messages,revoked,shares:()=>shares};
}

(async()=>{
  const ready=setup();
  await ready.ctx.downloadCurrentCardPdf(ready.button);
  assert.deepEqual(ready.downloads,[{name:'ARHITTEK-5524.pdf',url:'blob:catalog'}]);
  assert.equal(ready.files[0].type,'application/pdf');
  assert.deepEqual(ready.revoked,['blob:catalog']);
  assert.equal(ready.shares(),0,'The download button uses browser downloads even on devices with native sharing');
  assert.equal(ready.button.textContent,'↓ Скачать PDF');
  assert.equal(ready.button.disabled,false);
  ready.ctx.cardViewerList[0].project_number='11825';
  await ready.ctx.downloadCurrentCardPdf(ready.button);
  assert.equal(ready.downloads[1].name,'ARHITTEK-11825.pdf');

  const denied=setup();
  denied.ctx.isOwner=()=>false;
  await denied.ctx.downloadCurrentCardPdf(denied.button);
  assert.equal(denied.files.length,0);
  assert.throws(()=>denied.ctx.deliverCatalogPdf(new File(['x'],'x.pdf')),/только владельцу/);

  const expired=setup();
  expired.ctx.createCatalogCardPdf=async()=>{
    expired.ctx.isOwner=()=>false;
    return {doc:{output:()=>new Blob(['pdf'])},missing:[]};
  };
  await expired.ctx.downloadCurrentCardPdf(expired.button);
  assert.equal(expired.downloads.length,0,'Session expiry while preparing prevents delivery');

  const broken=setup();
  broken.ctx.createCatalogCardPdf=async()=>{throw Error('Ошибка экспорта');};
  await broken.ctx.downloadCurrentCardPdf(broken.button);
  assert.deepEqual(broken.messages,['Ошибка экспорта']);
  assert.equal(broken.downloads.length,0);
  assert.equal(broken.button.disabled,false);
  console.log('Catalogue PDF download: filename, URL cleanup, access and failure handling passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
