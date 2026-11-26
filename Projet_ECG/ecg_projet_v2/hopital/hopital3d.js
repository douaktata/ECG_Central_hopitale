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
  const numero = p => p.numero || p.chambre+"-A";
  const css = n => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  // Les textes d'alarme viennent de la centrale : même terminologie partout.
  const alarmeTexte = e => (e?.alarmes||[]).map(a=>a.texte).join(" · ");
  const classeValeur = (e, cles) => { const a=(e?.alarmes||[]).find(x=>cles.includes(x.cle)); return a?(a.prio==="urgence"?" alarme":" alerte"):""; };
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
  const immersif = matchMedia("(min-width: 1000px)");
  const decalageService = () => immersif.matches ? 46 : 28;
  const largeurPanneau = () => immersif.matches ? $("inspecteurPatient").getBoundingClientRect().width + 32 : 0;
  function changerVue(clinique) {
    if (clinique === vueClinique) return;
    if (document.startViewTransition && !reducedMotion.matches) {
      document.documentElement.dataset.transition = clinique ? "entree" : "sortie";
      document.startViewTransition(() => appliquerVue(clinique)).finished.finally(() => delete document.documentElement.dataset.transition);
    } else appliquerVue(clinique);
  }
  function appliquerVue(clinique) {
    vueClinique = clinique;
    document.body.classList.toggle("mode-clinique",clinique);
    $("barreClinique").hidden = true;   // l'en-tête 3D suffit : l'onglet « Service 3D » ramène à la maquette
    $("vue3d").classList.toggle("choisi",!clinique); $("vue3d").setAttribute("aria-pressed",String(!clinique));
    $("vueClinique").classList.toggle("choisi",clinique); $("vueClinique").setAttribute("aria-pressed",String(clinique));
    frame.setAttribute("aria-hidden",String(!clinique)); frame.tabIndex = clinique ? 0 : -1;
    // inert empêche le focus d'entrer dans la centrale lorsqu'elle est derrière la maquette.
    frame.inert = !clinique;
    if(pret)commande("visibilite",undefined,{visible:clinique});
    if (clinique) requestAnimationFrame(placerCentrale);
    if (!clinique) requestAnimationFrame(()=>$("vue3d").focus({preventScroll:true}));
  }
  const nodes = {};
  for (const id of ids) {
    const p = patients[id], tag = document.createElement("button"), mini = document.createElement("button");
    tag.className="chambre-tag"; tag.type="button"; tag.dataset.patient=id;
    tag.innerHTML='<span class="mf-tete"><b class="tag-chambre"></b><span class="tag-nom"></span><i class="tag-voyant" aria-hidden="true"></i></span><canvas class="mf-ecg" aria-hidden="true"></canvas><span class="mf-valeurs"><span class="mf-fc"><small>FC</small><b>--</b></span><span class="mf-spo2"><small>SpO₂</small><b>--</b></span></span><span class="tag-alarme"></span>';
    mini.className="patient-mini"; mini.type="button"; mini.dataset.patient=id;
    mini.innerHTML='<span class="mini-tete"><i class="pastille attente" aria-hidden="true"></i><b></b><span class="mini-nom"></span></span><span class="mini-mesures"><strong><b>--</b><small>bpm</small></strong><strong><b>--</b><small>%</small></strong></span><span class="mini-statut">Sans signal</span><span class="mini-source"></span>';
    for(const button of [tag,mini]){button.addEventListener("click",()=>selectionner(id));button.setAttribute("aria-pressed",String(id===selection));}
    $("etiquettes").append(tag);$("listePatients").append(mini);
    nodes[id]={tag,mini}; tag.querySelector(".tag-chambre").textContent=numero(p);mini.querySelector(".mini-tete b").textContent=numero(p);
  }
  function selectionner(id) {
    if(!patients[id])return;
    selection=id;scene?.selectionner(id);coeur?.reinitialiser(patients[id].evaluation);
    modePatient=!!scene?.disponible;
    document.body.classList.add("panneau-ouvert");$("inspecteurPatient").scrollTop=0;
    requestAnimationFrame(()=>scene?.decalage?.(largeurPanneau()/2,0));
    $("plan").classList.toggle("mode-patient",modePatient);$("plan").classList.remove("capteurs-visibles");
    $("inspecteurPatient").classList.add("focus-patient");
    $("retourService").hidden=!modePatient;$("carteVisite").hidden=!modePatient;
    $("reperesCapteurs").hidden=!modePatient;$("reperesCapteurs").inert=true;
    $("progressionVisite").hidden=!modePatient||reducedMotion.matches;
    $("etiquettes").setAttribute("aria-hidden",String(modePatient));
    if(modePatient){$("titrePlan").textContent="Chambre "+numero(patients[id])+" · au chevet";$("aideCamera").textContent="Glisser pour tourner autour du lit · Cliquer sur un capteur";}
    for(const [pid,n]of Object.entries(nodes))for(const b of [n.tag,n.mini])b.setAttribute("aria-pressed",String(pid===id));
    majPatient();$("annonce3d").textContent="Patient sélectionné : chambre "+numero(patients[id])+", "+patients[id].dossier.prenom+" "+patients[id].dossier.nom;
    if(!reducedMotion.matches)for(const node of document.querySelectorAll(".inspecteur .identite,.inspecteur .constantes,.inspecteur .analyse")){
      node.getAnimations().forEach(a=>a.cancel());node.animate([{opacity:.2,transform:"translateX(15px)"},{opacity:1,transform:"translateX(0)"}],{duration:550,easing:"cubic-bezier(.2,.7,.2,1)"});
    }
    const destination=modePatient?$("plan"):$("inspecteurPatient"),rect=destination.getBoundingClientRect();
    if(!immersif.matches&&!document.fullscreenElement&&(rect.top<0||rect.top>innerHeight*.55))destination.scrollIntoView({behavior:reducedMotion.matches?"instant":"smooth",block:"start"});
  }
  function revenirService(){
    modePatient=false;scene?.recentrer();scene?.decalage?.(0,decalageService());document.body.classList.remove("panneau-ouvert");$("plan").classList.remove("mode-patient","capteurs-visibles");
    $("inspecteurPatient").classList.remove("focus-patient");
    for(const id of ["retourService","carteVisite","reperesCapteurs","progressionVisite"])$(id).hidden=true;
    $("etiquettes").setAttribute("aria-hidden","false");$("reperesCapteurs").inert=true;
    $("titrePlan").textContent="Service USIC · aile B, 1er étage";
    $("aideCamera").textContent="Cliquer sur un moniteur pour entrer dans la chambre · Glisser pour tourner · Ctrl + molette pour zoomer";
    $("annonce3d").textContent="Retour à la vue de tout le service.";
  }
  function consulterCapteur(type){
    const section=document.querySelector(type==="ecg"?".inspecteur .trace":".inspecteur .tendances");
    if(document.fullscreenElement){document.exitFullscreen().catch(()=>{});}
    document.querySelectorAll(".section-accentuee").forEach(n=>n.classList.remove("section-accentuee"));
    clearTimeout(accentTimer);section.classList.add("section-accentuee");section.tabIndex=-1;
    requestAnimationFrame(()=>{section.scrollIntoView({behavior:reducedMotion.matches?"instant":"smooth",block:immersif.matches?"nearest":"center"});section.focus({preventScroll:true});});
    accentTimer=setTimeout(()=>section.classList.remove("section-accentuee"),2500);
    $("annonce3d").textContent=type==="ecg"?"Signal ECG du patient sélectionné":"Tendance SpO₂ du patient sélectionné";
  }
  function nomAffiche(p){return p.dossier.prenom+" "+p.dossier.nom;}
  function majPatients() {
    for(const id of ids){
      const p=patients[id],e=p.evaluation,n=nodes[id],nom=nomAffiche(p),code=e?.code||"attente";
      const alarme=alarmeTexte(e);
      for(const b of [n.tag,n.mini]){b.dataset.etat=code;b.dataset.acquitte=String(!!p.acquitte);}
      n.tag.querySelector(".tag-nom").textContent=p.dossier.prenom+" "+p.dossier.nom;
      const mfc=n.tag.querySelector(".mf-fc"),msp=n.tag.querySelector(".mf-spo2");
      mfc.querySelector("b").textContent=format(e?.bpm);msp.querySelector("b").textContent=format(e?.spo2);
      mfc.className="mf-fc"+classeValeur(e,["fc_haute","fc_basse"]);msp.className="mf-spo2"+classeValeur(e,["spo2"]);
      n.tag.querySelector(".tag-alarme").textContent=alarme||(code==="ok"?(e?.titre||""):"");
      const label="Chambre "+numero(p)+" : "+nom+", "+(alarme?"alarme "+alarme:(e?.titre||"sans signal"));
      n.tag.setAttribute("aria-label",label);n.mini.setAttribute("aria-label",label);
      n.mini.querySelector(".mini-nom").textContent=p.dossier.nom;
      n.mini.querySelector(".mini-source").textContent=etat?.demo?"DÉMONSTRATION":p.source==="esp32"?"CAPTEUR RÉEL":"SIMULÉ";
      const fc=n.mini.querySelector(".mini-mesures strong:first-child"),sp=n.mini.querySelector(".mini-mesures strong:nth-child(2)");
      fc.querySelector("b").textContent=format(e?.bpm);sp.querySelector("b").textContent=format(e?.spo2);
      fc.className="m-fc"+classeValeur(e,["fc_haute","fc_basse"]);sp.className="m-spo2"+classeValeur(e,["spo2"]);
      n.mini.querySelector(".mini-tete i").className="pastille "+(code==="ok"?"stable":code);
      n.mini.querySelector(".mini-statut").textContent=(alarme||e?.titre||"Sans signal")+(alarme&&p.acquitte?" · acquittée":"");
    }
  }
  function majPatient(){
    const p=patients[selection],e=p.evaluation,s=p.statistiques,d=p.dossier;
    $("chambreSelection").textContent=numero(p);$("nomPatient").textContent=nomAffiche(p);
    $("avatarPatient").textContent=(d.prenom[0]||"")+(d.nom[0]||"");
    $("infosPatient").textContent="Chambre "+numero(p)+(d.sexe?" · "+(d.sexe==="F"?"Femme":"Homme"):"");
    $("sourcePatient").textContent=etat?.demo?"Démonstration · signal simulé":p.source==="esp32"?"Capteur réel · ESP32 + AD8232":"Patient simulé · Wokwi";
    $("fraicheurPatient").textContent=p.ecgFrais?"Signal en direct":p.electrodes?"Électrodes débranchées":p.ageEcg!==null&&p.ageEcg!==undefined?"Signal interrompu":"Aucun signal";
    $("fcPatient").textContent=format(e?.bpm);$("spo2Patient").textContent=format(e?.spo2);
    $("fcPatient").className="valeur3d"+classeValeur(e,["fc_haute","fc_basse"]);$("spo2Patient").className="valeur3d"+classeValeur(e,["spo2"]);
    $("analysePatient").dataset.etat=e?.code||"attente";
    $("titreAnalyse").textContent=(alarmeTexte(e)||e?.titre||"En attente du flux")+(alarmeTexte(e)&&p.acquitte?" · acquittée":"");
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
    $("visiteEtat").textContent=alarmeTexte(e)||e?.titre||"En attente du signal";$("carteVisite").dataset.etat=e?.code||"attente";$("visiteSource").textContent=etat?.demo?"DÉMONSTRATION":p.ecgFrais?"TÉLÉMÉTRIE EN DIRECT":"EN ATTENTE DU SIGNAL";
    $("carteVisite").dataset.actif=String(!!p.ecgFrais);
    $("repereEcgValeur").textContent=format(e?.bpm)+" bpm";$("repereSpo2Valeur").textContent=format(e?.spo2)+" %";
    $("repereEcg").dataset.actif=String(!!p.ecgFrais);$("repereSpo2").dataset.actif=String(!!p.spo2Frais);
    dessinerEcg();dessinerTendances();
  }
  function majSession(){
    const actif=!!etat?.actif,modeDemo=actif&&etat.demo;
    $("etatSessionTxt").textContent=lienPerdu?"Liaison interrompue":modeDemo?"Démonstration locale":actif?etat.reseau==="ok"?"EMQX connecté":"Reconnexion…":"Hors connexion";
    $("etatSession").className="etat-session "+(lienPerdu?"ko":modeDemo?"demo":actif?etat.reseau==="ok"?"direct":"ko":"");
    const liste=Object.values(patients),compte=c=>liste.filter(p=>p.evaluation?.code===c).length;
    $("patientsActifs").textContent=liste.filter(p=>p.ecgFrais).length;
    for(const[id,c,cls]of [["nbRouge3d","urgence","c-urgence"],["nbJaune3d","attention","c-attention"],["nbTech3d","technique","c-technique"]]){const n=compte(c);$(id).textContent=n;document.querySelector(".compteurs3d ."+cls).classList.toggle("actif",n>0);}
    $("demo3d").hidden=actif;
    $("connexion3d").className="barre-btn"+(actif?" discret":"");
    $("connexion3d").innerHTML=actif?'<svg><use href="#sortie"/></svg><span>Déconnexion</span>':'<svg><use href="#sensor"/></svg><span>Connexion MQTT</span>';
    $("titreClinique").textContent=actif?"Interface détaillée · dossiers, ECG, tendances, journal et rapports PDF":"Connexion au réseau de télémétrie EMQX";
    const nonAcq=c=>liste.some(p=>p.evaluation?.code===c&&!p.acquitte);
    $("plan").dataset.alerte=nonAcq("urgence")?"urgence":nonAcq("attention")?"attention":"aucune";
  }
  let journalCle="";
  function majJournal(){
    const all=Object.values(patients).flatMap(p=>(p.evenements||[]).map(v=>({...v,numero:numero(p)}))).sort((a,b)=>Date.parse(b.t)-Date.parse(a.t)).slice(0,5);
    const key=JSON.stringify(all);if(key===journalCle)return;journalCle=key;
    $("journal3d").replaceChildren();$("compteurEvenements").textContent=all.length?"Derniers événements":"En attente du flux";
    const alertes=all.filter(ev=>ev.prio==="urgence"||ev.prio==="attention").length;$("compteurJournal").textContent=alertes;$("compteurJournal").hidden=!alertes;
    if(!all.length){const p=document.createElement("p");p.className="vide";p.textContent="Les événements apparaîtront à la réception des données.";$("journal3d").append(p);return;}
    for(const ev of all){const row=document.createElement("div");row.className="evenement";const dot=document.createElement("i");dot.className="pastille "+(ev.prio==="fin"?"stable":ev.prio);dot.setAttribute("aria-hidden","true");const time=document.createElement("time");time.textContent=new Date(ev.t).toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"});const room=document.createElement("b");room.textContent=ev.numero;const text=document.createElement("span");text.textContent=ev.texte;row.append(dot,time,room,text);$("journal3d").append(row);}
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
    for(const next of message.patients)if(ids.includes(next.id)){const previous=patients[next.id];patients[next.id]={...next,beatAt:previous?.beatAt||0,recuA:performance.now()};}
    if(!pret){pret=true;commande("visibilite",undefined,{visible:vueClinique});commande("theme",undefined,{theme:document.documentElement.dataset.theme});if(commandeEnAttente){const cmd=commandeEnAttente;commandeEnAttente=null;commande(cmd.action,cmd.id);}}
    if(connexionEnCours&&etat.actif){connexionEnCours=false;changerVue(false);}
    if(avant?.actif&&!etat.actif)coeur?.reinitialiser();
    majPatients();majPatient();majSession();majJournal();scene?.etat(patients);
  });
  function preparerCanvas(id){const c=$(id),r=c.getBoundingClientRect(),dpr=Math.min(devicePixelRatio||1,2);if(!r.width||!r.height)return null;const w=Math.round(r.width*dpr),h=Math.round(r.height*dpr);if(c.width!==w||c.height!==h){c.width=w;c.height=h;}const ctx=c.getContext("2d");ctx.setTransform(dpr,0,0,dpr,0,0);ctx.clearRect(0,0,r.width,r.height);return{ctx,w:r.width,h:r.height};}
  let dernierFlottant=0;
  function dessinerFlottant(id,now){
    const c=nodes[id].tag.querySelector(".mf-ecg"),p=patients[id],r=c.getBoundingClientRect();if(!r.width)return;
    const dpr=Math.min(devicePixelRatio||1,2),w=Math.round(r.width*dpr),h=Math.round(r.height*dpr);if(c.width!==w||c.height!==h){c.width=w;c.height=h;}
    const ctx=c.getContext("2d");ctx.clearRect(0,0,w,h);
    const v=p.ecg||[],fs=p.fs||100;
    if(!p.ecgFrais||v.length<fs){ctx.strokeStyle="rgba(138,160,177,.35)";ctx.lineWidth=dpr;ctx.setLineDash([3*dpr,4*dpr]);ctx.beginPath();ctx.moveTo(0,h/2);ctx.lineTo(w,h/2);ctx.stroke();ctx.setLineDash([]);return;}
    // Fenêtre de 3 s qui glisse en continu : on rattrape les 200 ms entre deux instantanés.
    const retard=.3,ecoule=Math.min((now-(p.recuA||now))/1000,retard),fin=v.length-(retard-ecoule)*fs,n=Math.min(2.4*fs,fin-1),debut=fin-n;
    const valides=v.filter(Number.isFinite),moy=valides.reduce((a,b)=>a+b,0)/valides.length,amp=Math.max(...valides.map(x=>Math.abs(x-moy)),p.unite==="adc"?40:.25);
    const code=p.evaluation?.code,couleur=code==="urgence"?"#ff5a6e":code==="attention"?"#ffc533":code==="technique"?"#3fd0f0":"#3cf27a";
    const trace=()=>{ctx.beginPath();let leve=true;for(let i=Math.max(0,Math.floor(debut));i<Math.min(v.length,Math.ceil(fin));i++){const x=v[i];if(!Number.isFinite(x)){leve=true;continue;}const px=(i-debut)/n*w,py=h*.55-(x-moy)/amp*h*.4;if(leve){ctx.moveTo(px,py);leve=false;}else ctx.lineTo(px,py);}ctx.stroke();};
    ctx.lineJoin="round";ctx.strokeStyle=couleur;ctx.globalAlpha=.25;ctx.lineWidth=4*dpr;trace();
    ctx.globalAlpha=1;ctx.lineWidth=1.4*dpr;trace();
    const g=ctx.createLinearGradient(0,0,w*.18,0);g.addColorStop(0,"rgba(4,9,13,1)");g.addColorStop(1,"rgba(4,9,13,0)");ctx.fillStyle=g;ctx.fillRect(0,0,w*.18,h);
  }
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
    ctx.font='11px "Segoe UI",Arial';ctx.textBaseline="middle";
    for(const [i,bpm,spo2]of [[0,180,100],[1,105,90],[2,30,80]]){const y=top+(bottom-top)*i/2;ctx.strokeStyle=css("--t-grille");ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(left,y);ctx.lineTo(right,y);ctx.stroke();ctx.fillStyle=css("--t-fc");ctx.textAlign="right";ctx.fillText(String(bpm),left-5,y);ctx.fillStyle=css("--t-spo2");ctx.textAlign="left";ctx.fillText(String(spo2),right+4,y);}
    if(!H.length){ctx.fillStyle=css("--t-texte");ctx.textAlign="center";ctx.fillText("En attente de mesures",w/2,h/2);return;}
    const end=H[H.length-1].t,start=end-300000;
    for(const[field,color,min,max]of [["bpm",css("--t-fc"),30,180],["spo2",css("--t-spo2"),80,100]]){
      ctx.strokeStyle=color;ctx.lineWidth=1.6;ctx.beginPath();let pen=false,previous=0;
      for(const point of H){const value=point[field];if(!Number.isFinite(value)){pen=false;continue;}const x=left+(point.t-start)/300000*(right-left),y=bottom-clamp((value-min)/(max-min),0,1)*(bottom-top);if(pen&&point.t-previous<2500)ctx.lineTo(x,y);else ctx.moveTo(x,y);pen=true;previous=point.t;}ctx.stroke();
    }
    ctx.textAlign="left";ctx.fillStyle=css("--t-texte");ctx.fillText("−5 min",left,h-5);ctx.textAlign="right";ctx.fillText("Maintenant",right,h-5);
  }
  $("vue3d").addEventListener("click",()=>changerVue(false));$("retour3d").addEventListener("click",()=>changerVue(false));
  $("vueClinique").addEventListener("click",()=>{changerVue(true);commande("centrale");});
  $("demo3d").addEventListener("click",()=>{connexionEnCours=true;commande("demo");});
  $("connexion3d").addEventListener("click",()=>{if(etat?.actif){commande("deconnexion");connexionEnCours=false;}else{connexionEnCours=true;changerVue(true);}});
  $("dossierComplet").addEventListener("click",()=>{if(!etat?.actif)return;commande("patient",selection);changerVue(true);});
  $("acquitter3d").addEventListener("click",()=>commande("acquitter",selection));
  $("fermerInspecteur").addEventListener("click",()=>{revenirService();$("scene3d").focus({preventScroll:true});});
  $("dockDetail").addEventListener("click",()=>{if(etat?.actif)commande("patient",selection);changerVue(true);if(!etat?.actif)commande("centrale");});
  $("basculeJournal").addEventListener("click",()=>{const ouvert=$("panneauJournal").hidden;$("panneauJournal").hidden=!ouvert;$("basculeJournal").setAttribute("aria-expanded",String(ouvert));});
  immersif.addEventListener("change",()=>{const ouvert=document.body.classList.contains("panneau-ouvert");scene?.decalage?.(ouvert?largeurPanneau()/2:0,ouvert?0:decalageService());});
  $("zoomPlus").addEventListener("click",()=>scene?.zoom(.9));$("zoomMoins").addEventListener("click",()=>scene?.zoom(1.1));$("recentrer").addEventListener("click",revenirService);
  $("retourService").addEventListener("click",()=>{revenirService();$("scene3d").focus({preventScroll:true});});
  $("repereEcg").addEventListener("click",()=>consulterCapteur("ecg"));$("repereSpo2").addEventListener("click",()=>consulterCapteur("spo2"));
  $("pleinEcran").addEventListener("click",async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else if($("plan").requestFullscreen)await $("plan").requestFullscreen();}catch{$("annonce3d").textContent="Le plein écran est indisponible dans ce navigateur.";}});
  document.addEventListener("fullscreenchange",()=>{$("pleinEcran").setAttribute("aria-label",document.fullscreenElement?"Quitter le plein écran":"Afficher la maquette en plein écran");});
  document.addEventListener("keydown",e=>{if(vueClinique||e.target.closest("input,textarea,select"))return;if(e.key==="Escape"&&(modePatient||document.body.classList.contains("panneau-ouvert"))){revenirService();return;}if(e.target.closest("button"))return;const i=Number(e.key)-1;if(i>=0&&i<4)selectionner(ids[i]);});
  window.addEventListener("resize",()=>{dessinerEcg();dessinerTendances();});
  function appliquerTheme(t,enregistrer){
    const nuit=t==="nuit";document.documentElement.dataset.theme=nuit?"nuit":"jour";
    $("btnTheme3dTxt").textContent=nuit?"Mode jour":"Mode nuit";$("btnTheme3d").setAttribute("aria-pressed",String(nuit));
    document.querySelector('meta[name="theme-color"]').content=nuit?"#04121d":"#073b5c";
    if(enregistrer){try{localStorage.setItem("centrale.theme",nuit?"nuit":"jour");}catch{}commande("theme",undefined,{theme:nuit?"nuit":"jour"});}
    dessinerTendances();
  }
  $("btnTheme3d").addEventListener("click",()=>appliquerTheme(document.documentElement.dataset.theme==="nuit"?"jour":"nuit",true));
  window.addEventListener("storage",e=>{if(e.key==="centrale.theme")appliquerTheme(e.newValue);});
  appliquerTheme(document.documentElement.dataset.theme);
  // La centrale intégrée s'affiche sous l'en-tête et la barre de retour, quelle que soit leur hauteur.
  function placerCentrale(){document.documentElement.style.setProperty("--haut-clinique",Math.round(document.querySelector(".entete").getBoundingClientRect().bottom||0)+"px");}
  window.addEventListener("resize",placerCentrale);
  function horloge(){$("horloge3d").textContent=new Date().toLocaleTimeString("fr-FR",{hour:"2-digit",minute:"2-digit"});$("horloge3d").dateTime=new Date().toISOString();}horloge();setInterval(horloge,1000);
  function boucle(now){
    if(!document.hidden&&!vueClinique&&now-dernierRendu>=30){
      const dt=Math.min(.05,(now-dernierRendu)/1000||.03);dernierRendu=now;
      const debutRendu=performance.now(),anime=scene?.vue?.animation;
      // 30 images/s pendant la visite, 10 au repos : le décor statique ne monopolise pas le GPU.
      if(!peuVisible&&now-dernierScene>=(anime?30:100)){scene?.dessiner(now);dernierScene=now;}
      const positions=scene?.positions()||{};for(const id of ids){const p=positions[id];if(p){nodes[id].tag.style.left=p.x+"px";nodes[id].tag.style.top=p.y+"px";}}
      if(!modePatient&&!peuVisible&&now-dernierFlottant>=33){dernierFlottant=now;for(const id of ids)dessinerFlottant(id,now);}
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
  majPatients();majPatient();majSession();scene?.decalage?.(0,decalageService());scene?.intro?.();
  // ?patient=p3 : ouvre directement la chambre d'un patient après l'entrée (présentations, captures)
  {const pq=new URLSearchParams(location.search).get("patient");if(pq&&patients[pq])setTimeout(()=>selectionner(pq),reducedMotion.matches?0:2900);}requestAnimationFrame(boucle);
  // État consultable pour valider la liaison et les scénarios d'intégration.
  window.hopital3d={selectionner,revenirService,get vue(){return scene?.vue;},get cibles(){return scene?.positionsCapteurs?.();},get selection(){return selection;},get etat(){return etat;},get patients(){return patients;},get sceneDisponible(){return !!scene?.disponible;},get coeurDisponible(){return !!coeur?.disponible;}};
})();
