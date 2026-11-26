// Vérification d'intégration avec Chrome et son protocole de débogage, sans dépendance.
// Prérequis : serveur local :8765 et Chrome --remote-debugging-port=9223.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const target = await fetch('http://127.0.0.1:9223/json/new?about:blank', {method:'PUT'}).then(r=>r.json());
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve,reject)=>{socket.addEventListener('open',resolve,{once:true});socket.addEventListener('error',reject,{once:true});});
let sequence=0;
const waiting=new Map(),errors=[];
socket.addEventListener('message',({data})=>{
  const message=JSON.parse(data);
  if(message.id){const pending=waiting.get(message.id);if(!pending)return;waiting.delete(message.id);clearTimeout(pending.timer);message.error?pending.reject(new Error(message.error.message)):pending.resolve(message.result);}
  else if(message.method==='Runtime.exceptionThrown')errors.push(message.params.exceptionDetails.exception?.description||message.params.exceptionDetails.text);
});
function cdp(method,params={}){return new Promise((resolve,reject)=>{const id=++sequence;const timer=setTimeout(()=>{waiting.delete(id);reject(new Error('Délai dépassé : '+method));},20000);waiting.set(id,{resolve,reject,timer});socket.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const result=await cdp('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(result.exceptionDetails)throw new Error(result.exceptionDetails.exception?.description||result.exceptionDetails.text);return result.result.value;}
async function until(expression,timeout=15000){const start=Date.now();while(Date.now()-start<timeout){if(await evaluate(expression))return;await new Promise(resolve=>setTimeout(resolve,200));}throw new Error('Condition non satisfaite : '+expression);}
async function screenshot(name){const{cssContentSize:size}=await cdp('Page.getLayoutMetrics');const result=await cdp('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:size.width,height:size.height,scale:1}});await fs.writeFile(path.join('.qa3d',name),Buffer.from(result.data,'base64'));}

await fs.mkdir('.qa3d',{recursive:true});
try{
  await cdp('Runtime.enable');await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1050,deviceScaleFactor:1,mobile:false});
  await cdp('Page.navigate',{url:'http://127.0.0.1:8765/hopital-3d.html?demo'});
  await until('window.hopital3d?.etat?.actif && window.hopital3d.patients.p1.ecg.length > 100');
  await until('window.hopital3d.patients.p1.evaluation?.bpm > 0 && window.hopital3d.patients.p1.historique.length >= 4');
  assert.equal(await evaluate('window.hopital3d.sceneDisponible'),true,'Rendu WebGL du service');
  assert.equal(await evaluate('window.hopital3d.coeurDisponible'),true,'Rendu WebGL du cœur');
  assert.equal(await evaluate('document.querySelectorAll(".chambre-tag").length'),4);
  assert.equal(await evaluate('window.hopital3d.etat.demo'),true);
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'),true,'Pas de débordement horizontal sur ordinateur');
  await screenshot('hopital3d-ordinateur.png');
  assert.equal(await evaluate('document.getElementById("centraleIntegree").contentWindow.centrale.renduSuspendu'),true,'La centrale masquée ne redessine pas ses écrans');
  // Un vrai clic sur le patient 3D lance une translation et un zoom progressifs.
  const point=await evaluate('(()=>{const r=document.getElementById("scene3d").getBoundingClientRect(),p=window.hopital3d.cibles.patient;return{x:r.left+p.x,y:r.top+p.y};})()');
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',clickCount:1});
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',clickCount:1});
  assert.equal(await evaluate('window.hopital3d.vue.mode'),'patient');
  await until('window.hopital3d.vue.camera.span < 12 && !window.hopital3d.vue.animation');
  assert.equal(await evaluate('window.hopital3d.vue.camera.x < -3'),true,'La caméra rejoint la chambre cliquée');
  assert.equal(await evaluate('document.getElementById("plan").classList.contains("capteurs-visibles")'),true);
  await screenshot('hopital3d-zoom.png');
  await evaluate('document.getElementById("repereEcg").click()');
  assert.equal(await evaluate('document.querySelector(".inspecteur .trace").classList.contains("section-accentuee")'),true);
  await evaluate('document.getElementById("retourService").click()');
  await until('window.hopital3d.vue.mode === "service" && !window.hopital3d.vue.animation');
  assert.equal(await evaluate('Math.abs(window.hopital3d.vue.camera.x) < .01 && window.hopital3d.vue.camera.span > 23'),true);
  // Les demandes rapides interrompent la visite précédente sans envoyer la caméra vers l'ancien patient.
  await evaluate('window.hopital3d.selectionner("p2");window.hopital3d.selectionner("p3");window.hopital3d.selectionner("esp32")');
  await until('window.hopital3d.vue.patient === "esp32" && !window.hopital3d.vue.animation');
  assert.equal(await evaluate('window.hopital3d.vue.camera.x > 3 && window.hopital3d.vue.camera.z > 3'),true);
  await evaluate('document.querySelector(".patient-mini[data-patient=esp32]").click()');
  assert.equal(await evaluate('window.hopital3d.selection'),'esp32');
  assert.equal(await evaluate('document.getElementById("chambreSelection").textContent'),'CH. 104');
  await evaluate('document.getElementById("dossierComplet").click()');
  await until('document.getElementById("centraleIntegree").contentWindow.centrale.lit?.id === "esp32"');
  assert.equal(await evaluate('document.body.classList.contains("mode-clinique")'),true);
  await until('document.getElementById("centraleIntegree").contentWindow.centrale.renduSuspendu === false');
  await evaluate('document.getElementById("retour3d").click();document.querySelector(".patient-mini[data-patient=p1]").click()');
  // Le signal technique du même moteur d'analyse se retrouve dans la vue 3D.
  await evaluate('document.getElementById("centraleIntegree").contentWindow.centrale.sim.patients.p1.coupe = true');
  await until('window.hopital3d.patients.p1.evaluation?.code === "technique"',17000);
  assert.equal(await evaluate('window.hopital3d.patients.p1.ecgFrais'),false);
  await evaluate('document.getElementById("centraleIntegree").contentWindow.centrale.sim.patients.p1.coupe = false');
  await until('window.hopital3d.patients.p1.ecgFrais');
  // Une alarme générée dans la centrale peut être acquittée depuis la vue 3D.
  await until('window.hopital3d.patients.p3.evaluation?.code === "urgence"');
  await evaluate('window.hopital3d.selectionner("p3");document.getElementById("acquitter3d").click()');
  await until('window.hopital3d.patients.p3.acquitte');
  await evaluate('window.hopital3d.selectionner("p1")');
  await cdp('Emulation.setDeviceMetricsOverride',{width:390,height:844,deviceScaleFactor:1,mobile:true});
  await until('innerWidth === 390');
  assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'),true,'Pas de débordement horizontal sur mobile');
  await screenshot('hopital3d-mobile.png');
  await until('window.hopital3d.vue.mode === "patient" && !window.hopital3d.vue.animation');
  assert.equal(await evaluate('(()=>{const r=document.getElementById("plan").getBoundingClientRect();return ["repereEcg","repereSpo2"].every(id=>{const b=document.getElementById(id).getBoundingClientRect();return b.left>=r.left&&b.right<=r.right;});})()'),true,'Les capteurs restent accessibles sur mobile');
  await cdp('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
  await evaluate('window.hopital3d.selectionner("p2")');
  assert.equal(await evaluate('window.hopital3d.vue.animation'),false,'La préférence de réduction des animations est respectée');
  await cdp('Emulation.setEmulatedMedia',{features:[]});
  // Déconnexion : les mesures disparaissent de la nouvelle interface.
  await evaluate('document.getElementById("connexion3d").click()');
  await until('window.hopital3d.etat.actif === false');
  assert.equal(await evaluate('document.getElementById("fcPatient").textContent'),'--');
  assert.equal(await evaluate('window.hopital3d.patients.p1.ecgFrais'),false);
  if(process.argv.includes('--mqtt')){
    // Identifiants lus en mémoire, sans journalisation ni copie dans une capture.
    const config=await fs.readFile('arduino/Wokwi_Hopital_EMQX/emqx_config.h','utf8');
    const read=name=>JSON.parse(config.match(new RegExp('\\b'+name+'\\[\\]\\s*=\\s*("(?:\\\\.|[^"\\\\])*")'))[1]);
    const credentials={user:read('MQTT_USERNAME'),password:read('MQTT_PASSWORD')};
    await evaluate('document.getElementById("connexion3d").click()');
    assert.equal(await evaluate('document.body.classList.contains("mode-clinique")'),true);
    await evaluate(`(()=>{const doc=document.getElementById('centraleIntegree').contentDocument;const credentials=${JSON.stringify(credentials)};doc.getElementById('cUser').value=credentials.user;doc.getElementById('cPass').value=credentials.password;doc.getElementById('formConnexion').requestSubmit();})()`);
    await until('window.hopital3d.etat.actif && !window.hopital3d.etat.demo && window.hopital3d.etat.reseau === "ok"',20000);
    assert.equal(await evaluate('document.body.classList.contains("mode-clinique")'),false,'Retour à la maquette après connexion');
    await evaluate('document.getElementById("connexion3d").click()');
    await until('window.hopital3d.etat.actif === false');
    console.log('OK : connexion MQTT réelle par WebSocket sécurisé dans la centrale intégrée.');
  }
  // La page est également utilisable en ouvrant le fichier HTML directement.
  await cdp('Emulation.setDeviceMetricsOverride',{width:1440,height:1050,deviceScaleFactor:1,mobile:false});
  const file=pathToFileURL(path.resolve('Projet_ECG/ecg_projet/hopital-3d.html')).href+'?demo';
  await cdp('Page.navigate',{url:file});
  await until('window.hopital3d?.etat?.demo && window.hopital3d.patients.p1.ecgFrais');
  // Origine et fenêtre émettrice sont contrôlées : un événement forgé est ignoré.
  await evaluate('window.dispatchEvent(new MessageEvent("message",{data:{type:"hopital3d:etat",actif:false,patients:[]},origin:location.origin,source:window}))');
  assert.equal(await evaluate('window.hopital3d.etat.actif'),true);
  assert.deepEqual(errors,[],'Aucune exception JavaScript dans la page ou la centrale');
  console.log('OK : clic 3D, vol de caméra, zoom patient, repères ECG/SpO2, retour service, sélections rapides, réduction des animations, suspension du rendu masqué, WebGL, pont de données, alarmes, mobile et ouverture locale.');
  console.log('Captures : .qa3d/hopital3d-ordinateur.png et .qa3d/hopital3d-mobile.png');
}finally{
  await fetch('http://127.0.0.1:9223/json/close/'+target.id).catch(()=>{});socket.close();
}
