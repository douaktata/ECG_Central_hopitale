/* Maquette WebGL autonome : géométrie procédurale, caméra orbitale et sélection.
   Aucun modèle distant, aucune bibliothèque ou connexion réseau nécessaire. */
"use strict";
window.Hopital3D = (() => {
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const add = (a, b) => a.map((v, i) => v + b[i]);
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const mul = (v, s) => v.map((n) => n * s);
  const dot = (a, b) => a.reduce((s, n, i) => s + n * b[i], 0);
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const norm = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
  const rgb = (hex) => hex.match(/\w\w/g).map((c) => parseInt(c, 16) / 255);
  const ROOMS = [{ id: "p1", x: -4.25, z: -3.25 }, { id: "p2", x: 4.25, z: -3.25 }, { id: "p3", x: -4.25, z: 3.25 }, { id: "esp32", x: 4.25, z: 3.25 }];
  const COLORS = { ok: "24a889", attention: "dda642", urgence: "e25267", technique: "26a9ca", attente: "93a8ae" };
  const M = {
    multiply(a, b) { const o = new Float32Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k]; return o; },
    view(e, c) { const z = norm(sub(e, c)), x = norm(cross([0, 1, 0], z)), y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]); },
    ortho(w, h) { return new Float32Array([2 / w, 0, 0, 0, 0, 2 / h, 0, 0, 0, 0, -2 / 120, 0, 0, 0, -1, 1]); },
    project(m, p) { const a = [...p, 1], o = [0, 0, 0, 0]; for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[r] += m[c * 4 + r] * a[c]; return o; },
  };
  class Geometry {
    constructor() { this.data = []; }
    vertex(p, n, c) { this.data.push(...p, ...n, ...c); }
    triangle(a, b, c, color, normals) { const n = norm(cross(sub(b, a), sub(c, a))); [a, b, c].forEach((p, i) => this.vertex(p, normals ? normals[i] : n, color)); }
    quad(a, b, c, d, color) { this.triangle(a, b, c, color); this.triangle(a, c, d, color); }
    box(x, y, z, w, h, d, color) {
      const c = rgb(color), a = x - w / 2, b = x + w / 2, l = y - h / 2, t = y + h / 2, f = z - d / 2, k = z + d / 2;
      this.quad([a,l,k],[b,l,k],[b,t,k],[a,t,k],c); this.quad([b,l,f],[a,l,f],[a,t,f],[b,t,f],c);
      this.quad([b,l,k],[b,l,f],[b,t,f],[b,t,k],c); this.quad([a,l,f],[a,l,k],[a,t,k],[a,t,f],c);
      this.quad([a,t,k],[b,t,k],[b,t,f],[a,t,f],c); this.quad([a,l,f],[b,l,f],[b,l,k],[a,l,k],c);
    }
    sphere(x, y, z, sx, sy, sz, color, steps = 12) {
      const c = rgb(color), point = (u, v) => {
        const n = [Math.sin(v) * Math.cos(u), Math.cos(v), Math.sin(v) * Math.sin(u)];
        return { p: [x + n[0] * sx, y + n[1] * sy, z + n[2] * sz], n: norm([n[0] / sx, n[1] / sy, n[2] / sz]) };
      };
      for (let j = 0; j < steps; j++) for (let i = 0; i < steps * 2; i++) {
        const u = i * Math.PI / steps, v = j * Math.PI / steps, a = point(u, v), b = point(u + Math.PI / steps, v), d = point(u, v + Math.PI / steps), e = point(u + Math.PI / steps, v + Math.PI / steps);
        this.triangle(a.p, d.p, e.p, c, [a.n, d.n, e.n]); this.triangle(a.p, e.p, b.p, c, [a.n, e.n, b.n]);
      }
    }
    tube(a, b, r, color, steps = 10) {
      const axis = norm(sub(b, a)), u = norm(cross(axis, Math.abs(axis[1]) < .9 ? [0,1,0] : [1,0,0])), v = cross(axis, u), c = rgb(color);
      const ring = (i) => add(mul(u, Math.cos(i * 2 * Math.PI / steps) * r), mul(v, Math.sin(i * 2 * Math.PI / steps) * r));
      for (let i = 0; i < steps; i++) {
        const p = ring(i), q = ring(i + 1);
        this.quad(add(a,p),add(b,p),add(b,q),add(a,q),c);
        this.triangle(a, add(a,p), add(a,q), c); this.triangle(b, add(b,q), add(b,p), c);
      }
    }
    wire(points, color, radius = .018) { for (let i = 1; i < points.length; i++) this.tube(points[i - 1], points[i], radius, color, 6); }
  }
  function buildWard() {
    const g = new Geometry();
    // Socle, carrelage, allée centrale et murs en coupe.
    g.box(0,-.35,0,17.8,.65,14.4,"b4c9c7"); g.box(0,-.02,0,17.5,.12,14.1,"e1ece8");
    g.box(0,.055,0,2.6,.025,14,"c0ded7");
    for (let x = -8; x <= 8; x++) g.box(x,.052,0,.015,.009,14,"cddbd6");
    for (let z = -6; z <= 6; z++) g.box(0,.054,z,17.4,.009,.015,"cddbd6");
    g.box(0,1.32,-7,17.5,2.65,.17,"e9f2ed"); g.box(-8.7,.9,0,.17,1.8,14,"d3e4df");
    g.box(8.7,.34,0,.17,.7,14,"d3e4df"); g.box(0,.22,7,17.5,.45,.17,"c7ddd5");
    // Fenêtres, traverses et bande de protection.
    for (const x of [-6.4,-3.1,3.1,6.4]) {
      g.box(x,1.64,-6.89,2.35,1.35,.055,"b3d5de");
      for (const dx of [-1.22,0,1.22]) g.box(x+dx,1.64,-6.83,.055,1.48,.07,"f7fbf7");
      for (const y of [.93,2.35]) g.box(x,y,-6.82,2.5,.055,.07,"f7fbf7");
      g.box(x,.8,-6.82,2.7,.12,.26,"f4f8f4");
    }
    g.box(0,.58,-6.87,17.1,.14,.1,"6eaaa0");
    // Cloisons courtes : on voit les quatre patients depuis la caméra.
    for (const x of [-5.15,5.15]) {
      g.box(x,.55,0,7,.95,.14,"d0e1da"); g.box(x,1.05,0,7.05,.08,.21,"edf5ef");
    }
    for (const x of [-1.5,1.5]) for (const z of [-5.6,5.6]) {
      g.box(x,.75,z,.13,1.5,2.5,"d3e5dd"); g.box(x,1.52,z,.18,.07,2.6,"f2f7f2");
    }
    ROOMS.forEach((r, i) => buildRoom(g, r, i));
    // Poste de soins dans l’allée, ordinateur, tabourets et jardinières.
    g.box(0,.55,-.5,1.7,1.05,1.5,"83b8ad"); g.box(0,1.12,-.5,1.9,.12,1.65,"f0f5ed");
    g.box(0,1.22,-.8,.65,.08,.45,"365d65"); g.tube([0,1.2,-.9],[0,1.7,-.9],.035,"527c81");
    g.box(0,1.69,-.9,.8,.5,.08,"1b424c"); g.box(0,1.69,-.85,.69,.38,.012,"709f9f");
    g.box(.5,1.23,-.1,.24,.12,.32,"e2d9c4");
    for (const z of [1.3,2.2]) { g.tube([0,.1,z],[0,.61,z],.07,"6d9291");g.sphere(0,.65,z,.35,.09,.35,"47776f",8); }
    for (const [x,z] of [[-7.8,6.1],[7.8,-6.1],[.2,5.8]]) {
      g.tube([x,.06,z],[x,.52,z],.28,"f3f4e8",14);
      for (let j=0;j<7;j++) { const a=j*2.4; const tip=[x+Math.sin(a)*.38,.65+j*.09,z+Math.cos(a)*.3];g.tube([x,.4,z],tip,.018,"608b63",6);g.sphere(...tip,.18,.29,.15,j%2?"4b967a":"72ad87",7); }
    }
    // Croix du poste de soins, incrustée sur la façade.
    g.box(0,.65,.264,.5,.12,.025,"edf8ef"); g.box(0,.65,.266,.12,.48,.025,"edf8ef");
    return g;
  }
  function buildRoom(g, r, i) {
    const x = r.x, z = r.z, skin = ["cfaa8b","d5ae97","d7b69e","bb9277"][i];
    // Ombre sous le lit, roulettes, sommier, matelas et rails.
    g.sphere(x,.07,z+.25,1.42,.025,2.35,"b7cdc5",16);
    for (const dx of [-.83,.83]) for (const dz of [-1.45,1.6]) {
      g.tube([x+dx,.19,z+dz],[x+dx,.72,z+dz],.055,"8da5a4");g.sphere(x+dx,.18,z+dz,.12,.13,.1,"527579",8);
    }
    g.box(x,.58,z+.1,2.05,.17,3.65,"91aaa6"); g.box(x,.85,z+.1,2.16,.37,3.85,"f7f8ee");
    g.box(x,.96,z+.12,2.12,.12,3.7,"d8e8df");
    for (const dz of [-1.9,2.08]) { g.box(x,1.03,z+dz,2.25,.65,.15,"e6efe6");g.box(x,1.36,z+dz,2.25,.08,.18,"a1c2b5"); }
    for (const dx of [-1.08,1.08]) { g.tube([x+dx,1.02,z-.4],[x+dx,1.24,z-.4],.035,"82a69e");g.tube([x+dx,1.02,z+1.55],[x+dx,1.24,z+1.55],.035,"82a69e");g.tube([x+dx,1.24,z-.4],[x+dx,1.24,z+1.55],.035,"a4c5b5"); }
    g.sphere(x,1.08,z-1.28,.72,.16,.42,"ffffff",12);
    // Patient allongé : visage, cheveux, cou, blouse, bras et couverture.
    g.sphere(x,1.31,z-1.22,.29,.25,.34,skin,14);g.sphere(x,1.28,z-1.4,.295,.23,.21,i===2?"b6b7b1":"4c433d",12);
    g.sphere(x,1.37,z-1.0,.055,.045,.07,skin,8);g.tube([x,1.23,z-.95],[x,1.2,z-.75],.13,skin);
    g.sphere(x,1.16,z-.15,.5,.24,.68,"85bbbf",12);
    for (const dx of [-.57,.57]) { g.tube([x+dx*.8,1.17,z-.58],[x+dx,1.1,z+.2],.12,"85bbbf");g.tube([x+dx,1.1,z+.2],[x+dx*.95,1.1,z+.7],.09,skin);g.sphere(x+dx*.95,1.11,z+.7,.115,.075,.16,skin,8); }
    g.sphere(x,1.11,z+1.02,.77,.21,1.02,i===1?"8cafbd":"86b8a7",14);
    g.box(x,1.23,z+.35,1.52,.08,.18,"a6cebd");
    for(const dx of [-.36,.36])g.sphere(x+dx,1.08,z+1.86,.17,.1,.2,"b8ccbf",8);
    // Trois électrodes ECG et câbles vers le boîtier au bord du lit.
    const electrodes = [[x-.24,1.36,z-.44],[x+.24,1.36,z-.44],[x+.16,1.34,z+.12]];
    electrodes.forEach((p,j)=>{g.sphere(...p,.09,.025,.09,"f6f6e8",8);g.sphere(p[0],p[1]+.027,p[2],.036,.025,.036,["dfa65a","d87c79","6caa8e"][j],7);g.wire([p,[x+.5+j*.03,1.39,z-.1+j*.08],[x+1.12,1.1,z+.35],[x+1.3,.77,z+.48]],"596d64",.012);});
    g.box(x+1.3,.86,z+.5,.29,.38,.15,i===3?"216f83":"4f8f92");g.box(x+1.3,.91,z+.585,.18,.1,.015,"c3e5d2");
    // Oxymètre au doigt (Wokwi pour la SpO₂), câble et moniteur de chevet.
    g.box(x-.55,1.14,z+.73,.12,.1,.17,"46a4bb");
    g.wire([[x-.55,1.14,z+.76],[x-1.22,1.05,z+.8],[x-1.9,.6,z-.3],[x-1.9,1.9,z-.9]],"357e8d",.017);
    const mx=x-1.95,mz=z-1.1;
    g.tube([mx,.12,mz],[mx,1.8,mz],.045,"839e9d");
    for (const dx of [-.38,.38])g.tube([mx,.13,mz],[mx+dx,.13,mz+.3],.035,"839e9d");
    g.box(mx,1.89,mz,1.06,.81,.2,"e4ece6");g.box(mx,1.93,mz+.11,.93,.6,.025,"10323b");g.box(mx+.41,1.53,mz+.11,.08,.06,.025,"75a89b");
    // Table de nuit, flacon, perfusion et chaise de visite.
    g.box(x+1.94,.57,z-1.6,.9,1.05,.78,"b1c8bc");g.box(x+1.94,1.13,z-1.6,1,.09,.86,"f4f7ec");g.box(x+1.94,.8,z-1.19,.7,.025,.025,"8daea0");
    g.tube([x+2.12,1.18,z-1.65],[x+2.12,1.45,z-1.65],.09,"a8c9d0",10);g.box(x+2.12,1.46,z-1.65,.17,.07,.17,"f4f7ee");
    const ix=x+1.7,iz=z+.2;g.tube([ix,.12,iz],[ix,2.9,iz],.025,"88a8a4");g.tube([ix-.25,2.87,iz],[ix+.25,2.87,iz],.024,"88a8a4");g.box(ix+.15,2.48,iz,.23,.5,.14,"c4e4df");g.wire([[ix+.15,2.2,iz],[ix+.12,1.5,iz],[x+.6,1.1,z+.25]],"86b9b1",.009);
    g.box(x+2.4,.6,z+1.7,.74,.13,.73,"97b3b5");g.box(x+2.4,1,z+2,.74,.7,.1,"97b3b5");for(const dx of [-.28,.28])for(const dz of [-.27,.27])g.tube([x+2.4+dx,.07,z+1.7+dz],[x+2.4+dx,.58,z+1.7+dz],.025,"76969b");
  }
  const VS = `attribute vec3 aPosition,aNormal,aColor;
    uniform mat4 uVP;uniform vec3 uPosition,uSize,uTint;uniform float uEmission;
    varying vec3 vColor,vWorld;varying float vLight;
    void main(){vec3 p=aPosition*uSize+uPosition;vec3 n=normalize(aNormal/uSize);
      float light=.62+.28*max(dot(n,normalize(vec3(-.5,1.,.6))),0.)+.1*max(n.y,0.);
      vLight=mix(light,1.,uEmission);vColor=aColor*uTint;vWorld=p;gl_Position=uVP*vec4(p,1.);}`;
  const FS = `precision mediump float;varying vec3 vColor,vWorld;varying float vLight;
    uniform vec3 uFocus;uniform float uFocusAmount;
    void main(){vec3 color=vColor*vLight;
      float outside=smoothstep(2.8,5.7,length(vWorld.xz-uFocus.xz));
      color=mix(color,vec3(.055,.14,.17),outside*uFocusAmount*.9);
      gl_FragColor=vec4(color,1.);}`;
  function creer(canvas, options = {}) {
    let gl = canvas.getContext("webgl", {antialias:true,alpha:true,preserveDrawingBuffer:false});
    if (!gl) return { disponible:false, dessiner(){}, positions(){return {};}, zoom(){}, recentrer(){}, selectionner(){}, etat(){}, detruire(){} };
    const compile = (type, code) => {const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error(gl.getShaderInfoLog(s));return s;};
    const program=gl.createProgram();gl.attachShader(program,compile(gl.VERTEX_SHADER,VS));gl.attachShader(program,compile(gl.FRAGMENT_SHADER,FS));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error(gl.getProgramInfoLog(program));
    const U=Object.fromEntries(["uVP","uPosition","uSize","uTint","uEmission","uFocus","uFocusAmount"].map(n=>[n,gl.getUniformLocation(program,n)]));
    const A=["aPosition","aNormal","aColor"].map(n=>gl.getAttribLocation(program,n));
    const mesh=(g)=>{const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(g.data),gl.STATIC_DRAW);return{buffer,count:g.data.length/9};};
    const ward=mesh(buildWard()),gBox=new Geometry(),gSphere=new Geometry();gBox.box(0,0,0,1,1,1,"ffffff");gSphere.sphere(0,0,0,1,1,1,"ffffff",10);
    const box=mesh(gBox),sphere=mesh(gSphere),lines=gl.createBuffer();
    const overview={yaw:-.61,pitch:.76,span:23.6,x:0,y:.3,z:0,focus:0};
    const camera={...overview},target={...camera},reducedMotion=matchMedia("(prefers-reduced-motion: reduce)");
    let decalagePx=0,decalageCourant=0,decalageY=0,decalageYCourant=0,selected="p1",patients={},vp=null,drag=null,points={},anchors={},lastTime=0,contextLost=false,flight=null,mode="service",hover=null,projection=null,quality=1;
    const cameraKeys=Object.keys(overview);
    function flyTo(next,duration=1400){
      Object.assign(target,next);
      if(reducedMotion.matches){Object.assign(camera,target);flight=null;return;}
      flight={from:{...camera},to:{...target},start:performance.now(),duration};
    }
    function interruptFlight(){flight=null;Object.assign(target,camera);}
    function focusPatient(id){
      const room=ROOMS.find(r=>r.id===id);if(!room)return;
      selected=id;mode="patient";
      flyTo({yaw:-.38,pitch:.9,span:8.5,x:room.x-.35,y:.8,z:room.z+.15,focus:1});
    }
    const draw=(m,p=[0,0,0],s=[1,1,1],t=[1,1,1],emission=0)=>{
      gl.bindBuffer(gl.ARRAY_BUFFER,m.buffer);A.forEach((a,i)=>{gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,3,gl.FLOAT,false,36,i*12);});
      gl.uniform3fv(U.uPosition,p);gl.uniform3fv(U.uSize,s);gl.uniform3fv(U.uTint,t);gl.uniform1f(U.uEmission,emission);gl.drawArrays(gl.TRIANGLES,0,m.count);
    };
    function positions() {return points;}
    function project(p,w,h){const v=M.project(vp,p);return {x:(v[0]/v[3]*.5+.5)*w,y:(-.5*v[1]/v[3]+.5)*h};}
    function dessiner(time) {
      if(contextLost)return;
      const dt=Math.min(.1,(time-lastTime)/1000||.016);lastTime=time;
      if(flight){
        const progress=clamp((time-flight.start)/flight.duration,0,1),ease=progress**3*(progress*(progress*6-15)+10);
        for(const key of cameraKeys)camera[key]=flight.from[key]+(flight.to[key]-flight.from[key])*ease;
        camera.y+=Math.sin(progress*Math.PI)*.3;
        if(progress===1){Object.assign(camera,flight.to);flight=null;}
      }else for(const key of cameraKeys)camera[key]+=(target[key]-camera[key])*(1-Math.exp(-dt*12));
      const rect=canvas.getBoundingClientRect(),w=rect.width,h=rect.height;if(w<1||h<1)return;
      const dpr=Math.min(window.devicePixelRatio||1,1.25)*quality,pw=Math.round(w*dpr),ph=Math.round(h*dpr);
      if(canvas.width!==pw||canvas.height!==ph){canvas.width=pw;canvas.height=ph;}
      gl.viewport(0,0,pw,ph);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);gl.enable(gl.DEPTH_TEST);gl.useProgram(program);
      const eye=[Math.sin(camera.yaw)*30*Math.cos(camera.pitch),Math.sin(camera.pitch)*30,Math.cos(camera.yaw)*30*Math.cos(camera.pitch)];
      // Espace en haut pour les étiquettes et en bas pour les commandes.
      const center=[camera.x,camera.y,camera.z],aspect=w/h;
      const mobileFactor=aspect<1?(1.1/aspect)*(1-camera.focus)+(1.02/aspect)*camera.focus:1;
      const span=camera.span*mobileFactor;
      // Décalage horizontal (en pixels d'écran) : le patient reste au centre de la zone non couverte par le panneau.
      const lissage=reducedMotion.matches?1:1-Math.exp(-dt*7);
      decalageCourant+=(decalagePx-decalageCourant)*lissage;decalageYCourant+=(decalageY-decalageYCourant)*lissage;
      if(Math.abs(decalageCourant)>.5||Math.abs(decalageYCourant)>.5){
        const z=norm(eye),droite=norm(cross([0,1,0],z)),haut=cross(z,droite),dx=decalageCourant/w*span*aspect,dy=decalageYCourant/h*span;
        for(let i=0;i<3;i++)center[i]+=droite[i]*dx+haut[i]*dy;
      }
      vp=M.multiply(M.ortho(span*aspect,span),M.view(add(eye,center),center));
      projection={eye,center,span,aspect,w,h};
      const focusRoom=ROOMS.find(r=>r.id===selected);
      gl.uniformMatrix4fv(U.uVP,false,vp);gl.uniform3fv(U.uFocus,[focusRoom.x,1,focusRoom.z]);gl.uniform1f(U.uFocusAmount,camera.focus);draw(ward);
      const lineData=[];
      for(const room of ROOMS){
        const p=patients[room.id],e=p?.evaluation,active=!!p?.ecgFrais,color=rgb(COLORS[e?.code]||COLORS.attente),x=room.x,z=room.z;
        // Bande de sélection et voyant du capteur animés par les ondes R reçues.
        if(room.id===selected||room.id===hover){
          const c=rgb("279d86");for(const dx of [-1.35,1.35])draw(box,[x+dx,.085,z+.15],[.045,.03,4.7],c,1);for(const dz of [-2.2,2.5])draw(box,[x,.085,z+dz],[2.75,.03,.045],c,1);
        }
        const beat=active?Math.exp(-Math.max(0,time-(p.beatAt||-10000))/190):0;
        draw(sphere,[x-.24,1.405,z-.44],[.045+beat*.035,.035+beat*.018,.045+beat*.035],active?rgb("35d6a5"):rgb("93aaa8"),1);
        draw(box,[x-1.95,2.31,z-1.1],[1.05,.045,.12],color,1);
        if(active&&p.ecg?.length){
          const values=p.ecg.slice(-90),valid=values.filter(Number.isFinite),mean=valid.reduce((a,b)=>a+b,0)/(valid.length||1),amp=Math.max(...valid.map(v=>Math.abs(v-mean)),.1);
          for(let i=1;i<values.length;i++)if(Number.isFinite(values[i-1])&&Number.isFinite(values[i])){
            for(const [index,value] of [[i-1,values[i-1]],[i,values[i]]])lineData.push(x-2.35+index/(values.length-1)*.72,1.93+(value-mean)/amp*.21,z-1.1+.13,0,0,1,.3,.95,.65);
          }
        }
        points[room.id]=project([x,2.75,z-.35],w,h);
        if(room.id===selected){
          anchors={ecg:project([x-.24,1.42,z-.44],w,h),spo2:project([x-.55,1.2,z+.73],w,h),patient:project([x,1.2,z],w,h)};
          if(camera.focus>.01){
            const radius=1.52+(reducedMotion.matches?0:(time%2400)/2400*.45),pulse=camera.focus;
            for(let i=0;i<80;i++){
              const angle=i*Math.PI*2/80,next=(i+1)*Math.PI*2/80;
              for(const a of [angle,next])lineData.push(x+Math.cos(a)*radius,.092,z+.15+Math.sin(a)*radius*1.38,0,1,0,.18*pulse,.66*pulse,.57*pulse);
            }
          }
        }
      }
      if(lineData.length){
        gl.bindBuffer(gl.ARRAY_BUFFER,lines);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(lineData),gl.DYNAMIC_DRAW);A.forEach((a,i)=>gl.vertexAttribPointer(a,3,gl.FLOAT,false,36,i*12));
        gl.uniform3fv(U.uPosition,[0,0,0]);gl.uniform3fv(U.uSize,[1,1,1]);gl.uniform3fv(U.uTint,[1,1,1]);gl.uniform1f(U.uEmission,1);gl.drawArrays(gl.LINES,0,lineData.length/9);
      }
    }
    // Rayon de sélection contre le volume du patient : cliquer le modèle fonctionne à tout niveau de zoom.
    function pick(clientX,clientY){
      if(!projection)return null;
      const{eye,center,span,aspect,w,h}=projection,rect=canvas.getBoundingClientRect();
      const direction=mul(norm(eye),-1),right=norm(cross([0,1,0],norm(eye))),up=cross(norm(eye),right);
      const sx=((clientX-rect.left)/w-.5)*span*aspect,sy=(.5-(clientY-rect.top)/h)*span;
      const origin=add(add(add(center,eye),mul(right,sx)),mul(up,sy));
      let nearest=Infinity,hit=null;
      for(const room of ROOMS){
        const low=[room.x-1.05,.6,room.z-1.8],high=[room.x+1.05,1.7,room.z+1.95];
        let enter=0,leave=Infinity;
        for(let axis=0;axis<3;axis++){
          if(Math.abs(direction[axis])<1e-8){if(origin[axis]<low[axis]||origin[axis]>high[axis]){leave=-1;break;}continue;}
          const a=(low[axis]-origin[axis])/direction[axis],b=(high[axis]-origin[axis])/direction[axis];enter=Math.max(enter,Math.min(a,b));leave=Math.min(leave,Math.max(a,b));
        }
        if(enter<=leave&&enter<nearest){nearest=enter;hit=room.id;}
      }
      return hit;
    }
    canvas.addEventListener("pointerdown",e=>{drag={id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,moved:false};canvas.setPointerCapture(e.pointerId);});
    canvas.addEventListener("pointermove",e=>{
      if(!drag){hover=pick(e.clientX,e.clientY);canvas.style.cursor=hover?"pointer":"grab";return;}
      if(e.pointerId!==drag.id)return;
      const moved=Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)>5;
      if(moved&&!drag.moved)interruptFlight();drag.moved ||= moved;
      if(drag.moved){const dx=e.clientX-drag.x,dy=e.clientY-drag.y;target.yaw-=dx*.007;target.pitch=clamp(target.pitch+dy*.005,.38,1.35);}
      drag.x=e.clientX;drag.y=e.clientY;
    });
    canvas.addEventListener("pointerup",e=>{if(!drag)return;if(!drag.moved){const hit=pick(e.clientX,e.clientY);if(hit)options.selectionner?.(hit);}drag=null;});
    canvas.addEventListener("pointerleave",()=>{hover=null;});
    canvas.addEventListener("pointercancel",()=>{drag=null;});
    function zoom(factor){interruptFlight();target.span=clamp(target.span*factor,mode==="patient"?5.5:15,38);}
    canvas.addEventListener("wheel",e=>{if(!e.ctrlKey&&!e.metaKey)return;e.preventDefault();zoom(Math.exp(e.deltaY*.001));},{passive:false});
    canvas.addEventListener("keydown",e=>{
      if(!["ArrowLeft","ArrowRight","ArrowUp","ArrowDown","+","-","Home"].includes(e.key))return;e.preventDefault();interruptFlight();
      if(e.key==="ArrowLeft")target.yaw-=.15;if(e.key==="ArrowRight")target.yaw+=.15;if(e.key==="ArrowUp")target.pitch=clamp(target.pitch+.1,.38,1.35);if(e.key==="ArrowDown")target.pitch=clamp(target.pitch-.1,.38,1.35);if(e.key==="+")zoom(.9);if(e.key==="-")zoom(1.1);if(e.key==="Home"){recentrer();options.retourService?.();}
    });
    canvas.addEventListener("webglcontextlost",e=>{e.preventDefault();contextLost=true;options.erreur?.();});
    canvas.addEventListener("webglcontextrestored",()=>location.reload());
    function recentrer(){mode="service";flyTo(overview);}
    // Entrée cinématique : la caméra descend en spirale depuis le haut du bâtiment vers la vue du service.
    function intro(){
      if(reducedMotion.matches)return;
      Object.assign(camera,{...overview,yaw:overview.yaw-1.55,pitch:1.3,span:44});Object.assign(target,camera);
      flyTo(overview,2800);
    }
    return {disponible:true,dessiner,positions,recentrer,intro,selectionner:focusPatient,
      decalage(px,py){decalagePx=px;if(py!==undefined)decalageY=py;},
      positionsCapteurs(){return anchors;},
      get vue(){return {mode,patient:selected,animation:!!flight||cameraKeys.some(key=>Math.abs(target[key]-camera[key])>.002),camera:{...camera}};},
      qualite(value){quality=clamp(value,.75,1);},
      etat(data){patients=data;},zoom,
      detruire(){for(const m of [ward,box,sphere])gl.deleteBuffer(m.buffer);gl.deleteBuffer(lines);gl.deleteProgram(program);}};
  }
  return {creer};
})();
