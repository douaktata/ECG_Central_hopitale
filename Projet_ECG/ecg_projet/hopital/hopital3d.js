/* Interface 3D : une seule source de vérité, la centrale intégrée.
   Le pont postMessage fonctionne aussi en ouvrant les fichiers localement. */
"use strict";
(() => {
  const $ = id => document.getElementById(id);
  const frame = $("centraleIntegree"), ids = ["p1", "p2", "p3", "esp32"];
  const format = v => Number.isFinite(v) ? Math.round(v).toLocaleString("fr-FR") : "--";
  const clamp = (v,a,b) => Math.max(a,Math.min(b,v));
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const noms = [["Youssef","BENSALAH"],["Leïla","HADDAD"],["Henri","MOREL"],["Volontaire","PATIENT CAPTEUR"]];
  let patients = Object.fromEntries(ids.map((id,i)=>[id,{id,chambre:String(101+i),source:i===3?"esp32":"wokwi",dossier:{prenom:noms[i][0],nom:noms[i][1]},historique:[],ecg:[],evenements:[],evaluation:null}]));
  let selection = "p1", etat = null, pret = false, commandeEnAttente = null, connexionEnCours = false, dernierEtat = 0, dernierRendu = 0, vueClinique = false, lienPerdu = false;
  let coeur = null, scene = null, modePatient = false, accentTimer = null, dernierScene = 0, dernierCoeur = 0, renduMoyen = 0, peuVisible = false, coeurVisible = true;
  try { coeur = window.Coeur3D?.creer($("coeurPatient")); } catch (err) { console.warn("Animation du cœur indisponible",err); }
  $("coeurIndisponible").hidden = !!coeur?.disponible;
  try { scene = window.Hopital3D.creer($("scene3d"),{selectionner,retourService:revenirService,erreur:()=>{$("erreur3d").hidden=false;}}); } catch (err) { console.warn("Maquette 3D indisponible",err); }
  $("erreur3d").hidden = !!scene?.disponible;
  if(!scene?.disponible){$("etiquettes").hidden=true;for(const id of ["zoomMoins","zoomPlus","recentrer"])$(id).disabled=true;}
  function commande(action, id, options = {}) {
    const message = {type:"hopital3d:commande",action,id,...options};
    if (!pret) { commandeEnAttente = message; return; }
    frame.contentWindow.postMessage(message,location.protocol === "file:" || location.origin === "null" ? "*" : location.origin);
  }
  function changerVue(clinique) {
    vueClinique = clinique;
    document.body.classList.toggle("mode-clinique",clinique);
    $("barreClinique").hidden = !clinique;
    $("vue3d").classList.toggle("choisi",!clinique); $("vue3d").setAttribute("aria-pressed",String(!clinique));
    $("vueClinique").classList.toggle("choisi",clinique); $("vueClinique").setAttribute("aria-pressed",String(clinique));
    frame.setAttribute("aria-hidden",String(!clinique)); frame.tabIndex = clinique ? 0 : -1;
    // inert empêche le focus d'entrer dans la centrale lorsqu'elle est derrière la maquette.
    frame.inert = !clinique;
    if(pret)commande("visibilite",undefined,{visible:clinique});
    if (!clinique) requestAnimationFrame(()=>$("vue3d").focus({preventScroll:true}));
  }
  const nodes = {};
  for (const id of ids) {
    const p = patients[id], tag = document.createElement("button"), mini = document.createElement("button");
    tag.className="chambre-tag"; tag.type="button"; tag.dataset.patient=id;
    tag.innerHTML='<b class="tag-chambre"></b><span class="tag-infos"><span class="tag-nom"></span><span class="tag-valeurs"><b>--</b> bpm<span>-- %</span></span></span><i class="tag-voyant" aria-hidden="true"></i>';
    mini.className="patient-mini"; mini.type="button"; mini.dataset.patient=id;
    mini.innerHTML='<span class="mini-tete"><b></b><i class="pastille attente" aria-hidden="true"></i></span><span class="mini-nom"></span><span class="mini-source"></span><span class="mini-mesures"><strong><b>--</b><small>bpm</small></strong><strong><b>--</b><small>%</small></strong></span><span class="mini-statut">Sans signal</span>';
    for(const button of [tag,mini]){button.addEventListener("click",()=>selectionner(id));button.setAttribute("aria-pressed",String(id===selection));}
    $("etiquettes").append(tag);$("listePatients").append(mini);
    nodes[id]={tag,mini}; tag.querySelector(".tag-chambre").textContent=p.chambre;mini.querySelector(".mini-tete b").textContent="Ch. "+p.chambre;
  }
  function selectionner(id) {
    if(!patients[id])return;
    selection=id;scene?.selectionner(id);coeur?.reinitialiser(patients[id].evaluation);
    modePatient=!!scene?.disponible;
    $("plan").classList.toggle("mode-patient",modePatient);$("plan").classList.remove("capteurs-visibles");
    $("inspecteurPatient").classList.add("focus-patient");
    $("retourService").hidden=!modePatient;$("carteVisite").hidden=!modePatient;
    $("reperesCapteurs").hidden=!modePatient;$("reperesCapteurs").inert=true;
    $("progressionVisite").hidden=!modePatient||reducedMotion.matches;
    $("etiquettes").setAttribute("aria-hidden",String(modePatient));
    if(modePatient){$("surtitrePlan").textContent="AU CHEVET DU PATIENT";$("titrePlan").textContent="Chambre "+patients[id].chambre;$("aideCamera").textContent="Tournez autour du lit · Cliquez sur un capteur";}
    for(const [pid,n]of Object.entries(nodes))for(const b of [n.tag,n.mini])b.setAttribute("aria-pressed",String(pid===id));
    majPatient();$("annonce3d").textContent="Patient sélectionné : chambre "+patients[id].chambre+", "+patients[id].dossier.prenom+" "+patients[id].dossier.nom;
    if(!reducedMotion.matches)for(const node of document.querySelectorAll(".inspecteur .identite,.inspecteur .constantes,.inspecteur .analyse")){
      node.getAnimations().forEach(a=>a.cancel());node.animate([{opacity:.2,transform:"translateX(15px)"},{opacity:1,transform:"translateX(0)"}],{duration:550,easing:"cubic-bezier(.2,.7,.2,1)"});
    }
    const destination=modePatient?$("plan"):$("inspecteurPatient"),rect=destination.getBoundingClientRect();
    if(!document.fullscreenElement&&(rect.top<0||rect.top>innerHeight*.55))destination.scrollIntoView({behavior:reducedMotion.matches?"instant":"smooth",block:"start"});
  }
  function revenirService(){
    modePatient=false;scene?.recentrer();$("plan").classList.remove("mode-patient","capteurs-visibles");
    $("inspecteurPatient").classList.remove("focus-patient");
    for(const id of ["retourService","carteVisite","reperesCapteurs","progressionVisite"])$(id).hidden=true;
    $("etiquettes").setAttribute("aria-hidden","false");$("reperesCapteurs").inert=true;
    $("surtitrePlan").textContent="VUE DU SERVICE";$("titrePlan").textContent="Aile B · Étage 01";
    $("aideCamera").textContent="Cliquer sur un patient pour entrer dans sa chambre";
    $("annonce3d").textContent="Retour à la vue de tout le service.";
  }
  function consulterCapteur(type){
    const section=document.querySelector(type==="ecg"?".inspecteur .trace":".inspecteur .tendances");
    if(document.fullscreenElement){document.exitFullscreen().catch(()=>{});}
    document.querySelectorAll(".section-accentuee").forEach(n=>n.classList.remove("section-accentuee"));
    clearTimeout(accentTimer);section.classList.add("section-accentuee");section.tabIndex=-1;
    requestAnimationFrame(()=>{section.scrollIntoView({behavior:reducedMotion.matches?"instant":"smooth",block:"center"});section.focus({preventScroll:true});});
    accentTimer=setTimeout(()=>section.classList.remove("section-accentuee"),2500);
    $("annonce3d").textContent=type==="ecg"?"Signal ECG du patient sélectionné":"Tendance SpO₂ du patient sélectionné";
  }
  function nomAffiche(p){return p.dossier.prenom+" "+p.dossier.nom;}
  function majPatients() {
    for(const id of ids){
      const p=patients[id],e=p.evaluation,n=nodes[id],nom=nomAffiche(p),code=e?.code||"attente";
      n.tag.dataset.etat=code;n.tag.querySelector(".tag-nom").textContent=p.dossier.prenom;
      n.tag.querySelector(".tag-valeurs b").textContent=format(e?.bpm);n.tag.querySelector(".tag-valeurs span").textContent=format(e?.spo2)+" %";
      const label="Chambre "+p.chambre+" : "+nom+", "+(e?.titre||"sans signal");
      n.tag.setAttribute("aria-label",label);n.mini.setAttribute("aria-label",label);
      n.mini.querySelector(".mini-nom").textContent=nom;
      n.mini.querySelector(".mini-source").textContent=etat?.demo?"DÉMONSTRATION":p.source==="esp32"?"ESP32 · ECG RÉEL":"WOKWI · SIMULÉ";
      n.mini.querySelector(".mini-mesures strong:first-child b").textContent=format(e?.bpm);
      n.mini.querySelector(".mini-mesures strong:nth-child(2) b").textContent=format(e?.spo2);
      n.mini.querySelector(".mini-tete i").className="pastille "+(code==="ok"?"stable":code);
      n.mini.querySelector(".mini-statut").textContent=e?.titre||"Sans signal";
    }
  }
  function majPatient(){
    const p=patients[selection],e=p.evaluation,s=p.statistiques,d=p.dossier;
    $("chambreSelection").textContent="CH. "+p.chambre;$("nomPatient").textContent=nomAffiche(p);
    $("avatarPatient").textContent=(d.prenom[0]||"")+(d.nom[0]||"");
    $("infosPatient").textContent="Chambre "+p.chambre+" · Lit A"+(d.sexe?" · "+(d.sexe==="F"?"Femme":"Homme"):"");
    $("sourcePatient").textContent=etat?.demo?"Démonstration · signal simulé":p.source==="esp32"?"ESP32 + AD8232 · ECG réel":"Wokwi · patient simulé";
    $("fraicheurPatient").textContent=p.ecgFrais?"Signal en direct":p.electrodes?"Électrodes débranchées":p.ageEcg!==null&&p.ageEcg!==undefined?"Signal interrompu":"Aucun signal";
    $("fcPatient").textContent=format(e?.bpm);$("spo2Patient").textContent=format(e?.spo2);
    $("analysePatient").dataset.etat=e?.code||"attente";
    $("titreAnalyse").textContent=e?.titre||"En attente du flux";
    $("texteAnalyse").textContent=e?.texte||"Lancez la démonstration ou connectez la centrale à EMQX pour recevoir les données.";
    const alarmes=e?.alarmes||[];$("acquitter3d").hidden=!alarmes.some(a=>a.prio!=="technique")||p.acquitte;
    $("uniteEcg").textContent="6 s · "+(p.unite==="adc"?"unités ADC":"mV");
    $("etatEcg").textContent=p.ecgFrais?(etat?.demo?"Démonstration":"Signal reçu"):p.electrodes?"Électrodes déconnectées":"En attente du signal ECG";
    $("rythmeCoeur").textContent=e?.donnees?e.fa?"Rythme irrégulier":e.extra?"Extrasystoles":format(e.bpm)+" battements / min":"En attente";
    $("nomCapteurEcg").textContent=p.source==="esp32"?"AD8232 · ECG":"Capteur ECG simulé";
    $("etatCapteurEcg").textContent=p.ecgFrais?"Signal reçu · "+format(p.acquisitionFs||p.fs)+" Hz"+(p.unite==="adc"?" · ADC":" · mV"):p.electrodes?"Vérifier les électrodes":"Aucun signal exploitable";
    $("nomCapteurSpo2").textContent="Oxymètre simulé";
    $("etatCapteurSpo2").textContent=p.spo2Frais?"Signal Wokwi reçu · "+format(e?.spo2)+" %":"Aucune mesure de SpO₂ reçue";
    $("voyantEcg").className="pastille "+(p.ecgFrais?"stable":p.electrodes?"technique":"attente");$("voyantSpo2").className="pastille "+(p.spo2Frais?"stable":"attente");
    $("qualiteSignal").textContent=s?.qualite!=null?format(s.qualite)+" %":"--";$("paquetsRecus").textContent=format(p.paquets||0);
    $("dossierComplet").disabled=!etat?.actif;
    $("visiteNom").textContent=nomAffiche(p);$("visiteFc").textContent=format(e?.bpm);$("visiteSpo2").textContent=format(e?.spo2);
    $("visiteEtat").textContent=e?.titre||"En attente du signal";$("visiteSource").textContent=etat?.demo?"DÉMONSTRATION":p.ecgFrais?"TÉLÉMÉTRIE EN DIRECT":"EN ATTENTE DU SIGNAL";
    $("carteVisite").dataset.actif=String(!!p.ecgFrais);
    $("repereEcgValeur").textContent=format(e?.bpm)+" bpm";$("repereSpo2Valeur").textContent=format(e?.spo2)+" %";
    $("repereEcg").dataset.actif=String(!!p.ecgFrais);$("repereSpo2").dataset.actif=String(!!p.spo2Frais);
    dessinerEcg();dessinerTendances();
  }
  function majSession(){
    const actif=!!etat?.actif,modeDemo=actif&&etat.demo;
    $("etatSession").textContent=lienPerdu?"Liaison interrompue":modeDemo?"Démonstration":actif?etat.reseau==="ok"?"EMQX connecté":"Reconnexion…":"Hors connexion";
    $("etatSession").className="etat-session "+(lienPerdu?"ko":modeDemo?"demo":actif?etat.reseau==="ok"?"direct":"ko":"");
    $("sourceSession").textContent=lienPerdu?"Liaison interrompue":modeDemo?"Démonstration":actif?"EMQX Cloud":"En attente";
    $("detailSession").textContent=lienPerdu?"Ouvrez la centrale clinique":modeDemo?"Données générées localement":actif?etat.reseauTexte:"Choisissez une source de données";
    $("patientsActifs").replaceChildren(document.createTextNode(String(Object.values(patients).filter(p=>p.ecgFrais).length)),Object.assign(document.createElement("span"),{textContent:"/4"}));
    $("alarmesService").textContent=Object.values(patients).filter(p=>!p.acquitte&&["urgence","attention","technique"].includes(p.evaluation?.code)).length;
    $("demo3d").hidden=actif;$("connexion3d").innerHTML=actif?'Déconnexion':'<svg><use href="#sensor"/></svg>Connexion MQTT';
    $("titreClinique").textContent=actif?"Centrale clinique · dossiers, courbes et rapports PDF":"Connexion au réseau de télémétrie EMQX";
  }
  let journalCle="";
  function majJournal(){
    const all=Object.values(patients).flatMap(p=>(p.evenements||[]).map(v=>({...v,chambre:p.chambre}))).sort((a,b)=>Date.parse(b.t)-Date.parse(a.t)).slice(0,5);
    const key=JSON.stringify(all);if(key===journalCle)return;journalCle=key;
    $("journal3d").replaceChildren();$("compteurEvenements").textContent=all.length?"Derniers événements":"En attente du flux";
    if(!all.length){const p=document.createElement("p");p.className="vide";p.textContent="Les événements apparaîtront à la réception des données.";$("journal3d").append(p);return;}
    for(const ev of all){const row=document.createElement("div");row.className="evenement";const dot=document.createElement("i");dot.className="pastille "+(ev.prio==="fin"?"stable":ev.prio);dot.setAttribute("aria-hidden","true");const time=document.createElement("time");time.textContent=new Date(ev.t).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"});const room=document.createElement("b");room.textContent="Ch. "+ev.chambre;const text=document.createElement("span");text.textContent=ev.texte;row.append(dot,time,room,text);$("journal3d").append(row);}
  }
  window.addEventListener("message",event=>{
    const origineAttendue=location.protocol==="file:"?"null":location.origin;
    if(event.source!==frame.contentWindow||event.origin!==origineAttendue||!event.data)return;
    const message=event.data;
    if(message.type==="hopital3d:battement"){
      const p=patients[message.id];if(!p||!p.ecgFrais)return;
      if(message.evenement.type==="R"){p.beatAt=performance.now();if(message.id===selection)coeur?.battement(message.evenement.rr,message.evenement.prem);}
      else if(message.id===selection)coeur?.ondeP();return;
    }
    if(message.type!=="hopital3d:etat"||!Array.isArray(message.patients))return;
    const avant=etat;etat=message;dernierEtat=performance.now();lienPerdu=false;
    for(const next of message.patients)if(ids.includes(next.id)){const previous=patients[next.id];patients[next.id]={...next,beatAt:previous?.beatAt||0};}
    if(!pret){pret=true;commande("visibilite",undefined,{visible:vueClinique});if(commandeEnAttente){const cmd=commandeEnAttente;commandeEnAttente=null;commande(cmd.action,cmd.id);}}
    if(connexionEnCours&&etat.actif){connexionEnCours=false;changerVue(false);}
    if(avant?.actif&&!etat.actif)coeur?.reinitialiser();
    majPatients();majPatient();majSession();majJournal();scene?.etat(patients);
  });
  function preparerCanvas(id){const c=$(id),r=c.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);if(!r.width||!r.height)return null;const w=Math.round(r.width*dpr),h=Math.round(r.height*dpr);if(c.width!==w||c.height!==h){c.width=w;c.height=h;}const ctx=c.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,r.width,r.height);return{ctx,w:r.width,h:r.height};}
  function dessinerEcg(){
    const draw=preparerCanvas("ecg3d");if(!draw)return;const{ctx,w,h}=draw,p=patients[selection],values=p.ecg||[];
    ctx.fillStyle="#0c252c";ctx.fillRect(0,0,w,h);ctx.lineWidth=.5;
    for(let x=0;x<w;x+=10){ctx.strokeStyle=x%50===0?"#2d4a4d":"#19383e";ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,h);ctx.stroke();}
    for(let y=0;y<h;y+=10){ctx.strokeStyle=y%50===0?"#2d4a4d":"#19383e";ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(w,y);ctx.stroke();}
    const valid=values.filter(Number.isFinite);if(!valid.length||!p.ecgFrais)return;
    const mean=valid.reduce((a,b)=>a+b,0)/valid.length;const amplitude=Math.max(...valid.map(v=>Math.abs(v-mean)),p.unite==="adc"?50:.3);
    ctx.strokeStyle="#5be1aa";ctx.lineWidth=1.4;ctx.lineJoin="round";ctx.beginPath();let pen=false;
    const duration=values.length/(p.fs||100),start=Math.max(0,1-duration/6)*w;
    values.forEach((v,i)=>{if(!Number.isFinite(v)){pen=false;return;}const x=start+i/Math.max(1,values.length-1)*(w-start),y=h*.53-(v-mean)/amplitude*h*.35;if(pen)ctx.lineTo(x,y);else ctx.moveTo(x,y);pen=true;});ctx.stroke();
  }
  function dessinerTendances(){
    const draw=preparerCanvas("tendances3d");if(!draw)return;const{ctx,w,h}=draw,H=patients[selection].historique||[],left=25,right=w-25,top=12,bottom=h-19;
    ctx.font='9px "Segoe UI",Arial';ctx.textBaseline="middle";
    for(const [i,bpm,spo2]of [[0,180,100],[1,105,90],[2,30,80]]){const y=top+(bottom-top)*i/2;ctx.strokeStyle="#e9eff0";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.fillStyle="#598977";ctx.textAlign="right";ctx.fillText(String(bpm),left-5,y);ctx.fillStyle="#5b90a2";ctx.textAlign="left";ctx.fillText(String(spo2),right+4,y);}
    if(!H.length){ctx.fillStyle="#8a9da3";ctx.textAlign="center";ctx.fillText("En attente de mesures",w/2,h/2);return;}
    const end=H[H.length-1].t,start=end-300000;
    for(const[field,color,min,max]of [["bpm","#238e71",30,180],["spo2","#1b8eaa",80,100]]){
      ctx.strokeStyle=color;ctx.lineWidth=1.6;ctx.beginPath();let pen=false,previous=0;
      for(const point of H){const value=point[field];if(!Number.isFinite(value)){pen=false;continue;}const x=left+(point.t-start)/300000*(right-left),y=bottom-clamp((value-min)/(max-min),0,1)*(bottom-top);if(pen&&point.t-previous<2500)ctx.lineTo(x,y);else ctx.moveTo(x,y);pen=true;previous=point.t;}ctx.stroke();
    }
    ctx.textAlign="left";ctx.fillStyle="#8a9da3";ctx.fillText("−5 min",left,h-5);ctx.textAlign="right";ctx.fillText("Maintenant",right,h-5);
  }
  $("vue3d").addEventListener("click",()=>changerVue(false));$("retour3d").addEventListener("click",()=>changerVue(false));
  $("vueClinique").addEventListener("click",()=>{changerVue(true);commande("centrale");});
  $("demo3d").addEventListener("click",()=>{connexionEnCours=true;commande("demo");});
  $("connexion3d").addEventListener("click",()=>{if(etat?.actif){commande("deconnexion");connexionEnCours=false;}else{connexionEnCours=true;changerVue(true);}});
  $("dossierComplet").addEventListener("click",()=>{if(!etat?.actif)return;commande("patient",selection);changerVue(true);});
  $("acquitter3d").addEventListener("click",()=>commande("acquitter",selection));
  $("zoomPlus").addEventListener("click",()=>scene?.zoom(.9));$("zoomMoins").addEventListener("click",()=>scene?.zoom(1.1));$("recentrer").addEventListener("click",revenirService);
  $("retourService").addEventListener("click",()=>{revenirService();$("scene3d").focus({preventScroll:true});});
  $("repereEcg").addEventListener("click",()=>consulterCapteur("ecg"));$("repereSpo2").addEventListener("click",()=>consulterCapteur("spo2"));
  $("pleinEcran").addEventListener("click",async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if($("plan").requestFullscreen)await $("plan").requestFullscreen();}catch{$("annonce3d").textContent="Le plein écran est indisponible dans ce navigateur.";}});
  document.addEventListener("fullscreenchange",()=>{$("pleinEcran").setAttribute("aria-label",document.fullscreenElement?"Quitter le plein écran":"Afficher la maquette en plein écran");});
  document.addEventListener("keydown",e=>{if(vueClinique||e.target.closest("input,textarea,select"))return;if(e.key==="Escape"&&modePatient){revenirService();return;}if(e.target.closest("button"))return;const i=Number(e.key)-1;if(i>=0&&i<4)selectionner(ids[i]);});
  window.addEventListener("resize",()=>{dessinerEcg();dessinerTendances();});
  function horloge(){$("horloge3d").textContent=new Date().toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"});$("horloge3d").dateTime=new Date().toISOString();}horloge();setInterval(horloge,1000);
  function boucle(now){
    if(!document.hidden&&!vueClinique&&now-dernierRendu>=30){
      const dt=Math.min(.05,(now-dernierRendu)/1000||.03);dernierRendu=now;
      const debutRendu=performance.now(),anime=scene?.vue?.animation;
      // 30 images/s pendant la visite, 10 au repos : le décor statique ne monopolise pas le GPU.
      if(!peuVisible&&now-dernierScene>=(anime?30:100)){scene?.dessiner(now);dernierScene=now;}
      const positions=scene?.positions()||{};for(const id of ids){const p=positions[id];if(p){nodes[id].tag.style.left=p.x+"px";nodes[id].tag.style.top=p.y+"px";}}
      if(modePatient){
        const vue=scene?.vue,ready=!vue?.animation,anchors=scene?.positionsCapteurs?.()||{};
        $("progressionVisite").hidden=ready||reducedMotion.matches;$("plan").classList.toggle("capteurs-visibles",ready);$("reperesCapteurs").inert=!ready;
        for(const[type,id]of [["ecg","repereEcg"],["spo2","repereSpo2"]]){const p=anchors[type];if(p){$(id).style.left=p.x+"px";$(id).style.top=p.y+"px";}}
      }
      const e=patients[selection].evaluation||{brady:0,tachy:0,fa:false,donnees:false};
      if(coeur?.disponible){coeur.etat(e,dt);if(coeurVisible&&now-dernierCoeur>=(anime?80:45)){coeur.dessiner(now/1000);dernierCoeur=now;}}
      renduMoyen=renduMoyen*.9+(performance.now()-debutRendu)*.1;
      scene?.qualite?.(renduMoyen>20?.8:1);
    }
    requestAnimationFrame(boucle);
  }
  // En cas de disparition de la centrale, ne jamais laisser des valeurs figées indiquées comme du direct.
  setInterval(()=>{
    if(!pret||!etat?.actif||performance.now()-dernierEtat<3500||lienPerdu)return;
    lienPerdu=true;
    for(const p of Object.values(patients)){p.ecgFrais=false;p.spo2Frais=false;p.evaluation={code:"technique",bpm:null,spo2:null,donnees:false,brady:0,tachy:0,fa:false,alarmes:[],titre:"Liaison à la centrale interrompue",texte:"Ouvrez la centrale clinique pour vérifier la connexion."};}
    majPatients();majPatient();majSession();coeur?.reinitialiser();scene?.etat(patients);
  },1000);
  frame.inert=true;
  // Hors écran, on conserve les données et on suspend uniquement les dessins.
  if(window.IntersectionObserver){const observer=new IntersectionObserver(entries=>{for(const entry of entries){if(entry.target===$("plan"))peuVisible=!entry.isIntersecting;else coeurVisible=entry.isIntersecting;}},{rootMargin:"150px"});observer.observe($("plan"));observer.observe(document.querySelector(".coeur-scene"));}
  if(new URLSearchParams(location.search).has("demo")){connexionEnCours=true;commande("demo");}
  majPatients();majPatient();majSession();requestAnimationFrame(boucle);
  // État consultable pour valider la liaison et les scénarios d'intégration.
  window.hopital3d={selectionner,revenirService,get vue(){return scene?.vue;},get cibles(){return scene?.positionsCapteurs?.();},get selection(){return selection;},get etat(){return etat;},get patients(){return patients;},get sceneDisponible(){return !!scene?.disponible;},get coeurDisponible(){return !!coeur?.disponible;}};
})();
