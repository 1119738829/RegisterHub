import{r as o,j as D,R as ye,a as At}from"./react-DIei6r0b.js";/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ln=e=>e.replace(/([a-z0-9])([A-Z])/g,"$1-$2").toLowerCase(),zn=e=>e.replace(/^([A-Z])|[\s-_]+(\w)/g,(t,n,r)=>r?r.toUpperCase():n.toLowerCase()),vt=e=>{const t=zn(e);return t.charAt(0).toUpperCase()+t.slice(1)},Dt=(...e)=>e.filter((t,n,r)=>!!t&&t.trim()!==""&&r.indexOf(t)===n).join(" ").trim(),Fn=e=>{for(const t in e)if(t.startsWith("aria-")||t==="role"||t==="title")return!0};/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */var Tn={xmlns:"http://www.w3.org/2000/svg",width:24,height:24,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",strokeWidth:2,strokeLinecap:"round",strokeLinejoin:"round"};/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const qn=o.forwardRef(({color:e="currentColor",size:t=24,strokeWidth:n=2,absoluteStrokeWidth:r,className:a="",children:c,iconNode:i,...l},f)=>o.createElement("svg",{ref:f,...Tn,width:t,height:t,stroke:e,strokeWidth:r?Number(n)*24/Number(t):n,className:Dt("lucide",a),...!c&&!Fn(l)&&{"aria-hidden":"true"},...l},[...i.map(([u,h])=>o.createElement(u,h)),...Array.isArray(c)?c:[c]]));/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const s=(e,t)=>{const n=o.forwardRef(({className:r,...a},c)=>o.createElement(qn,{ref:c,iconNode:t,className:Dt(`lucide-${Ln(vt(e))}`,`lucide-${e}`,r),...a}));return n.displayName=vt(e),n};/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Vn=[["path",{d:"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",key:"169zse"}]],Oi=s("activity",Vn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Hn=[["rect",{x:"2",y:"4",width:"20",height:"16",rx:"2",key:"izxlao"}],["path",{d:"M10 4v4",key:"pp8u80"}],["path",{d:"M2 8h20",key:"d11cs7"}],["path",{d:"M6 4v4",key:"1svtjw"}]],ji=s("app-window",Hn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Bn=[["rect",{width:"20",height:"5",x:"2",y:"3",rx:"1",key:"1wp1u1"}],["path",{d:"M4 8v11a2 2 0 0 0 2 2h2",key:"tvwodi"}],["path",{d:"M20 8v11a2 2 0 0 1-2 2h-2",key:"1gkqxj"}],["path",{d:"m9 15 3-3 3 3",key:"1pd0qc"}],["path",{d:"M12 12v9",key:"192myk"}]],Ii=s("archive-restore",Bn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Un=[["rect",{width:"20",height:"5",x:"2",y:"3",rx:"1",key:"1wp1u1"}],["path",{d:"M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8",key:"1s80jp"}],["path",{d:"M10 12h4",key:"a56b0p"}]],Li=s("archive",Un);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Wn=[["path",{d:"M12 17V3",key:"1cwfxf"}],["path",{d:"m6 11 6 6 6-6",key:"12ii2o"}],["path",{d:"M19 21H5",key:"150jfl"}]],zi=s("arrow-down-to-line",Wn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Kn=[["path",{d:"M12 5v14",key:"s699le"}],["path",{d:"m19 12-7 7-7-7",key:"1idqje"}]],Fi=s("arrow-down",Kn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Zn=[["path",{d:"m12 19-7-7 7-7",key:"1l729n"}],["path",{d:"M19 12H5",key:"x3x0zl"}]],Ti=s("arrow-left",Zn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Gn=[["path",{d:"M5 12h14",key:"1ays0h"}],["path",{d:"m12 5 7 7-7 7",key:"xquz4c"}]],qi=s("arrow-right",Gn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Xn=[["path",{d:"m21 16-4 4-4-4",key:"f6ql7i"}],["path",{d:"M17 20V4",key:"1ejh1v"}],["path",{d:"m3 8 4-4 4 4",key:"11wl7u"}],["path",{d:"M7 4v16",key:"1glfcx"}]],Vi=s("arrow-up-down",Xn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Yn=[["path",{d:"M7 7h10v10",key:"1tivn9"}],["path",{d:"M7 17 17 7",key:"1vkiza"}]],Hi=s("arrow-up-right",Yn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Qn=[["path",{d:"m5 12 7-7 7 7",key:"hav0vg"}],["path",{d:"M12 19V5",key:"x0mq9r"}]],Bi=s("arrow-up",Qn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Jn=[["path",{d:"m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526",key:"1yiouv"}],["circle",{cx:"12",cy:"8",r:"6",key:"1vp47v"}]],Ui=s("award",Jn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const er=[["path",{d:"M10.268 21a2 2 0 0 0 3.464 0",key:"vwvbt9"}],["path",{d:"M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742",key:"178tsu"}],["path",{d:"m2 2 20 20",key:"1ooewy"}],["path",{d:"M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05",key:"1hqiys"}]],Wi=s("bell-off",er);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const tr=[["path",{d:"M10.268 21a2 2 0 0 0 3.464 0",key:"vwvbt9"}],["path",{d:"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326",key:"11g9vi"}]],Ki=s("bell",tr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const nr=[["path",{d:"M12 7v14",key:"1akyts"}],["path",{d:"M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",key:"ruj8y"}]],Zi=s("book-open",nr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const rr=[["path",{d:"M12 8V4H8",key:"hb8ula"}],["rect",{width:"16",height:"12",x:"4",y:"8",rx:"2",key:"enze0r"}],["path",{d:"M2 14h2",key:"vft8re"}],["path",{d:"M20 14h2",key:"4cs60a"}],["path",{d:"M15 13v2",key:"1xurst"}],["path",{d:"M9 13v2",key:"rq6x2g"}]],Gi=s("bot",rr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ar=[["path",{d:"M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z",key:"l5xja"}],["path",{d:"M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z",key:"ep3f8r"}],["path",{d:"M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4",key:"1p4c4q"}],["path",{d:"M17.599 6.5a3 3 0 0 0 .399-1.375",key:"tmeiqw"}],["path",{d:"M6.003 5.125A3 3 0 0 0 6.401 6.5",key:"105sqy"}],["path",{d:"M3.477 10.896a4 4 0 0 1 .585-.396",key:"ql3yin"}],["path",{d:"M19.938 10.5a4 4 0 0 1 .585.396",key:"1qfode"}],["path",{d:"M6 18a4 4 0 0 1-1.967-.516",key:"2e4loj"}],["path",{d:"M19.967 17.484A4 4 0 0 1 18 18",key:"159ez6"}]],Xi=s("brain",ar);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const or=[["path",{d:"M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16",key:"jecpp"}],["rect",{width:"20",height:"14",x:"2",y:"6",rx:"2",key:"i6l2r4"}]],Yi=s("briefcase",or);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const cr=[["path",{d:"M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z",key:"1b4qmf"}],["path",{d:"M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2",key:"i71pzd"}],["path",{d:"M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2",key:"10jefs"}],["path",{d:"M10 6h4",key:"1itunk"}],["path",{d:"M10 10h4",key:"tcdvrf"}],["path",{d:"M10 14h4",key:"kelpxr"}],["path",{d:"M10 18h4",key:"1ulq68"}]],Qi=s("building-2",cr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ir=[["path",{d:"M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z",key:"1tc9qg"}],["circle",{cx:"12",cy:"13",r:"3",key:"1vg3eu"}]],Ji=s("camera",ir);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const sr=[["path",{d:"M3 3v16a2 2 0 0 0 2 2h16",key:"c24i48"}],["path",{d:"M18 17V9",key:"2bz60n"}],["path",{d:"M13 17V5",key:"1frdt8"}],["path",{d:"M8 17v-3",key:"17ska0"}]],es=s("chart-column",sr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const lr=[["path",{d:"M20 6 9 17l-5-5",key:"1gmf2c"}]],ts=s("check",lr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ur=[["path",{d:"m6 9 6 6 6-6",key:"qrunsl"}]],ns=s("chevron-down",ur);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const dr=[["path",{d:"m15 18-6-6 6-6",key:"1wnfg3"}]],rs=s("chevron-left",dr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const fr=[["path",{d:"m9 18 6-6-6-6",key:"mthhwq"}]],as=s("chevron-right",fr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const hr=[["path",{d:"m18 15-6-6-6 6",key:"153udz"}]],os=s("chevron-up",hr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const yr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["line",{x1:"12",x2:"12",y1:"8",y2:"12",key:"1pkeuh"}],["line",{x1:"12",x2:"12.01",y1:"16",y2:"16",key:"4dfq90"}]],cs=s("circle-alert",yr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const pr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"m9 12 2 2 4-4",key:"dzmm74"}]],is=s("circle-check",pr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const vr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3",key:"1u773s"}],["path",{d:"M12 17h.01",key:"p32p05"}]],ss=s("circle-help",vr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const mr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"m15 9-6 6",key:"1uzhvr"}],["path",{d:"m9 9 6 6",key:"z0biqf"}]],ls=s("circle-x",mr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const kr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}]],us=s("circle",kr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const gr=[["path",{d:"M11 14h10",key:"1w8e9d"}],["path",{d:"M16 4h2a2 2 0 0 1 2 2v1.344",key:"1e62lh"}],["path",{d:"m17 18 4-4-4-4",key:"z2g111"}],["path",{d:"M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 1.793-1.113",key:"bjbb7m"}],["rect",{x:"8",y:"2",width:"8",height:"4",rx:"1",key:"ublpy"}]],ds=s("clipboard-paste",gr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const br=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["polyline",{points:"12 6 12 12 16 14",key:"68esgv"}]],fs=s("clock",br);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const xr=[["path",{d:"M12 13v8l-4-4",key:"1f5nwf"}],["path",{d:"m12 21 4-4",key:"1lfcce"}],["path",{d:"M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284",key:"ui1hmy"}]],hs=s("cloud-download",xr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const wr=[["path",{d:"M12 13v8",key:"1l5pq0"}],["path",{d:"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242",key:"1pljnt"}],["path",{d:"m8 17 4-4 4 4",key:"1quai1"}]],ys=s("cloud-upload",wr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const _r=[["path",{d:"m18 16 4-4-4-4",key:"1inbqp"}],["path",{d:"m6 8-4 4 4 4",key:"15zrgr"}],["path",{d:"m14.5 4-5 16",key:"e7oirm"}]],ps=s("code-xml",_r);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Mr=[["circle",{cx:"8",cy:"8",r:"6",key:"3yglwk"}],["path",{d:"M18.09 10.37A6 6 0 1 1 10.34 18",key:"t5s6rm"}],["path",{d:"M7 6h1v4",key:"1obek4"}],["path",{d:"m16.71 13.88.7.71-2.82 2.82",key:"1rbuyh"}]],vs=s("coins",Mr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Er=[["path",{d:"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z",key:"9ktpf1"}],["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}]],ms=s("compass",Er);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Cr=[["rect",{width:"14",height:"14",x:"8",y:"8",rx:"2",ry:"2",key:"17jyea"}],["path",{d:"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",key:"zix9uf"}]],ks=s("copy",Cr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Sr=[["path",{d:"m15 10 5 5-5 5",key:"qqa56n"}],["path",{d:"M4 4v7a4 4 0 0 0 4 4h12",key:"z08zvw"}]],gs=s("corner-down-right",Sr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Nr=[["path",{d:"M12 20v2",key:"1lh1kg"}],["path",{d:"M12 2v2",key:"tus03m"}],["path",{d:"M17 20v2",key:"1rnc9c"}],["path",{d:"M17 2v2",key:"11trls"}],["path",{d:"M2 12h2",key:"1t8f8n"}],["path",{d:"M2 17h2",key:"7oei6x"}],["path",{d:"M2 7h2",key:"asdhe0"}],["path",{d:"M20 12h2",key:"1q8mjw"}],["path",{d:"M20 17h2",key:"1fpfkl"}],["path",{d:"M20 7h2",key:"1o8tra"}],["path",{d:"M7 20v2",key:"4gnj0m"}],["path",{d:"M7 2v2",key:"1i4yhu"}],["rect",{x:"4",y:"4",width:"16",height:"16",rx:"2",key:"1vbyd7"}],["rect",{x:"8",y:"8",width:"8",height:"8",rx:"1",key:"z9xiuo"}]],bs=s("cpu",Nr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const $r=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["line",{x1:"22",x2:"18",y1:"12",y2:"12",key:"l9bcsi"}],["line",{x1:"6",x2:"2",y1:"12",y2:"12",key:"13hhkx"}],["line",{x1:"12",x2:"12",y1:"6",y2:"2",key:"10w3f3"}],["line",{x1:"12",x2:"12",y1:"22",y2:"18",key:"15g9kq"}]],xs=s("crosshair",$r);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Pr=[["ellipse",{cx:"12",cy:"5",rx:"9",ry:"3",key:"msslwz"}],["path",{d:"M3 5V19A9 3 0 0 0 21 19V5",key:"1wlel7"}],["path",{d:"M3 12A9 3 0 0 0 21 12",key:"mv7ke4"}]],ws=s("database",Pr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Rr=[["rect",{width:"12",height:"12",x:"2",y:"10",rx:"2",ry:"2",key:"6agr2n"}],["path",{d:"m17.92 14 3.5-3.5a2.24 2.24 0 0 0 0-3l-5-4.92a2.24 2.24 0 0 0-3 0L10 6",key:"1o487t"}],["path",{d:"M6 18h.01",key:"uhywen"}],["path",{d:"M10 14h.01",key:"ssrbsk"}],["path",{d:"M15 6h.01",key:"cblpky"}],["path",{d:"M18 9h.01",key:"2061c0"}]],_s=s("dices",Rr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ar=[["path",{d:"M12 15V3",key:"m9g1x1"}],["path",{d:"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",key:"ih7n3h"}],["path",{d:"m7 10 5 5 5-5",key:"brsn70"}]],Ms=s("download",Ar);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Dr=[["circle",{cx:"12",cy:"12",r:"1",key:"41hilf"}],["circle",{cx:"19",cy:"12",r:"1",key:"1wjl8i"}],["circle",{cx:"5",cy:"12",r:"1",key:"1pcz8c"}]],Es=s("ellipsis",Dr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Or=[["path",{d:"M15 3h6v6",key:"1q9fwt"}],["path",{d:"M10 14 21 3",key:"gplh6r"}],["path",{d:"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",key:"a6xqqp"}]],Cs=s("external-link",Or);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const jr=[["path",{d:"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",key:"ct8e1f"}],["path",{d:"M14.084 14.158a3 3 0 0 1-4.242-4.242",key:"151rxh"}],["path",{d:"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",key:"13bj9a"}],["path",{d:"m2 2 20 20",key:"1ooewy"}]],Ss=s("eye-off",jr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ir=[["path",{d:"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",key:"1nclc0"}],["circle",{cx:"12",cy:"12",r:"3",key:"1v7zrd"}]],Ns=s("eye",Ir);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Lr=[["path",{d:"M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4",key:"1pf5j1"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"m5 12-3 3 3 3",key:"oke12k"}],["path",{d:"m9 18 3-3-3-3",key:"112psh"}]],$s=s("file-code-2",Lr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const zr=[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1",key:"1oajmo"}],["path",{d:"M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1",key:"mpwhp6"}]],Ps=s("file-json",zr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Fr=[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M8 13h2",key:"yr2amv"}],["path",{d:"M14 13h2",key:"un5t4a"}],["path",{d:"M8 17h2",key:"2yhykz"}],["path",{d:"M14 17h2",key:"10kma7"}]],Rs=s("file-spreadsheet",Fr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Tr=[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M10 9H8",key:"b1mrlr"}],["path",{d:"M16 13H8",key:"t4e002"}],["path",{d:"M16 17H8",key:"z1uh3a"}]],As=s("file-text",Tr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const qr=[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M12 12v6",key:"3ahymv"}],["path",{d:"m15 15-3-3-3 3",key:"15xj92"}]],Ds=s("file-up",qr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Vr=[["path",{d:"M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z",key:"96xj49"}]],Os=s("flame",Vr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Hr=[["path",{d:"M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2",key:"18mbvz"}],["path",{d:"M6.453 15h11.094",key:"3shlmq"}],["path",{d:"M8.5 2h7",key:"csnxdl"}]],js=s("flask-conical",Hr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Br=[["circle",{cx:"16",cy:"20",r:"2",key:"1vifvg"}],["path",{d:"M10 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v2",key:"3hgo9p"}],["path",{d:"m22 14-4.5 4.5",key:"1ef6z8"}],["path",{d:"m21 15 1 1",key:"1ejcpy"}]],Is=s("folder-key",Br);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ur=[["path",{d:"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",key:"usdka0"}]],Ls=s("folder-open",Ur);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Wr=[["path",{d:"M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z",key:"hod4my"}],["path",{d:"M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z",key:"w4yl2u"}],["path",{d:"M3 5a2 2 0 0 0 2 2h3",key:"f2jnh7"}],["path",{d:"M3 3v13a2 2 0 0 0 2 2h3",key:"k8epm1"}]],zs=s("folder-tree",Wr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Kr=[["path",{d:"M12.531 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14v6a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341l.427-.473",key:"ol2ft2"}],["path",{d:"m16.5 3.5 5 5",key:"15e6fa"}],["path",{d:"m21.5 3.5-5 5",key:"m0lwru"}]],Fs=s("funnel-x",Kr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Zr=[["path",{d:"M10 20a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341L21.74 4.67A1 1 0 0 0 21 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14z",key:"sc7q7i"}]],Ts=s("funnel",Zr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Gr=[["path",{d:"m12 14 4-4",key:"9kzdfg"}],["path",{d:"M3.34 19a10 10 0 1 1 17.32 0",key:"19p75a"}]],qs=s("gauge",Gr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Xr=[["line",{x1:"6",x2:"6",y1:"3",y2:"15",key:"17qcm7"}],["circle",{cx:"18",cy:"6",r:"3",key:"1h7g24"}],["circle",{cx:"6",cy:"18",r:"3",key:"fqmcym"}],["path",{d:"M18 9a9 9 0 0 1-9 9",key:"n2h4wq"}]],Vs=s("git-branch",Xr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Yr=[["circle",{cx:"18",cy:"18",r:"3",key:"1xkwt0"}],["circle",{cx:"6",cy:"6",r:"3",key:"1lh9wr"}],["path",{d:"M13 6h3a2 2 0 0 1 2 2v7",key:"1yeb86"}],["path",{d:"M11 18H8a2 2 0 0 1-2-2V9",key:"19pyzm"}]],Hs=s("git-compare",Yr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Qr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20",key:"13o1zl"}],["path",{d:"M2 12h20",key:"9i4pu4"}]],Bs=s("globe",Qr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Jr=[["circle",{cx:"9",cy:"12",r:"1",key:"1vctgf"}],["circle",{cx:"9",cy:"5",r:"1",key:"hp0tcf"}],["circle",{cx:"9",cy:"19",r:"1",key:"fkjjf6"}],["circle",{cx:"15",cy:"12",r:"1",key:"1tmaij"}],["circle",{cx:"15",cy:"5",r:"1",key:"19l28e"}],["circle",{cx:"15",cy:"19",r:"1",key:"f4zoj3"}]],Us=s("grip-vertical",Jr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ea=[["line",{x1:"4",x2:"20",y1:"9",y2:"9",key:"4lhtct"}],["line",{x1:"4",x2:"20",y1:"15",y2:"15",key:"vyu0kd"}],["line",{x1:"10",x2:"8",y1:"3",y2:"21",key:"1ggp8o"}],["line",{x1:"16",x2:"14",y1:"3",y2:"21",key:"weycgp"}]],Ws=s("hash",ea);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ta=[["path",{d:"M16 10h2",key:"8sgtl7"}],["path",{d:"M16 14h2",key:"epxaof"}],["path",{d:"M6.17 15a3 3 0 0 1 5.66 0",key:"n6f512"}],["circle",{cx:"9",cy:"11",r:"2",key:"yxgjnd"}],["rect",{x:"2",y:"5",width:"20",height:"14",rx:"2",key:"qneu4z"}]],Ks=s("id-card",ta);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const na=[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",ry:"2",key:"1m3agn"}],["circle",{cx:"9",cy:"9",r:"2",key:"af1f0g"}],["path",{d:"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21",key:"1xmnt7"}]],Zs=s("image",na);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ra=[["polyline",{points:"22 12 16 12 14 15 10 15 8 12 2 12",key:"o97t9d"}],["path",{d:"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",key:"oot6mr"}]],Gs=s("inbox",ra);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const aa=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"M12 16v-4",key:"1dtifu"}],["path",{d:"M12 8h.01",key:"e9boi3"}]],Xs=s("info",aa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const oa=[["path",{d:"M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",key:"1s6t7t"}],["circle",{cx:"16.5",cy:"7.5",r:".5",fill:"currentColor",key:"w0ekpg"}]],Ys=s("key-round",oa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ca=[["path",{d:"M12.4 2.7a2.5 2.5 0 0 1 3.4 0l5.5 5.5a2.5 2.5 0 0 1 0 3.4l-3.7 3.7a2.5 2.5 0 0 1-3.4 0L8.7 9.8a2.5 2.5 0 0 1 0-3.4z",key:"165ttr"}],["path",{d:"m14 7 3 3",key:"1r5n42"}],["path",{d:"m9.4 10.6-6.814 6.814A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814",key:"1ubxi2"}]],Qs=s("key-square",ca);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ia=[["path",{d:"m5 8 6 6",key:"1wu5hv"}],["path",{d:"m4 14 6-6 2-3",key:"1k1g8d"}],["path",{d:"M2 5h12",key:"or177f"}],["path",{d:"M7 2h1",key:"1t2jsx"}],["path",{d:"m22 22-5-10-5 10",key:"don7ne"}],["path",{d:"M14 18h6",key:"1m8k6r"}]],Js=s("languages",ia);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const sa=[["path",{d:"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z",key:"zw3jo"}],["path",{d:"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12",key:"1wduqc"}],["path",{d:"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17",key:"kqbvx6"}]],e1=s("layers",sa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const la=[["rect",{width:"7",height:"9",x:"3",y:"3",rx:"1",key:"10lvy0"}],["rect",{width:"7",height:"5",x:"14",y:"3",rx:"1",key:"16une8"}],["rect",{width:"7",height:"9",x:"14",y:"12",rx:"1",key:"1hutg5"}],["rect",{width:"7",height:"5",x:"3",y:"16",rx:"1",key:"ldoo1y"}]],t1=s("layout-dashboard",la);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ua=[["rect",{width:"7",height:"7",x:"3",y:"3",rx:"1",key:"1g98yp"}],["rect",{width:"7",height:"7",x:"14",y:"3",rx:"1",key:"6d4xhi"}],["rect",{width:"7",height:"7",x:"14",y:"14",rx:"1",key:"nxv5o0"}],["rect",{width:"7",height:"7",x:"3",y:"14",rx:"1",key:"1bb6yr"}]],n1=s("layout-grid",ua);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const da=[["path",{d:"M9 17H7A5 5 0 0 1 7 7h2",key:"8i5ue5"}],["path",{d:"M15 7h2a5 5 0 1 1 0 10h-2",key:"1b9ql8"}],["line",{x1:"8",x2:"16",y1:"12",y2:"12",key:"1jonct"}]],r1=s("link-2",da);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const fa=[["path",{d:"m3 17 2 2 4-4",key:"1jhpwq"}],["path",{d:"m3 7 2 2 4-4",key:"1obspn"}],["path",{d:"M13 6h8",key:"15sg57"}],["path",{d:"M13 12h8",key:"h98zly"}],["path",{d:"M13 18h8",key:"oe0vm4"}]],a1=s("list-checks",fa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ha=[["rect",{x:"3",y:"5",width:"6",height:"6",rx:"1",key:"1defrl"}],["path",{d:"m3 17 2 2 4-4",key:"1jhpwq"}],["path",{d:"M13 6h8",key:"15sg57"}],["path",{d:"M13 12h8",key:"h98zly"}],["path",{d:"M13 18h8",key:"oe0vm4"}]],o1=s("list-todo",ha);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ya=[["path",{d:"M21 12h-8",key:"1bmf0i"}],["path",{d:"M21 6H8",key:"1pqkrb"}],["path",{d:"M21 18h-8",key:"1tm79t"}],["path",{d:"M3 6v4c0 1.1.9 2 2 2h3",key:"1ywdgy"}],["path",{d:"M3 10v6c0 1.1.9 2 2 2h3",key:"2wc746"}]],c1=s("list-tree",ya);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const pa=[["path",{d:"M3 12h.01",key:"nlz23k"}],["path",{d:"M3 18h.01",key:"1tta3j"}],["path",{d:"M3 6h.01",key:"1rqtza"}],["path",{d:"M8 12h13",key:"1za7za"}],["path",{d:"M8 18h13",key:"1lx6n3"}],["path",{d:"M8 6h13",key:"ik3vkj"}]],i1=s("list",pa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const va=[["path",{d:"M21 12a9 9 0 1 1-6.219-8.56",key:"13zald"}]],s1=s("loader-circle",va);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ma=[["rect",{width:"18",height:"11",x:"3",y:"11",rx:"2",ry:"2",key:"1w4ew1"}],["path",{d:"M7 11V7a5 5 0 0 1 9.9-1",key:"1mm8w8"}]],l1=s("lock-open",ma);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ka=[["rect",{width:"18",height:"11",x:"3",y:"11",rx:"2",ry:"2",key:"1w4ew1"}],["path",{d:"M7 11V7a5 5 0 0 1 10 0v4",key:"fwvmzm"}]],u1=s("lock",ka);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ga=[["path",{d:"m16 17 5-5-5-5",key:"1bji2h"}],["path",{d:"M21 12H9",key:"dn1m92"}],["path",{d:"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4",key:"1uf3rs"}]],d1=s("log-out",ga);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ba=[["path",{d:"m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7",key:"132q7q"}],["rect",{x:"2",y:"4",width:"20",height:"16",rx:"2",key:"izxlao"}]],f1=s("mail",ba);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const xa=[["path",{d:"M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0",key:"1r0f0z"}],["circle",{cx:"12",cy:"10",r:"3",key:"ilqhr7"}]],h1=s("map-pin",xa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const wa=[["path",{d:"M15 3h6v6",key:"1q9fwt"}],["path",{d:"m21 3-7 7",key:"1l2asr"}],["path",{d:"m3 21 7-7",key:"tjx5ai"}],["path",{d:"M9 21H3v-6",key:"wtvkvv"}]],y1=s("maximize-2",wa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const _a=[["path",{d:"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",key:"1lielz"}]],p1=s("message-square",_a);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ma=[["path",{d:"m14 10 7-7",key:"oa77jy"}],["path",{d:"M20 10h-6V4",key:"mjg0md"}],["path",{d:"m3 21 7-7",key:"tjx5ai"}],["path",{d:"M4 14h6v6",key:"rmj7iw"}]],v1=s("minimize-2",Ma);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ea=[["path",{d:"M5 12h14",key:"1ays0h"}]],m1=s("minus",Ea);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ca=[["path",{d:"M18 8V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h8",key:"10dyio"}],["path",{d:"M10 19v-3.96 3.15",key:"1irgej"}],["path",{d:"M7 19h5",key:"qswx4l"}],["rect",{width:"6",height:"10",x:"16",y:"12",rx:"2",key:"1egngj"}]],k1=s("monitor-smartphone",Ca);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Sa=[["rect",{width:"20",height:"14",x:"2",y:"3",rx:"2",key:"48i651"}],["line",{x1:"8",x2:"16",y1:"21",y2:"21",key:"1svkeh"}],["line",{x1:"12",x2:"12",y1:"17",y2:"21",key:"vw1qmm"}]],g1=s("monitor",Sa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Na=[["path",{d:"M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z",key:"a7tn18"}]],b1=s("moon",Na);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const $a=[["path",{d:"M14 4.1 12 6",key:"ita8i4"}],["path",{d:"m5.1 8-2.9-.8",key:"1go3kf"}],["path",{d:"m6 12-1.9 2",key:"mnht97"}],["path",{d:"M7.2 2.2 8 5.1",key:"1cfko1"}],["path",{d:"M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z",key:"s0h3yz"}]],x1=s("mouse-pointer-click",$a);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Pa=[["rect",{x:"16",y:"16",width:"6",height:"6",rx:"1",key:"4q2zg0"}],["rect",{x:"2",y:"16",width:"6",height:"6",rx:"1",key:"8cvhb9"}],["rect",{x:"9",y:"2",width:"6",height:"6",rx:"1",key:"1egb70"}],["path",{d:"M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3",key:"1jsf9p"}],["path",{d:"M12 12V8",key:"2874zd"}]],w1=s("network",Pa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ra=[["path",{d:"M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z",key:"e79jfc"}],["circle",{cx:"13.5",cy:"6.5",r:".5",fill:"currentColor",key:"1okk4w"}],["circle",{cx:"17.5",cy:"10.5",r:".5",fill:"currentColor",key:"f64h9f"}],["circle",{cx:"6.5",cy:"12.5",r:".5",fill:"currentColor",key:"qy21gx"}],["circle",{cx:"8.5",cy:"7.5",r:".5",fill:"currentColor",key:"fotxhn"}]],_1=s("palette",Ra);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Aa=[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}],["path",{d:"M9 3v18",key:"fh3hqa"}],["path",{d:"m16 15-3-3 3-3",key:"14y99z"}]],M1=s("panel-left-close",Aa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Da=[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}],["path",{d:"M9 3v18",key:"fh3hqa"}],["path",{d:"m14 9 3 3-3 3",key:"8010ee"}]],E1=s("panel-left-open",Da);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Oa=[["path",{d:"M13.234 20.252 21 12.3",key:"1cbrk9"}],["path",{d:"m16 6-8.414 8.586a2 2 0 0 0 0 2.828 2 2 0 0 0 2.828 0l8.414-8.586a4 4 0 0 0 0-5.656 4 4 0 0 0-5.656 0l-8.415 8.585a6 6 0 1 0 8.486 8.486",key:"1pkts6"}]],C1=s("paperclip",Oa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ja=[["rect",{x:"14",y:"4",width:"4",height:"16",rx:"1",key:"zuxfzm"}],["rect",{x:"6",y:"4",width:"4",height:"16",rx:"1",key:"1okwgv"}]],S1=s("pause",ja);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ia=[["path",{d:"M12 20h9",key:"t2du7b"}],["path",{d:"M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z",key:"1ykcvy"}]],N1=s("pen-line",Ia);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const La=[["path",{d:"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",key:"1a8usu"}],["path",{d:"m15 5 4 4",key:"1mk7zo"}]],$1=s("pencil",La);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const za=[["path",{d:"M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384",key:"9njp5v"}]],P1=s("phone",za);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Fa=[["path",{d:"M12 17v5",key:"bb1du9"}],["path",{d:"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",key:"1nkz8b"}]],R1=s("pin",Fa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ta=[["polygon",{points:"6 3 20 12 6 21 6 3",key:"1oa8hb"}]],A1=s("play",Ta);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const qa=[["path",{d:"M12 22v-5",key:"1ega77"}],["path",{d:"M9 8V2",key:"14iosj"}],["path",{d:"M15 8V2",key:"18g5xt"}],["path",{d:"M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z",key:"osxo6l"}]],D1=s("plug",qa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Va=[["path",{d:"M5 12h14",key:"1ays0h"}],["path",{d:"M12 5v14",key:"s699le"}]],O1=s("plus",Va);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ha=[["path",{d:"M12 2v10",key:"mnfbl"}],["path",{d:"M18.4 6.6a9 9 0 1 1-12.77.04",key:"obofu9"}]],j1=s("power",Ha);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ba=[["rect",{width:"5",height:"5",x:"3",y:"3",rx:"1",key:"1tu5fj"}],["rect",{width:"5",height:"5",x:"16",y:"3",rx:"1",key:"1v8r4q"}],["rect",{width:"5",height:"5",x:"3",y:"16",rx:"1",key:"1x03jg"}],["path",{d:"M21 16h-3a2 2 0 0 0-2 2v3",key:"177gqh"}],["path",{d:"M21 21v.01",key:"ents32"}],["path",{d:"M12 7v3a2 2 0 0 1-2 2H7",key:"8crl2c"}],["path",{d:"M3 12h.01",key:"nlz23k"}],["path",{d:"M12 3h.01",key:"n36tog"}],["path",{d:"M12 16v.01",key:"133mhm"}],["path",{d:"M16 12h1",key:"1slzba"}],["path",{d:"M21 12v.01",key:"1lwtk9"}],["path",{d:"M12 21v-1",key:"1880an"}]],I1=s("qr-code",Ba);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ua=[["path",{d:"M4.9 19.1C1 15.2 1 8.8 4.9 4.9",key:"1vaf9d"}],["path",{d:"M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5",key:"u1ii0m"}],["circle",{cx:"12",cy:"12",r:"2",key:"1c9p78"}],["path",{d:"M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5",key:"1j5fej"}],["path",{d:"M19.1 4.9C23 8.8 23 15.1 19.1 19",key:"10b0cb"}]],L1=s("radio",Ua);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Wa=[["path",{d:"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",key:"v9h5vc"}],["path",{d:"M21 3v5h-5",key:"1q7to0"}],["path",{d:"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",key:"3uifl3"}],["path",{d:"M8 16H3v5",key:"1cv678"}]],z1=s("refresh-cw",Wa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ka=[["path",{d:"M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z",key:"m3kijz"}],["path",{d:"m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z",key:"1fmvmk"}],["path",{d:"M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0",key:"1f8sc4"}],["path",{d:"M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5",key:"qeys4"}]],F1=s("rocket",Ka);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Za=[["path",{d:"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8",key:"1357e3"}],["path",{d:"M3 3v5h5",key:"1xhq8a"}]],T1=s("rotate-ccw",Za);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ga=[["path",{d:"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",key:"1c8476"}],["path",{d:"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7",key:"1ydtos"}],["path",{d:"M7 3v4a1 1 0 0 0 1 1h7",key:"t51u73"}]],q1=s("save",Ga);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Xa=[["path",{d:"m21 21-4.34-4.34",key:"14j7rj"}],["circle",{cx:"11",cy:"11",r:"8",key:"4ej97u"}]],V1=s("search",Xa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ya=[["path",{d:"M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",key:"1ffxy3"}],["path",{d:"m21.854 2.147-10.94 10.939",key:"12cjpa"}]],H1=s("send",Ya);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Qa=[["path",{d:"M20 7h-9",key:"3s1dr2"}],["path",{d:"M14 17H5",key:"gfn3mx"}],["circle",{cx:"17",cy:"17",r:"3",key:"18b49y"}],["circle",{cx:"7",cy:"7",r:"3",key:"dfmy0x"}]],B1=s("settings-2",Qa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ja=[["rect",{width:"20",height:"8",x:"2",y:"2",rx:"2",ry:"2",key:"ngkwjq"}],["rect",{width:"20",height:"8",x:"2",y:"14",rx:"2",ry:"2",key:"iecqi9"}],["line",{x1:"6",x2:"6.01",y1:"6",y2:"6",key:"16zg32"}],["line",{x1:"6",x2:"6.01",y1:"18",y2:"18",key:"nzw8ys"}]],U1=s("server",Ja);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const eo=[["path",{d:"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z",key:"1qme2f"}],["circle",{cx:"12",cy:"12",r:"3",key:"1v7zrd"}]],W1=s("settings",eo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const to=[["circle",{cx:"18",cy:"5",r:"3",key:"gq8acd"}],["circle",{cx:"6",cy:"12",r:"3",key:"w7nqdw"}],["circle",{cx:"18",cy:"19",r:"3",key:"1xt0gg"}],["line",{x1:"8.59",x2:"15.42",y1:"13.51",y2:"17.49",key:"47mynk"}],["line",{x1:"15.41",x2:"8.59",y1:"6.51",y2:"10.49",key:"1n3mei"}]],K1=s("share-2",to);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const no=[["path",{d:"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",key:"oel41y"}],["path",{d:"M12 8v4",key:"1got3b"}],["path",{d:"M12 16h.01",key:"1drbdi"}]],Z1=s("shield-alert",no);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ro=[["path",{d:"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",key:"oel41y"}],["path",{d:"m9 12 2 2 4-4",key:"dzmm74"}]],G1=s("shield-check",ro);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ao=[["path",{d:"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",key:"oel41y"}]],X1=s("shield",ao);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const oo=[["path",{d:"m18 14 4 4-4 4",key:"10pe0f"}],["path",{d:"m18 2 4 4-4 4",key:"pucp1d"}],["path",{d:"M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22",key:"1ailkh"}],["path",{d:"M2 6h1.972a4 4 0 0 1 3.6 2.2",key:"km57vx"}],["path",{d:"M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45",key:"os18l9"}]],Y1=s("shuffle",oo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const co=[["line",{x1:"21",x2:"14",y1:"4",y2:"4",key:"obuewd"}],["line",{x1:"10",x2:"3",y1:"4",y2:"4",key:"1q6298"}],["line",{x1:"21",x2:"12",y1:"12",y2:"12",key:"1iu8h1"}],["line",{x1:"8",x2:"3",y1:"12",y2:"12",key:"ntss68"}],["line",{x1:"21",x2:"16",y1:"20",y2:"20",key:"14d8ph"}],["line",{x1:"12",x2:"3",y1:"20",y2:"20",key:"m0wm8r"}],["line",{x1:"14",x2:"14",y1:"2",y2:"6",key:"14e1ph"}],["line",{x1:"8",x2:"8",y1:"10",y2:"14",key:"1i6ji0"}],["line",{x1:"16",x2:"16",y1:"18",y2:"22",key:"1lctlv"}]],Q1=s("sliders-horizontal",co);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const io=[["line",{x1:"4",x2:"4",y1:"21",y2:"14",key:"1p332r"}],["line",{x1:"4",x2:"4",y1:"10",y2:"3",key:"gb41h5"}],["line",{x1:"12",x2:"12",y1:"21",y2:"12",key:"hf2csr"}],["line",{x1:"12",x2:"12",y1:"8",y2:"3",key:"1kfi7u"}],["line",{x1:"20",x2:"20",y1:"21",y2:"16",key:"1lhrwl"}],["line",{x1:"20",x2:"20",y1:"12",y2:"3",key:"16vvfq"}],["line",{x1:"2",x2:"6",y1:"14",y2:"14",key:"1uebub"}],["line",{x1:"10",x2:"14",y1:"8",y2:"8",key:"1yglbp"}],["line",{x1:"18",x2:"22",y1:"16",y2:"16",key:"1jxqpz"}]],J1=s("sliders-vertical",io);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const so=[["rect",{width:"14",height:"20",x:"5",y:"2",rx:"2",ry:"2",key:"1yt0o3"}],["path",{d:"M12 18h.01",key:"mhygvu"}]],el=s("smartphone",so);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const lo=[["path",{d:"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z",key:"4pj2yx"}],["path",{d:"M20 3v4",key:"1olli1"}],["path",{d:"M22 5h-4",key:"1gvqau"}],["path",{d:"M4 17v2",key:"vumght"}],["path",{d:"M5 18H3",key:"zchphs"}]],tl=s("sparkles",lo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const uo=[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}]],nl=s("square",uo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const fo=[["path",{d:"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",key:"r04s7s"}]],rl=s("star",fo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ho=[["path",{d:"M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z",key:"qazsjp"}],["path",{d:"M15 3v4a2 2 0 0 0 2 2h4",key:"40519r"}]],al=s("sticky-note",ho);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const yo=[["circle",{cx:"12",cy:"12",r:"4",key:"4exip2"}],["path",{d:"M12 2v2",key:"tus03m"}],["path",{d:"M12 20v2",key:"1lh1kg"}],["path",{d:"m4.93 4.93 1.41 1.41",key:"149t6j"}],["path",{d:"m17.66 17.66 1.41 1.41",key:"ptbguv"}],["path",{d:"M2 12h2",key:"1t8f8n"}],["path",{d:"M20 12h2",key:"1q8mjw"}],["path",{d:"m6.34 17.66-1.41 1.41",key:"1m8zz5"}],["path",{d:"m19.07 4.93-1.41 1.41",key:"1shlcs"}]],ol=s("sun",yo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const po=[["path",{d:"M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",key:"vktsd0"}],["circle",{cx:"7.5",cy:"7.5",r:".5",fill:"currentColor",key:"kqv944"}]],cl=s("tag",po);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const vo=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["circle",{cx:"12",cy:"12",r:"6",key:"1vlfrh"}],["circle",{cx:"12",cy:"12",r:"2",key:"1c9p78"}]],il=s("target",vo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const mo=[["path",{d:"M12 19h8",key:"baeox8"}],["path",{d:"m4 17 6-6-6-6",key:"1yngyt"}]],sl=s("terminal",mo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ko=[["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6",key:"4alrt4"}],["path",{d:"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2",key:"v07s0e"}],["line",{x1:"10",x2:"10",y1:"11",y2:"17",key:"1uufr5"}],["line",{x1:"14",x2:"14",y1:"11",y2:"17",key:"xtxkd"}]],ll=s("trash-2",ko);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const go=[["path",{d:"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",key:"wmoenq"}],["path",{d:"M12 9v4",key:"juzpu7"}],["path",{d:"M12 17h.01",key:"p32p05"}]],ul=s("triangle-alert",go);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const bo=[["path",{d:"M12 3v12",key:"1x0j5s"}],["path",{d:"m17 8-5-5-5 5",key:"7q97r8"}],["path",{d:"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",key:"ih7n3h"}]],dl=s("upload",bo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const xo=[["path",{d:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2",key:"1yyitq"}],["path",{d:"M16 3.128a4 4 0 0 1 0 7.744",key:"16gr8j"}],["path",{d:"M22 21v-2a4 4 0 0 0-3-3.87",key:"kshegd"}],["circle",{cx:"9",cy:"7",r:"4",key:"nufk8"}]],fl=s("users",xo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const wo=[["path",{d:"m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72",key:"ul74o6"}],["path",{d:"m14 7 3 3",key:"1r5n42"}],["path",{d:"M5 6v4",key:"ilb8ba"}],["path",{d:"M19 14v4",key:"blhpug"}],["path",{d:"M10 2v2",key:"7u0qdc"}],["path",{d:"M7 8H3",key:"zfb6yr"}],["path",{d:"M21 16h-4",key:"1cnmox"}],["path",{d:"M11 3H9",key:"1obp7u"}]],hl=s("wand-sparkles",wo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const _o=[["path",{d:"m16 16-2 2 2 2",key:"kkc6pm"}],["path",{d:"M3 12h15a3 3 0 1 1 0 6h-4",key:"1cl7v7"}],["path",{d:"M3 18h7",key:"sq21v6"}],["path",{d:"M3 6h18",key:"d0wm0j"}]],yl=s("wrap-text",_o);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Mo=[["path",{d:"M18 6 6 18",key:"1bl5f8"}],["path",{d:"m6 6 12 12",key:"d8bk6v"}]],pl=s("x",Mo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Eo=[["path",{d:"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",key:"cbrjhi"}]],vl=s("wrench",Eo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Co=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],ml=s("zap",Co);var mt=1,So=.9,No=.8,$o=.17,Oe=.1,je=.999,Po=.9999,Ro=.99,Ao=/[\\\/_+.#"@\[\(\{&]/,Do=/[\\\/_+.#"@\[\(\{&]/g,Oo=/[\s-]/,Ot=/[\s-]/g;function He(e,t,n,r,a,c,i){if(c===t.length)return a===e.length?mt:Ro;var l=`${a},${c}`;if(i[l]!==void 0)return i[l];for(var f=r.charAt(c),u=n.indexOf(f,a),h=0,d,y,g,m;u>=0;)d=He(e,t,n,r,u+1,c+1,i),d>h&&(u===a?d*=mt:Ao.test(e.charAt(u-1))?(d*=No,g=e.slice(a,u-1).match(Do),g&&a>0&&(d*=Math.pow(je,g.length))):Oo.test(e.charAt(u-1))?(d*=So,m=e.slice(a,u-1).match(Ot),m&&a>0&&(d*=Math.pow(je,m.length))):(d*=$o,a>0&&(d*=Math.pow(je,u-a))),e.charAt(u)!==t.charAt(c)&&(d*=Po)),(d<Oe&&n.charAt(u-1)===r.charAt(c+1)||r.charAt(c+1)===r.charAt(c)&&n.charAt(u-1)!==r.charAt(c))&&(y=He(e,t,n,r,u+1,c+2,i),y*Oe>d&&(d=y*Oe)),d>h&&(h=d),u=n.indexOf(f,u+1);return i[l]=h,h}function kt(e){return e.toLowerCase().replace(Ot," ")}function jo(e,t,n){return e=n&&n.length>0?`${e+" "+n.join(" ")}`:e,He(e,t,kt(e),kt(t),0,0,{})}var Io=Object.defineProperty,pe=(e,t)=>Io(e,"name",{value:t,configurable:!0}),jt=!!(typeof window<"u"&&window.document&&window.document.createElement);function ee(e,t,{checkForDefaultPrevented:n=!0}={}){return pe(function(a){if(e==null||e(a),n===!1||!a||!a.defaultPrevented)return t==null?void 0:t(a)},"handleEvent")}pe(ee,"composeEventHandlers");function Lo(e){var t;if(!jt)throw new Error("Cannot access window outside of the DOM");return((t=e==null?void 0:e.ownerDocument)==null?void 0:t.defaultView)??window}pe(Lo,"getOwnerWindow");function Be(e){if(!jt)throw new Error("Cannot access document outside of the DOM");return(e==null?void 0:e.ownerDocument)??document}pe(Be,"getOwnerDocument");function It(e,t=!1){const{activeElement:n}=Be(e);if(!(n!=null&&n.nodeName))return null;if(Lt(n)&&n.contentDocument)return It(n.contentDocument.body,t);if(t){const r=n.getAttribute("aria-activedescendant");if(r){const a=Be(n).getElementById(r);if(a)return a}}return n}pe(It,"getActiveElement");function Lt(e){return e.tagName==="IFRAME"}pe(Lt,"isFrame");var zo=Object.defineProperty,tt=(e,t)=>zo(e,"name",{value:t,configurable:!0});function Ue(e,t){if(typeof e=="function")return e(t);e!=null&&(e.current=t)}tt(Ue,"setRef");function te(...e){return t=>{let n=!1;const r=e.map(a=>{const c=Ue(a,t);return!n&&typeof c=="function"&&(n=!0),c});if(n)return()=>{for(let a=0;a<r.length;a++){const c=r[a];typeof c=="function"?c():Ue(e[a],null)}}}}tt(te,"composeRefs");function ve(...e){return o.useCallback(te(...e),e)}tt(ve,"useComposedRefs");var Fo=Object.defineProperty,V=(e,t)=>Fo(e,"name",{value:t,configurable:!0});function To(e,t){const n=o.createContext(t);n.displayName=e+"Context";const r=V(c=>{const{children:i,...l}=c,f=o.useMemo(()=>l,Object.values(l));return D.jsx(n.Provider,{value:f,children:i})},"Provider");r.displayName=e+"Provider";function a(c,i={}){const{optional:l=!1}=i,f=o.useContext(n);if(f)return f;if(t!==void 0)return t;if(!l)throw new Error(`\`${c}\` must be used within \`${e}\``)}return V(a,"useContext"),[r,a]}V(To,"createContext");function zt(e,t=[]){let n=[];function r(c,i){const l=o.createContext(i);l.displayName=c+"Context";const f=n.length;n=[...n,i];const u=V(d=>{var x;const{scope:y,children:g,...m}=d,v=((x=y==null?void 0:y[e])==null?void 0:x[f])||l,k=o.useMemo(()=>m,Object.values(m));return D.jsx(v.Provider,{value:k,children:g})},"Provider");u.displayName=c+"Provider";function h(d,y,g={}){var x;const{optional:m=!1}=g,v=((x=y==null?void 0:y[e])==null?void 0:x[f])||l,k=o.useContext(v);if(k)return k;if(i!==void 0)return i;if(!m)throw new Error(`\`${d}\` must be used within \`${c}\``)}return V(h,"useContext"),[u,h]}V(r,"createContext");const a=V(()=>{const c=n.map(i=>o.createContext(i));return V(function(l){const f=(l==null?void 0:l[e])||c;return o.useMemo(()=>({[`__scope${e}`]:{...l,[e]:f}}),[l,f])},"useScope")},"createScope");return a.scopeName=e,[r,Ft(a,...t)]}V(zt,"createContextScope");function Ft(...e){const t=e[0];if(e.length===1)return t;const n=V(()=>{const r=e.map(a=>({useScope:a(),scopeName:a.scopeName}));return V(function(c){const i=r.reduce((l,{useScope:f,scopeName:u})=>{const d=f(c)[`__scope${u}`];return{...l,...d}},{});return o.useMemo(()=>({[`__scope${t.scopeName}`]:i}),[i])},"useComposedScopes")},"createScope");return n.scopeName=t.scopeName,n}V(Ft,"composeContextScopes");var ne=globalThis!=null&&globalThis.document?o.useLayoutEffect:()=>{},qo=Object.defineProperty,Vo=(e,t)=>qo(e,"name",{value:t,configurable:!0}),Ho=ye[" useId ".trim().toString()]||(()=>{}),Bo=0;function W(e){const[t,n]=o.useState(Ho());return ne(()=>{e||n(r=>r??String(Bo++))},[e]),e||(t?`radix-${t}`:"")}Vo(W,"useId");var Uo=Object.defineProperty,Wo=(e,t)=>Uo(e,"name",{value:t,configurable:!0}),gt=ye[" useEffectEvent ".trim().toString()],bt=ye[" useInsertionEffect ".trim().toString()];function Tt(e){if(typeof gt=="function")return gt(e);const t=o.useRef(()=>{throw new Error("Cannot call an event handler while rendering.")});return typeof bt=="function"?bt(()=>{t.current=e}):ne(()=>{t.current=e}),o.useMemo(()=>((...n)=>{var r;return(r=t.current)==null?void 0:r.call(t,...n)}),[])}Wo(Tt,"useEffectEvent");var Ko=Object.defineProperty,ge=(e,t)=>Ko(e,"name",{value:t,configurable:!0}),Zo=ye[" useInsertionEffect ".trim().toString()]||ne;function qt({prop:e,defaultProp:t,onChange:n=ge(()=>{},"onChange"),caller:r}){const[a,c,i]=Vt({defaultProp:t,onChange:n}),l=e!==void 0,f=l?e:a,u=o.useCallback(h=>{var d;if(l){const y=Ht(h)?h(e):h;y!==e&&((d=i.current)==null||d.call(i,y))}else c(h)},[l,e,c,i]);return[f,u]}ge(qt,"useControllableState");function Vt({defaultProp:e,onChange:t}){const[n,r]=o.useState(e),a=o.useRef(n),c=o.useRef(t);return Zo(()=>{c.current=t},[t]),o.useEffect(()=>{var i;a.current!==n&&((i=c.current)==null||i.call(c,n),a.current=n)},[n,a]),[n,r,c]}ge(Vt,"useUncontrolledState");function Ht(e){return typeof e=="function"}ge(Ht,"isFunction");var xt=Symbol("RADIX:SYNC_STATE");function Go(e,t,n,r){const{prop:a,defaultProp:c,onChange:i,caller:l}=t,f=a!==void 0,u=Tt(i),h=[{...n,state:c}];r&&h.push(r);const[d,y]=o.useReducer((k,x)=>{if(x.type===xt)return{...k,state:x.state};const $=e(k,x);return f&&!Object.is($.state,k.state)&&u($.state),$},...h),g=d.state,m=o.useRef(g);o.useEffect(()=>{m.current!==g&&(m.current=g,f||u(g))},[g,m,f]);const v=o.useMemo(()=>a!==void 0?{...d,state:a}:d,[d,a]);return o.useEffect(()=>{f&&!Object.is(a,d.state)&&y({type:xt,state:a})},[a,d.state,f]),[v,y]}ge(Go,"useControllableStateReducer");var Xo=Object.defineProperty,F=(e,t)=>Xo(e,"name",{value:t,configurable:!0});function nt(e){const t=o.forwardRef((n,r)=>{let{children:a,...c}=n,i=null,l=!1;const f=[];a=Gt(a),o.Children.forEach(a,y=>{var g;if(Kt(y)){l=!0;const m=y;let v="child"in m.props?m.props.child:m.props.children;for(;rt(v)&&typeof $e=="function";)v=$e(v._payload);i=Qo(m,v),f.push((g=i==null?void 0:i.props)==null?void 0:g.children)}else f.push(y)}),i?i=o.cloneElement(i,void 0,f):!l&&o.Children.count(a)===1&&o.isValidElement(a)&&(i=a);const u=i?Wt(i):void 0,h=ve(r,u);if(!i){if(a||a===0)throw new Error(l?tc(e):ec(e));return a}const d=Ut(c,i.props??{});return i.type!==o.Fragment&&(d.ref=r?h:u),o.cloneElement(i,d)});return t.displayName=`${e}.Slot`,t}F(nt,"createSlot");var Bt=Symbol.for("radix.slottable");function Yo(e){const t=F(n=>"child"in n?n.children(n.child):n.children,"Slottable");return t.displayName=`${e}.Slottable`,t.__radixId=Bt,t}F(Yo,"createSlottable");var Qo=F((e,t)=>"child"in e.props?o.isValidElement(t)?o.cloneElement(t,void 0,e.props.children(t.props.children)):null:o.isValidElement(t)?t:null,"getSlottableElementFromSlottable");function Ut(e,t){const n={...t};for(const r in t){const a=e[r],c=t[r];/^on[A-Z]/.test(r)?a&&c?n[r]=(...l)=>{const f=c(...l);return a(...l),f}:a&&(n[r]=a):r==="style"?n[r]={...a,...c}:r==="className"?n[r]=[a,c].filter(Boolean).join(" "):r==="aria-describedby"&&(n[r]=Xt(c,a))}return{...e,...n}}F(Ut,"mergeProps");function Wt(e){var r,a;let t=(r=Object.getOwnPropertyDescriptor(e.props,"ref"))==null?void 0:r.get,n=t&&"isReactWarning"in t&&t.isReactWarning;return n?e.ref:(t=(a=Object.getOwnPropertyDescriptor(e,"ref"))==null?void 0:a.get,n=t&&"isReactWarning"in t&&t.isReactWarning,n?e.props.ref:e.props.ref||e.ref)}F(Wt,"getElementRef");function Kt(e){return o.isValidElement(e)&&typeof e.type=="function"&&"__radixId"in e.type&&e.type.__radixId===Bt}F(Kt,"isSlottable");var Jo=Symbol.for("react.lazy");function rt(e){return e!=null&&typeof e=="object"&&"$$typeof"in e&&e.$$typeof===Jo&&"_payload"in e&&Zt(e._payload)}F(rt,"isLazyComponent");function Zt(e){return typeof e=="object"&&e!==null&&"then"in e}F(Zt,"isPromiseLike");function Gt(e){let t=e;for(;rt(t)&&typeof $e=="function";)t=$e(t._payload);return t}F(Gt,"useUnwrappedLazy");function Xt(...e){const t=new Set;for(const n of e)if(typeof n=="string")for(const r of String(n).trim().split(/\s+/))r&&t.add(r);return t.size>0?Array.from(t).join(" "):void 0}F(Xt,"concatAriaDescribedby");var ec=F(e=>`${e} failed to slot onto its children. Expected a single React element child or \`Slottable\`.`,"createSlotError"),tc=F(e=>`${e} failed to slot onto its \`Slottable\`. Expected \`Slottable\` to receive a single React element child.`,"createSlottableError"),$e=ye[" use ".trim().toString()],nc=Object.defineProperty,rc=(e,t)=>nc(e,"name",{value:t,configurable:!0}),ac=["a","button","div","form","h2","h3","img","input","label","li","nav","ol","p","select","span","svg","ul"],H=ac.reduce((e,t)=>{const n=nt(`Primitive.${t}`),r=o.forwardRef((a,c)=>{const{asChild:i,...l}=a,f=i?n:t;return typeof window<"u"&&(window[Symbol.for("radix-ui")]=!0),D.jsx(f,{...l,ref:c})});return r.displayName=`Primitive.${t}`,{...e,[t]:r}},{});function Yt(e,t){e&&At.flushSync(()=>e.dispatchEvent(t))}rc(Yt,"dispatchDiscreteCustomEvent");var oc=Object.defineProperty,cc=(e,t)=>oc(e,"name",{value:t,configurable:!0}),wt=ye[" useInsertionEffect ".trim().toString()];function he(e){const t=o.useRef(e);return typeof wt=="function"?wt(()=>{t.current=e}):ne(()=>{t.current=e}),o.useMemo(()=>((...n)=>{var r;return(r=t.current)==null?void 0:r.call(t,...n)}),[])}cc(he,"useCallbackRef");var ic=Object.defineProperty,I=(e,t)=>ic(e,"name",{value:t,configurable:!0}),We="dismissableLayer.update",sc="dismissableLayer.pointerDownOutside",lc="dismissableLayer.focusOutside",_t,Qt=o.createContext({layers:new Set,layersWithOutsidePointerEventsDisabled:new Set,branches:new Set,dismissableSurfaces:new Set}),uc=o.forwardRef(I(function(t,n){const{disableOutsidePointerEvents:r=!1,deferPointerDownOutside:a=!1,onEscapeKeyDown:c,onPointerDownOutside:i,onFocusOutside:l,onInteractOutside:f,onDismiss:u,...h}=t,d=o.useContext(Qt),[y,g]=o.useState(null),m=(y==null?void 0:y.ownerDocument)??(globalThis==null?void 0:globalThis.document),[,v]=o.useState({}),k=ve(n,g),x=Array.from(d.layers),[$]=[...d.layersWithOutsidePointerEventsDisabled].slice(-1),b=$?x.indexOf($):-1,S=y?x.indexOf(y):-1,M=d.layersWithOutsidePointerEventsDisabled.size>0,_=S>=b,C=o.useRef(!1),j=en(R=>{i==null||i(R),f==null||f(R),R.defaultPrevented||u==null||u()},{ownerDocument:m,deferPointerDownOutside:a,isDeferredPointerDownOutsideRef:C,dismissableSurfaces:d.dismissableSurfaces,shouldHandlePointerDownOutside:o.useCallback(R=>{if(!(R instanceof Node))return!1;const oe=[...d.branches].some(Z=>Z.contains(R));return _&&!oe},[d.branches,_])}),T=tn(R=>{if(a&&C.current)return;const oe=R.target;[...d.branches].some(J=>J.contains(oe))||(l==null||l(R),f==null||f(R),R.defaultPrevented||u==null||u())},m),Y=y?S===x.length-1:!1,q=he(R=>{R.key==="Escape"&&(c==null||c(R),!R.defaultPrevented&&u&&(R.preventDefault(),u()))});return o.useEffect(()=>{if(Y)return m.addEventListener("keydown",q,{capture:!0}),()=>m.removeEventListener("keydown",q,{capture:!0})},[m,Y,q]),o.useEffect(()=>{if(y)return r&&(d.layersWithOutsidePointerEventsDisabled.size===0&&(_t=m.body.style.pointerEvents,m.body.style.pointerEvents="none"),d.layersWithOutsidePointerEventsDisabled.add(y)),d.layers.add(y),Ke(),()=>{r&&(d.layersWithOutsidePointerEventsDisabled.delete(y),d.layersWithOutsidePointerEventsDisabled.size===0&&(m.body.style.pointerEvents=_t))}},[y,m,r,d]),o.useEffect(()=>()=>{y&&(d.layers.delete(y),d.layersWithOutsidePointerEventsDisabled.delete(y),Ke())},[y,d]),o.useEffect(()=>{const R=I(()=>v({}),"handleUpdate");return document.addEventListener(We,R),()=>document.removeEventListener(We,R)},[]),D.jsx(H.div,{...h,ref:k,style:{pointerEvents:M?_?"auto":"none":void 0,...t.style},onFocusCapture:ee(t.onFocusCapture,T.onFocusCapture),onBlurCapture:ee(t.onBlurCapture,T.onBlurCapture),onPointerDownCapture:ee(t.onPointerDownCapture,j.onPointerDownCapture)})},"DismissableLayer"));function Jt(){const e=o.useContext(Qt),[t,n]=o.useState(null);return o.useEffect(()=>{if(t)return e.dismissableSurfaces.add(t),()=>{e.dismissableSurfaces.delete(t)}},[t,e.dismissableSurfaces]),n}I(Jt,"useDismissableLayerSurface");var dc=I(()=>!0,"IS_TRUE");function en(e,t){const{ownerDocument:n=globalThis==null?void 0:globalThis.document,deferPointerDownOutside:r=!1,isDeferredPointerDownOutsideRef:a,dismissableSurfaces:c,shouldHandlePointerDownOutside:i=dc}=t,l=he(e),f=o.useRef(!1),u=o.useRef(!1),h=o.useRef(new Map),d=o.useRef(()=>{});return o.useEffect(()=>{function y(){u.current=!1,a.current=!1,h.current.clear()}I(y,"resetOutsideInteraction");function g(){return Array.from(h.current.values()).some(Boolean)}I(g,"isOutsideInteractionIntercepted");function m(b){if(!u.current)return;const S=b.target;S instanceof Node&&[...c].some(_=>_.contains(S))||h.current.set(b.type,!0),b.type==="click"&&window.setTimeout(()=>{u.current&&d.current()},0)}I(m,"handleInteractionCapture");function v(b){u.current&&h.current.set(b.type,!1)}I(v,"handleInteractionBubble");const k=I(b=>{if(b.target&&!f.current){let S=function(){n.removeEventListener("click",d.current);const _=g();y(),_||at(sc,l,M,{discrete:!0})};if(I(S,"handleAndDispatchPointerDownOutsideEvent"),!i(b.target)){n.removeEventListener("click",d.current),y(),f.current=!1;return}const M={originalEvent:b};u.current=!0,a.current=r&&b.button===0,h.current.clear(),!r||b.button!==0?S():(n.removeEventListener("click",d.current),d.current=S,n.addEventListener("click",d.current,{once:!0}))}else n.removeEventListener("click",d.current),y();f.current=!1},"handlePointerDown"),x=["pointerup","mousedown","mouseup","touchstart","touchend","click"];for(const b of x)n.addEventListener(b,m,!0),n.addEventListener(b,v);const $=window.setTimeout(()=>{n.addEventListener("pointerdown",k)},0);return()=>{window.clearTimeout($),n.removeEventListener("pointerdown",k),n.removeEventListener("click",d.current);for(const b of x)n.removeEventListener(b,m,!0),n.removeEventListener(b,v)}},[n,l,r,a,c,i]),{onPointerDownCapture:I(()=>f.current=!0,"onPointerDownCapture")}}I(en,"usePointerDownOutside");function tn(e,t=globalThis==null?void 0:globalThis.document){const n=he(e),r=o.useRef(!1);return o.useEffect(()=>{const a=I(c=>{c.target&&!r.current&&at(lc,n,{originalEvent:c},{discrete:!1})},"handleFocus");return t.addEventListener("focusin",a),()=>t.removeEventListener("focusin",a)},[t,n]),{onFocusCapture:I(()=>r.current=!0,"onFocusCapture"),onBlurCapture:I(()=>r.current=!1,"onBlurCapture")}}I(tn,"useFocusOutside");function Ke(){const e=new CustomEvent(We);document.dispatchEvent(e)}I(Ke,"dispatchUpdate");function at(e,t,n,{discrete:r}){const a=n.originalEvent.target,c=new CustomEvent(e,{bubbles:!1,cancelable:!0,detail:n});t&&a.addEventListener(e,t,{once:!0}),r?Yt(a,c):a.dispatchEvent(c)}I(at,"handleAndDispatchCustomEvent");var fc=Object.defineProperty,O=(e,t)=>fc(e,"name",{value:t,configurable:!0}),Ie="focusScope.autoFocusOnMount",Le="focusScope.autoFocusOnUnmount",Mt={bubbles:!1,cancelable:!0},hc=o.forwardRef(O(function(t,n){const{loop:r=!1,trapped:a=!1,branches:c,onMountAutoFocus:i,onUnmountAutoFocus:l,...f}=t,[u,h]=o.useState(null),d=he(i),y=he(l),g=o.useRef(null),m=ve(n,h),v=o.useRef(c);o.useEffect(()=>{v.current=c});const k=o.useCallback(b=>{var S;return b?u!=null&&u.contains(b)?!0:!!((S=v.current)!=null&&S.some(M=>M.contains(b))):!1},[u]),x=o.useRef({paused:!1,pause(){this.paused=!0},resume(){this.paused=!1}}).current;o.useEffect(()=>{if(a){let b=function(C){if(x.paused||!u)return;const j=C.target;k(j)?g.current=j:G(g.current,{select:!0})},S=function(C){if(x.paused||!u)return;const j=C.relatedTarget;j!==null&&(k(j)||G(g.current,{select:!0}))},M=function(C){if(document.activeElement===document.body)for(const T of C)T.removedNodes.length>0&&G(u)};O(b,"handleFocusIn"),O(S,"handleFocusOut"),O(M,"handleMutations"),document.addEventListener("focusin",b),document.addEventListener("focusout",S);const _=new MutationObserver(M);return u&&_.observe(u,{childList:!0,subtree:!0}),()=>{document.removeEventListener("focusin",b),document.removeEventListener("focusout",S),_.disconnect()}}},[a,u,x.paused,k]),o.useEffect(()=>{if(u){Et.add(x);const b=document.activeElement;if(!u.contains(b)){const M=new CustomEvent(Ie,Mt);u.addEventListener(Ie,d),u.dispatchEvent(M),M.defaultPrevented||(on(dn(ot(u)),{select:!0}),document.activeElement===b&&G(u))}return()=>{u.removeEventListener(Ie,d);const M=u.ownerDocument,_=CustomEvent;setTimeout(()=>{const C=new _(Le,Mt);u.addEventListener(Le,y),u.dispatchEvent(C),C.defaultPrevented||G(b??M.body,{select:!0}),u.removeEventListener(Le,y),Et.remove(x)},0)}}},[u,d,y,x]);const $=o.useCallback(b=>{if(!r&&!a||x.paused)return;const S=b.key==="Tab"&&!b.altKey&&!b.ctrlKey&&!b.metaKey,M=document.activeElement;if(S&&M){const _=b.currentTarget,[C,j]=cn(_);C&&j?!b.shiftKey&&M===j?(b.preventDefault(),r&&G(C,{select:!0})):b.shiftKey&&M===C&&(b.preventDefault(),r&&G(j,{select:!0})):M===_&&b.preventDefault()}},[r,a,x.paused]);return D.jsx(H.div,{tabIndex:-1,...f,ref:m,onKeyDown:$})},"FocusScope")),nn=o.createContext(null);function rn({registry:e,children:t}){return e?D.jsx(nn.Provider,{value:e,children:t}):t}O(rn,"FocusScopeBranchProvider");function an(){const[e,t]=o.useState([]),n=o.useMemo(()=>({add:O(r=>t(a=>a.includes(r)?a:[...a,r]),"add"),remove:O(r=>t(a=>a.filter(c=>c!==r)),"remove")}),[]);return{nodes:e,registry:n}}O(an,"useFocusScopeBranchRegistry");function yc(e){const t=o.useContext(nn);o.useEffect(()=>{if(!(!e||!t))return t.add(e),()=>t.remove(e)},[e,t])}O(yc,"useFocusScopeBranch");function on(e,{select:t=!1}={}){const n=document.activeElement;for(const r of e)if(G(r,{select:t}),document.activeElement!==n)return}O(on,"focusFirst");function cn(e){const t=ot(e),n=Ze(t,e),r=Ze(t.reverse(),e);return[n,r]}O(cn,"getTabbableEdges");function ot(e){const t=[],r=e.ownerDocument.createTreeWalker(e,NodeFilter.SHOW_ELEMENT,{acceptNode:O(a=>{const c=a.tagName==="INPUT"&&a.type==="hidden";return a.disabled||a.hidden||c?NodeFilter.FILTER_SKIP:a.tabIndex>=0?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP},"acceptNode")});for(;r.nextNode();)t.push(r.currentNode);return t}O(ot,"getTabbableCandidates");function Ze(e,t){const n=typeof t.checkVisibility=="function"&&t.checkVisibility({checkVisibilityCSS:!0});for(const r of e)if(!(n?!r.checkVisibility({checkVisibilityCSS:!0}):sn(r,{upTo:t})))return r}O(Ze,"findVisible");function sn(e,{upTo:t}){if(getComputedStyle(e).visibility==="hidden")return!0;for(;e;){if(t!==void 0&&e===t)return!1;if(getComputedStyle(e).display==="none")return!0;e=e.parentElement}return!1}O(sn,"isHidden");function ln(e){return e.tagName==="INPUT"&&typeof e.select=="function"}O(ln,"isSelectableInput");function G(e,{select:t=!1}={}){if(e&&e.focus){const r=(e.ownerDocument??document).activeElement;e.focus({preventScroll:!0}),e!==r&&ln(e)&&t&&e.select()}}O(G,"focus");var Et=un();function un(){let e=[];return{add(t){const n=e[0];t!==n&&(n==null||n.pause()),e=Ge(e,t),e.unshift(t)},remove(t){var n;e=Ge(e,t),(n=e[0])==null||n.resume()}}}O(un,"createFocusScopesStack");function Ge(e,t){const n=[...e],r=n.indexOf(t);return r!==-1&&n.splice(r,1),n}O(Ge,"arrayRemove");function dn(e){return e.filter(t=>t.tagName!=="A")}O(dn,"removeLinks");var pc=Object.defineProperty,vc=(e,t)=>pc(e,"name",{value:t,configurable:!0}),mc=o.forwardRef(vc(function(t,n){var f;const{container:r,...a}=t,[c,i]=o.useState(!1);ne(()=>i(!0),[]);const l=r||c&&((f=globalThis==null?void 0:globalThis.document)==null?void 0:f.body);return l?At.createPortal(D.jsx(H.div,{...a,ref:n}),l):null},"Portal")),kc=Object.defineProperty,X=(e,t)=>kc(e,"name",{value:t,configurable:!0});function fn(e,t){return o.useReducer((n,r)=>t[n][r]??n,e)}X(fn,"useStateMachine");var ct=X(e=>{const{present:t,children:n}=e,r=hn(t),a=typeof n=="function"?n({present:r.isPresent}):o.Children.only(n),c=yn(r.ref,pn(a));return typeof n=="function"||r.isPresent?o.cloneElement(a,{ref:c}):null},"Presence");function hn(e){const[t,n]=o.useState(),r=o.useRef(null),a=o.useRef(e),c=o.useRef("none"),i=o.useRef(void 0),l=e?"mounted":"unmounted",[f,u]=fn(l,{mounted:{UNMOUNT:"unmounted",ANIMATION_OUT:"unmountSuspended"},unmountSuspended:{MOUNT:"mounted",ANIMATION_END:"unmounted"},unmounted:{MOUNT:"mounted"}});return o.useEffect(()=>{f==="mounted"?(c.current=i.current??le(r.current),i.current=void 0):c.current="none"},[f]),ne(()=>{const h=r.current,d=a.current;if(d!==e){const g=c.current,m=le(h);e?(i.current=m,u("MOUNT")):m==="none"||(h==null?void 0:h.display)==="none"?u("UNMOUNT"):u(d&&g!==m?"ANIMATION_OUT":"UNMOUNT"),a.current=e}},[e,u]),ne(()=>{if(t){let h;const d=t.ownerDocument.defaultView??window,y=X(m=>{const k=le(r.current).includes(CSS.escape(m.animationName));if(m.target===t&&k&&(u("ANIMATION_END"),!a.current)){const x=t.style.animationFillMode;t.style.animationFillMode="forwards",h=d.setTimeout(()=>{t.style.animationFillMode==="forwards"&&(t.style.animationFillMode=x)})}},"handleAnimationEnd"),g=X(m=>{m.target===t&&(c.current=le(r.current))},"handleAnimationStart");return t.addEventListener("animationstart",g),t.addEventListener("animationcancel",y),t.addEventListener("animationend",y),()=>{d.clearTimeout(h),t.removeEventListener("animationstart",g),t.removeEventListener("animationcancel",y),t.removeEventListener("animationend",y)}}else u("ANIMATION_END")},[t,u]),{isPresent:["mounted","unmountSuspended"].includes(f),ref:o.useCallback(h=>{if(h){const d=getComputedStyle(h);r.current=d,i.current=le(d)}else r.current=null;n(h)},[])}}X(hn,"usePresence");function Xe(e,t){if(typeof e=="function")return e(t);e!=null&&(e.current=t)}X(Xe,"setRef");function yn(...e){const t=o.useRef(e);return t.current=e,o.useCallback(n=>{const r=t.current;let a=!1;const c=r.map(i=>{const l=Xe(i,n);return!a&&typeof l=="function"&&(a=!0),l});if(a)return()=>{for(let i=0;i<c.length;i++){const l=c[i];typeof l=="function"?l():Xe(r[i],null)}}},[])}X(yn,"useStableComposedRefs");function le(e){return(e==null?void 0:e.animationName)||"none"}X(le,"getAnimationName");function pn(e){var r,a;let t=(r=Object.getOwnPropertyDescriptor(e.props,"ref"))==null?void 0:r.get,n=t&&"isReactWarning"in t&&t.isReactWarning;return n?e.ref:(t=(a=Object.getOwnPropertyDescriptor(e,"ref"))==null?void 0:a.get,n=t&&"isReactWarning"in t&&t.isReactWarning,n?e.props.ref:e.props.ref||e.ref)}X(pn,"getElementRef");var gc=Object.defineProperty,it=(e,t)=>gc(e,"name",{value:t,configurable:!0}),we=0,B=null;function bc(e){return st(),e.children}it(bc,"FocusGuards");function st(){o.useEffect(()=>{B||(B={start:Ye(),end:Ye()});const{start:e,end:t}=B;return document.body.firstElementChild!==e&&document.body.insertAdjacentElement("afterbegin",e),document.body.lastElementChild!==t&&document.body.insertAdjacentElement("beforeend",t),we++,()=>{we===1&&(B==null||B.start.remove(),B==null||B.end.remove(),B=null),we=Math.max(0,we-1)}},[])}it(st,"useFocusGuards");function Ye(){const e=document.createElement("span");return e.setAttribute("data-radix-focus-guard",""),e.tabIndex=0,e.style.outline="none",e.style.opacity="0",e.style.position="fixed",e.style.pointerEvents="none",e}it(Ye,"createFocusGuard");var U=function(){return U=Object.assign||function(t){for(var n,r=1,a=arguments.length;r<a;r++){n=arguments[r];for(var c in n)Object.prototype.hasOwnProperty.call(n,c)&&(t[c]=n[c])}return t},U.apply(this,arguments)};function vn(e,t){var n={};for(var r in e)Object.prototype.hasOwnProperty.call(e,r)&&t.indexOf(r)<0&&(n[r]=e[r]);if(e!=null&&typeof Object.getOwnPropertySymbols=="function")for(var a=0,r=Object.getOwnPropertySymbols(e);a<r.length;a++)t.indexOf(r[a])<0&&Object.prototype.propertyIsEnumerable.call(e,r[a])&&(n[r[a]]=e[r[a]]);return n}function xc(e,t,n){if(n||arguments.length===2)for(var r=0,a=t.length,c;r<a;r++)(c||!(r in t))&&(c||(c=Array.prototype.slice.call(t,0,r)),c[r]=t[r]);return e.concat(c||Array.prototype.slice.call(t))}var Se="right-scroll-bar-position",Ne="width-before-scroll-bar",wc="with-scroll-bars-hidden",_c="--removed-body-scroll-bar-size";function ze(e,t){return typeof e=="function"?e(t):e&&(e.current=t),e}function Mc(e,t){var n=o.useState(function(){return{value:e,callback:t,facade:{get current(){return n.value},set current(r){var a=n.value;a!==r&&(n.value=r,n.callback(r,a))}}}})[0];return n.callback=t,n.facade}var Ec=typeof window<"u"?o.useLayoutEffect:o.useEffect,Ct=new WeakMap;function Cc(e,t){var n=Mc(null,function(r){return e.forEach(function(a){return ze(a,r)})});return Ec(function(){var r=Ct.get(n);if(r){var a=new Set(r),c=new Set(e),i=n.current;a.forEach(function(l){c.has(l)||ze(l,null)}),c.forEach(function(l){a.has(l)||ze(l,i)})}Ct.set(n,e)},[e]),n}function Sc(e){return e}function Nc(e,t){t===void 0&&(t=Sc);var n=[],r=!1,a={read:function(){if(r)throw new Error("Sidecar: could not `read` from an `assigned` medium. `read` could be used only with `useMedium`.");return n.length?n[n.length-1]:e},useMedium:function(c){var i=t(c,r);return n.push(i),function(){n=n.filter(function(l){return l!==i})}},assignSyncMedium:function(c){for(r=!0;n.length;){var i=n;n=[],i.forEach(c)}n={push:function(l){return c(l)},filter:function(){return n}}},assignMedium:function(c){r=!0;var i=[];if(n.length){var l=n;n=[],l.forEach(c),i=n}var f=function(){var h=i;i=[],h.forEach(c)},u=function(){return Promise.resolve().then(f)};u(),n={push:function(h){i.push(h),u()},filter:function(h){return i=i.filter(h),n}}}};return a}function $c(e){e===void 0&&(e={});var t=Nc(null);return t.options=U({async:!0,ssr:!1},e),t}var mn=function(e){var t=e.sideCar,n=vn(e,["sideCar"]);if(!t)throw new Error("Sidecar: please provide `sideCar` property to import the right car");var r=t.read();if(!r)throw new Error("Sidecar medium not found");return o.createElement(r,U({},n))};mn.isSideCarExport=!0;function Pc(e,t){return e.useMedium(t),mn}var kn=$c(),Fe=function(){},Pe=o.forwardRef(function(e,t){var n=o.useRef(null),r=o.useState({onScrollCapture:Fe,onWheelCapture:Fe,onTouchMoveCapture:Fe}),a=r[0],c=r[1],i=e.forwardProps,l=e.children,f=e.className,u=e.removeScrollBar,h=e.enabled,d=e.shards,y=e.sideCar,g=e.noRelative,m=e.noIsolation,v=e.inert,k=e.allowPinchZoom,x=e.as,$=x===void 0?"div":x,b=e.gapMode,S=vn(e,["forwardProps","children","className","removeScrollBar","enabled","shards","sideCar","noRelative","noIsolation","inert","allowPinchZoom","as","gapMode"]),M=y,_=Cc([n,t]),C=U(U({},S),a);return o.createElement(o.Fragment,null,h&&o.createElement(M,{sideCar:kn,removeScrollBar:u,shards:d,noRelative:g,noIsolation:m,inert:v,setCallbacks:c,allowPinchZoom:!!k,lockRef:n,gapMode:b}),i?o.cloneElement(o.Children.only(l),U(U({},C),{ref:_})):o.createElement($,U({},C,{className:f,ref:_}),l))});Pe.defaultProps={enabled:!0,removeScrollBar:!0,inert:!1};Pe.classNames={fullWidth:Ne,zeroRight:Se};var Rc=function(){if(typeof __webpack_nonce__<"u")return __webpack_nonce__};function Ac(){if(!document)return null;var e=document.createElement("style");e.type="text/css";var t=Rc();return t&&e.setAttribute("nonce",t),e}function Dc(e,t){e.styleSheet?e.styleSheet.cssText=t:e.appendChild(document.createTextNode(t))}function Oc(e){var t=document.head||document.getElementsByTagName("head")[0];t.appendChild(e)}var jc=function(){var e=0,t=null;return{add:function(n){e==0&&(t=Ac())&&(Dc(t,n),Oc(t)),e++},remove:function(){e--,!e&&t&&(t.parentNode&&t.parentNode.removeChild(t),t=null)}}},Ic=function(){var e=jc();return function(t,n){o.useEffect(function(){return e.add(t),function(){e.remove()}},[t&&n])}},gn=function(){var e=Ic(),t=function(n){var r=n.styles,a=n.dynamic;return e(r,a),null};return t},Lc={left:0,top:0,right:0,gap:0},Te=function(e){return parseInt(e||"",10)||0},zc=function(e){var t=window.getComputedStyle(document.body),n=t[e==="padding"?"paddingLeft":"marginLeft"],r=t[e==="padding"?"paddingTop":"marginTop"],a=t[e==="padding"?"paddingRight":"marginRight"];return[Te(n),Te(r),Te(a)]},Fc=function(e){if(e===void 0&&(e="margin"),typeof window>"u")return Lc;var t=zc(e),n=document.documentElement.clientWidth,r=window.innerWidth;return{left:t[0],top:t[1],right:t[2],gap:Math.max(0,r-n+t[2]-t[0])}},Tc=gn(),fe="data-scroll-locked",qc=function(e,t,n,r){var a=e.left,c=e.top,i=e.right,l=e.gap;return n===void 0&&(n="margin"),`
  .`.concat(wc,` {
   overflow: hidden `).concat(r,`;
   padding-right: `).concat(l,"px ").concat(r,`;
  }
  body[`).concat(fe,`] {
    overflow: hidden `).concat(r,`;
    overscroll-behavior: contain;
    `).concat([t&&"position: relative ".concat(r,";"),n==="margin"&&`
    padding-left: `.concat(a,`px;
    padding-top: `).concat(c,`px;
    padding-right: `).concat(i,`px;
    margin-left:0;
    margin-top:0;
    margin-right: `).concat(l,"px ").concat(r,`;
    `),n==="padding"&&"padding-right: ".concat(l,"px ").concat(r,";")].filter(Boolean).join(""),`
  }
  
  .`).concat(Se,` {
    right: `).concat(l,"px ").concat(r,`;
  }
  
  .`).concat(Ne,` {
    margin-right: `).concat(l,"px ").concat(r,`;
  }
  
  .`).concat(Se," .").concat(Se,` {
    right: 0 `).concat(r,`;
  }
  
  .`).concat(Ne," .").concat(Ne,` {
    margin-right: 0 `).concat(r,`;
  }
  
  body[`).concat(fe,`] {
    `).concat(_c,": ").concat(l,`px;
  }
`)},St=function(){var e=parseInt(document.body.getAttribute(fe)||"0",10);return isFinite(e)?e:0},Vc=function(){o.useEffect(function(){return document.body.setAttribute(fe,(St()+1).toString()),function(){var e=St()-1;e<=0?document.body.removeAttribute(fe):document.body.setAttribute(fe,e.toString())}},[])},Hc=function(e){var t=e.noRelative,n=e.noImportant,r=e.gapMode,a=r===void 0?"margin":r;Vc();var c=o.useMemo(function(){return Fc(a)},[a]);return o.createElement(Tc,{styles:qc(c,!t,a,n?"":"!important")})},Qe=!1;if(typeof window<"u")try{var _e=Object.defineProperty({},"passive",{get:function(){return Qe=!0,!0}});window.addEventListener("test",_e,_e),window.removeEventListener("test",_e,_e)}catch{Qe=!1}var ce=Qe?{passive:!1}:!1,Bc=function(e){return e.tagName==="TEXTAREA"},bn=function(e,t){if(!(e instanceof Element))return!1;var n=window.getComputedStyle(e);return n[t]!=="hidden"&&!(n.overflowY===n.overflowX&&!Bc(e)&&n[t]==="visible")},Uc=function(e){return bn(e,"overflowY")},Wc=function(e){return bn(e,"overflowX")},Nt=function(e,t){var n=t.ownerDocument,r=t;do{typeof ShadowRoot<"u"&&r instanceof ShadowRoot&&(r=r.host);var a=xn(e,r);if(a){var c=wn(e,r),i=c[1],l=c[2];if(i>l)return!0}r=r.parentNode}while(r&&r!==n.body);return!1},Kc=function(e){var t=e.scrollTop,n=e.scrollHeight,r=e.clientHeight;return[t,n,r]},Zc=function(e){var t=e.scrollLeft,n=e.scrollWidth,r=e.clientWidth;return[t,n,r]},xn=function(e,t){return e==="v"?Uc(t):Wc(t)},wn=function(e,t){return e==="v"?Kc(t):Zc(t)},Gc=function(e,t){return e==="h"&&t==="rtl"?-1:1},Xc=function(e,t,n,r,a){var c=Gc(e,window.getComputedStyle(t).direction),i=c*r,l=n.target,f=t.contains(l),u=!1,h=i>0,d=0,y=0;do{if(!l)break;var g=wn(e,l),m=g[0],v=g[1],k=g[2],x=v-k-c*m;(m||x)&&xn(e,l)&&(d+=x,y+=m);var $=l.parentNode;l=$&&$.nodeType===Node.DOCUMENT_FRAGMENT_NODE?$.host:$}while(!f&&l!==document.body||f&&(t.contains(l)||t===l));return(h&&Math.abs(d)<1||!h&&Math.abs(y)<1)&&(u=!0),u},Me=function(e){return"changedTouches"in e?[e.changedTouches[0].clientX,e.changedTouches[0].clientY]:[0,0]},$t=function(e){return[e.deltaX,e.deltaY]},Pt=function(e){return e&&"current"in e?e.current:e},Yc=function(e,t){return e[0]===t[0]&&e[1]===t[1]},Qc=function(e){return`
  .block-interactivity-`.concat(e,` {pointer-events: none;}
  .allow-interactivity-`).concat(e,` {pointer-events: all;}
`)},Jc=0,ie=[];function ei(e){var t=o.useRef([]),n=o.useRef([0,0]),r=o.useRef(),a=o.useState(Jc++)[0],c=o.useState(gn)[0],i=o.useRef(e);o.useEffect(function(){i.current=e},[e]),o.useEffect(function(){if(e.inert){document.body.classList.add("block-interactivity-".concat(a));var v=xc([e.lockRef.current],(e.shards||[]).map(Pt),!0).filter(Boolean);return v.forEach(function(k){return k.classList.add("allow-interactivity-".concat(a))}),function(){document.body.classList.remove("block-interactivity-".concat(a)),v.forEach(function(k){return k.classList.remove("allow-interactivity-".concat(a))})}}},[e.inert,e.lockRef.current,e.shards]);var l=o.useCallback(function(v,k){if("touches"in v&&v.touches.length===2||v.type==="wheel"&&v.ctrlKey)return!i.current.allowPinchZoom;var x=Me(v),$=n.current,b="deltaX"in v?v.deltaX:$[0]-x[0],S="deltaY"in v?v.deltaY:$[1]-x[1],M,_=v.target,C=Math.abs(b)>Math.abs(S)?"h":"v";if("touches"in v&&C==="h"&&_.type==="range")return!1;var j=window.getSelection(),T=j&&j.anchorNode,Y=T?T===_||T.contains(_):!1;if(Y)return!1;var q=Nt(C,_);if(!q)return!0;if(q?M=C:(M=C==="v"?"h":"v",q=Nt(C,_)),!q)return!1;if(!r.current&&"changedTouches"in v&&(b||S)&&(r.current=M),!M)return!0;var R=r.current||M;return Xc(R,k,v,R==="h"?b:S)},[]),f=o.useCallback(function(v){var k=v;if(!(!ie.length||ie[ie.length-1]!==c)){var x="deltaY"in k?$t(k):Me(k),$=t.current.filter(function(M){return M.name===k.type&&(M.target===k.target||k.target===M.shadowParent)&&Yc(M.delta,x)})[0];if($&&$.should){k.cancelable&&k.preventDefault();return}if(!$){var b=(i.current.shards||[]).map(Pt).filter(Boolean).filter(function(M){return M.contains(k.target)}),S=b.length>0?l(k,b[0]):!i.current.noIsolation;S&&k.cancelable&&k.preventDefault()}}},[]),u=o.useCallback(function(v,k,x,$){var b={name:v,delta:k,target:x,should:$,shadowParent:ti(x)};t.current.push(b),setTimeout(function(){t.current=t.current.filter(function(S){return S!==b})},1)},[]),h=o.useCallback(function(v){n.current=Me(v),r.current=void 0},[]),d=o.useCallback(function(v){u(v.type,$t(v),v.target,l(v,e.lockRef.current))},[]),y=o.useCallback(function(v){u(v.type,Me(v),v.target,l(v,e.lockRef.current))},[]);o.useEffect(function(){return ie.push(c),e.setCallbacks({onScrollCapture:d,onWheelCapture:d,onTouchMoveCapture:y}),document.addEventListener("wheel",f,ce),document.addEventListener("touchmove",f,ce),document.addEventListener("touchstart",h,ce),function(){ie=ie.filter(function(v){return v!==c}),document.removeEventListener("wheel",f,ce),document.removeEventListener("touchmove",f,ce),document.removeEventListener("touchstart",h,ce)}},[]);var g=e.removeScrollBar,m=e.inert;return o.createElement(o.Fragment,null,m?o.createElement(c,{styles:Qc(a)}):null,g?o.createElement(Hc,{noRelative:e.noRelative,gapMode:e.gapMode}):null)}function ti(e){for(var t=null;e!==null;)e instanceof ShadowRoot&&(t=e.host,e=e.host),e=e.parentNode;return t}const ni=Pc(kn,ei);var _n=o.forwardRef(function(e,t){return o.createElement(Pe,U({},e,{ref:t,sideCar:ni}))});_n.classNames=Pe.classNames;var ri=function(e){if(typeof document>"u")return null;var t=Array.isArray(e)?e[0]:e;return t.ownerDocument.body},se=new WeakMap,Ee=new WeakMap,Ce={},qe=0,Mn=function(e){return e&&(e.host||Mn(e.parentNode))},ai=function(e,t){return t.map(function(n){if(e.contains(n))return n;var r=Mn(n);return r&&e.contains(r)?r:(console.error("aria-hidden",n,"in not contained inside",e,". Doing nothing"),null)}).filter(function(n){return!!n})},oi=function(e,t,n,r){var a=ai(t,Array.isArray(e)?e:[e]);Ce[n]||(Ce[n]=new WeakMap);var c=Ce[n],i=[],l=new Set,f=new Set(a),u=function(d){!d||l.has(d)||(l.add(d),u(d.parentNode))};a.forEach(u);var h=function(d){!d||f.has(d)||Array.prototype.forEach.call(d.children,function(y){if(l.has(y))h(y);else try{var g=y.getAttribute(r),m=g!==null&&g!=="false",v=(se.get(y)||0)+1,k=(c.get(y)||0)+1;se.set(y,v),c.set(y,k),i.push(y),v===1&&m&&Ee.set(y,!0),k===1&&y.setAttribute(n,"true"),m||y.setAttribute(r,"true")}catch(x){console.error("aria-hidden: cannot operate on ",y,x)}})};return h(t),l.clear(),qe++,function(){i.forEach(function(d){var y=se.get(d)-1,g=c.get(d)-1;se.set(d,y),c.set(d,g),y||(Ee.has(d)||d.removeAttribute(r),Ee.delete(d)),g||d.removeAttribute(n)}),qe--,qe||(se=new WeakMap,se=new WeakMap,Ee=new WeakMap,Ce={})}},ci=function(e,t,n){n===void 0&&(n="data-aria-hidden");var r=Array.from(Array.isArray(e)?e:[e]),a=ri(e);return a?(r.push.apply(r,Array.from(a.querySelectorAll("[aria-live], script"))),oi(r,a,n,"aria-hidden")):function(){return null}},ii=Object.defineProperty,K=(e,t)=>ii(e,"name",{value:t,configurable:!0}),lt="Dialog",[En,kl]=zt(lt),[si,ae]=En(lt),li=K(e=>{const{__scopeDialog:t,children:n,open:r,defaultOpen:a,onOpenChange:c,modal:i=!0}=e,l=o.useRef(null),f=o.useRef(null),{nodes:u,registry:h}=an(),[d,y]=qt({prop:r,defaultProp:a??!1,onChange:c,caller:lt}),[g,m]=o.useState(0),[v,k]=o.useState(0);return D.jsx(si,{scope:t,triggerRef:l,contentRef:f,contentId:W(),titleId:W(),descriptionId:W(),titlePresent:g>0,descriptionPresent:v>0,setTitleCount:m,setDescriptionCount:k,open:d,onOpenChange:y,onOpenToggle:o.useCallback(()=>y(x=>!x),[y]),modal:i,branchNodes:u,branchRegistry:h,children:n})},"Dialog"),Cn="DialogPortal",[ui,Sn]=En(Cn,{forceMount:void 0}),di=K(e=>{const{__scopeDialog:t,forceMount:n,children:r,container:a}=e,c=ae(Cn,t);return D.jsx(ui,{scope:t,forceMount:n,children:o.Children.map(r,i=>D.jsx(ct,{present:n||c.open,children:D.jsx(mc,{asChild:!0,container:a,children:i})}))})},"DialogPortal"),Je="DialogOverlay",fi=o.forwardRef(K(function(t,n){const r=Sn(Je,t.__scopeDialog),{forceMount:a=r.forceMount,...c}=t,i=ae(Je,t.__scopeDialog);return i.modal?D.jsx(ct,{present:a||i.open,children:D.jsx(yi,{...c,ref:n})}):null},"DialogOverlay")),hi=nt("DialogOverlay.RemoveScroll"),yi=o.forwardRef(K(function(t,n){const{__scopeDialog:r,...a}=t,c=ae(Je,r),i=Jt(),l=ve(n,i);return D.jsx(_n,{as:hi,allowPinchZoom:!0,shards:o.useMemo(()=>[c.contentRef,...c.branchNodes.map(f=>({current:f}))],[c.contentRef,c.branchNodes]),children:D.jsx(H.div,{"data-state":ut(c.open),...a,ref:l,style:{pointerEvents:"auto",...a.style}})})},"DialogOverlayImpl")),ke="DialogContent",pi=o.forwardRef(K(function(t,n){const r=Sn(ke,t.__scopeDialog),{forceMount:a=r.forceMount,...c}=t,i=ae(ke,t.__scopeDialog);return D.jsx(ct,{present:a||i.open,children:i.modal?D.jsx(vi,{...c,ref:n}):D.jsx(mi,{...c,ref:n})})},"DialogContent")),vi=o.forwardRef(K(function(t,n){const r=ae(ke,t.__scopeDialog),a=o.useRef(null),c=ve(n,r.contentRef,a);return o.useEffect(()=>{const i=a.current;if(i)return ci(i)},[]),D.jsx(Nn,{...t,ref:c,trapFocus:r.open,disableOutsidePointerEvents:r.open,onCloseAutoFocus:ee(t.onCloseAutoFocus,i=>{var l;i.preventDefault(),(l=r.triggerRef.current)==null||l.focus()}),onPointerDownOutside:ee(t.onPointerDownOutside,i=>{const l=i.detail.originalEvent,f=l.button===0&&l.ctrlKey===!0;(l.button===2||f)&&i.preventDefault()}),onFocusOutside:ee(t.onFocusOutside,i=>i.preventDefault())})},"DialogContentModal")),mi=o.forwardRef(K(function(t,n){const r=ae(ke,t.__scopeDialog),a=o.useRef(!1),c=o.useRef(!1);return D.jsx(Nn,{...t,ref:n,trapFocus:!1,disableOutsidePointerEvents:!1,onCloseAutoFocus:i=>{var l,f;(l=t.onCloseAutoFocus)==null||l.call(t,i),i.defaultPrevented||(a.current||(f=r.triggerRef.current)==null||f.focus(),i.preventDefault()),a.current=!1,c.current=!1},onInteractOutside:i=>{var u,h;(u=t.onInteractOutside)==null||u.call(t,i),i.defaultPrevented||(a.current=!0,i.detail.originalEvent.type==="pointerdown"&&(c.current=!0));const l=i.target;((h=r.triggerRef.current)==null?void 0:h.contains(l))&&i.preventDefault(),i.detail.originalEvent.type==="focusin"&&c.current&&i.preventDefault()}})},"DialogContentNonModal")),Nn=o.forwardRef(K(function(t,n){const{__scopeDialog:r,trapFocus:a,onOpenAutoFocus:c,onCloseAutoFocus:i,"aria-describedby":l,children:f,...u}=t,h=ae(ke,r);return st(),D.jsx(rn,{registry:h.branchRegistry,children:D.jsx(hc,{asChild:!0,loop:!0,trapped:a,branches:h.branchNodes,onMountAutoFocus:c,onUnmountAutoFocus:i,children:D.jsx(uc,{role:"dialog",id:h.contentId,"aria-labelledby":h.titlePresent?h.titleId:void 0,"aria-describedby":h.descriptionPresent?$n(l,h.descriptionId):l,"data-state":ut(h.open),...u,ref:n,deferPointerDownOutside:!0,onDismiss:()=>h.onOpenChange(!1),children:f})})})},"DialogContentImpl"));function $n(...e){const t=new Set;for(const n of e)if(typeof n=="string")for(const r of String(n).trim().split(/\s+/))r&&t.add(r);return t.size>0?Array.from(t).join(" "):void 0}K($n,"concatAriaDescribedby");function ut(e){return e?"open":"closed"}K(ut,"getState");var me='[cmdk-group=""]',Ve='[cmdk-group-items=""]',ki='[cmdk-group-heading=""]',Pn='[cmdk-item=""]',Rt=`${Pn}:not([aria-disabled="true"])`,et="cmdk-item-select",ue="data-value",gi=(e,t,n)=>jo(e,t,n),Rn=o.createContext(void 0),be=()=>o.useContext(Rn),An=o.createContext(void 0),dt=()=>o.useContext(An),Dn=o.createContext(void 0),On=o.forwardRef((e,t)=>{let n=de(()=>{var p,E;return{search:"",value:(E=(p=e.value)!=null?p:e.defaultValue)!=null?E:"",selectedItemId:void 0,filtered:{count:0,items:new Map,groups:new Set}}}),r=de(()=>new Set),a=de(()=>new Map),c=de(()=>new Map),i=de(()=>new Set),l=jn(e),{label:f,children:u,value:h,onValueChange:d,filter:y,shouldFilter:g,loop:m,disablePointerSelection:v=!1,vimBindings:k=!0,...x}=e,$=W(),b=W(),S=W(),M=o.useRef(null),_=Pi();re(()=>{if(h!==void 0){let p=h.trim();n.current.value=p,C.emit()}},[h]),re(()=>{_(6,oe)},[]);let C=o.useMemo(()=>({subscribe:p=>(i.current.add(p),()=>i.current.delete(p)),snapshot:()=>n.current,setState:(p,E,N)=>{var w,P,A,z;if(!Object.is(n.current[p],E)){if(n.current[p]=E,p==="search")R(),Y(),_(1,q);else if(p==="value"){if(document.activeElement.hasAttribute("cmdk-input")||document.activeElement.hasAttribute("cmdk-root")){let L=document.getElementById(S);L?L.focus():(w=document.getElementById($))==null||w.focus()}if(_(7,()=>{var L;n.current.selectedItemId=(L=Z())==null?void 0:L.id,C.emit()}),N||_(5,oe),((P=l.current)==null?void 0:P.value)!==void 0){let L=E??"";(z=(A=l.current).onValueChange)==null||z.call(A,L);return}}C.emit()}},emit:()=>{i.current.forEach(p=>p())}}),[]),j=o.useMemo(()=>({value:(p,E,N)=>{var w;E!==((w=c.current.get(p))==null?void 0:w.value)&&(c.current.set(p,{value:E,keywords:N}),n.current.filtered.items.set(p,T(E,N)),_(2,()=>{Y(),C.emit()}))},item:(p,E)=>(r.current.add(p),E&&(a.current.has(E)?a.current.get(E).add(p):a.current.set(E,new Set([p]))),_(3,()=>{R(),Y(),n.current.value||q(),C.emit()}),()=>{c.current.delete(p),r.current.delete(p),n.current.filtered.items.delete(p);let N=Z();_(4,()=>{R(),(N==null?void 0:N.getAttribute("id"))===p&&q(),C.emit()})}),group:p=>(a.current.has(p)||a.current.set(p,new Set),()=>{c.current.delete(p),a.current.delete(p)}),filter:()=>l.current.shouldFilter,label:f||e["aria-label"],getDisablePointerSelection:()=>l.current.disablePointerSelection,listId:$,inputId:S,labelId:b,listInnerRef:M}),[]);function T(p,E){var N,w;let P=(w=(N=l.current)==null?void 0:N.filter)!=null?w:gi;return p?P(p,n.current.search,E):0}function Y(){if(!n.current.search||l.current.shouldFilter===!1)return;let p=n.current.filtered.items,E=[];n.current.filtered.groups.forEach(w=>{let P=a.current.get(w),A=0;P.forEach(z=>{let L=p.get(z);A=Math.max(L,A)}),E.push([w,A])});let N=M.current;J().sort((w,P)=>{var A,z;let L=w.getAttribute("id"),xe=P.getAttribute("id");return((A=p.get(xe))!=null?A:0)-((z=p.get(L))!=null?z:0)}).forEach(w=>{let P=w.closest(Ve);P?P.appendChild(w.parentElement===P?w:w.closest(`${Ve} > *`)):N.appendChild(w.parentElement===N?w:w.closest(`${Ve} > *`))}),E.sort((w,P)=>P[1]-w[1]).forEach(w=>{var P;let A=(P=M.current)==null?void 0:P.querySelector(`${me}[${ue}="${encodeURIComponent(w[0])}"]`);A==null||A.parentElement.appendChild(A)})}function q(){let p=J().find(N=>N.getAttribute("aria-disabled")!=="true"),E=p==null?void 0:p.getAttribute(ue);C.setState("value",E||void 0)}function R(){var p,E,N,w;if(!n.current.search||l.current.shouldFilter===!1){n.current.filtered.count=r.current.size;return}n.current.filtered.groups=new Set;let P=0;for(let A of r.current){let z=(E=(p=c.current.get(A))==null?void 0:p.value)!=null?E:"",L=(w=(N=c.current.get(A))==null?void 0:N.keywords)!=null?w:[],xe=T(z,L);n.current.filtered.items.set(A,xe),xe>0&&P++}for(let[A,z]of a.current)for(let L of z)if(n.current.filtered.items.get(L)>0){n.current.filtered.groups.add(A);break}n.current.filtered.count=P}function oe(){var p,E,N;let w=Z();w&&(((p=w.parentElement)==null?void 0:p.firstChild)===w&&((N=(E=w.closest(me))==null?void 0:E.querySelector(ki))==null||N.scrollIntoView({block:"nearest"})),w.scrollIntoView({block:"nearest"}))}function Z(){var p;return(p=M.current)==null?void 0:p.querySelector(`${Pn}[aria-selected="true"]`)}function J(){var p;return Array.from(((p=M.current)==null?void 0:p.querySelectorAll(Rt))||[])}function Ae(p){let E=J()[p];E&&C.setState("value",E.getAttribute(ue))}function De(p){var E;let N=Z(),w=J(),P=w.findIndex(z=>z===N),A=w[P+p];(E=l.current)!=null&&E.loop&&(A=P+p<0?w[w.length-1]:P+p===w.length?w[0]:w[P+p]),A&&C.setState("value",A.getAttribute(ue))}function ft(p){let E=Z(),N=E==null?void 0:E.closest(me),w;for(;N&&!w;)N=p>0?Ni(N,me):$i(N,me),w=N==null?void 0:N.querySelector(Rt);w?C.setState("value",w.getAttribute(ue)):De(p)}let ht=()=>Ae(J().length-1),yt=p=>{p.preventDefault(),p.metaKey?ht():p.altKey?ft(1):De(1)},pt=p=>{p.preventDefault(),p.metaKey?Ae(0):p.altKey?ft(-1):De(-1)};return o.createElement(H.div,{ref:t,tabIndex:-1,...x,"cmdk-root":"",onKeyDown:p=>{var E;(E=x.onKeyDown)==null||E.call(x,p);let N=p.nativeEvent.isComposing||p.keyCode===229;if(!(p.defaultPrevented||N))switch(p.key){case"n":case"j":{k&&p.ctrlKey&&yt(p);break}case"ArrowDown":{yt(p);break}case"p":case"k":{k&&p.ctrlKey&&pt(p);break}case"ArrowUp":{pt(p);break}case"Home":{p.preventDefault(),Ae(0);break}case"End":{p.preventDefault(),ht();break}case"Enter":{p.preventDefault();let w=Z();if(w){let P=new Event(et);w.dispatchEvent(P)}}}}},o.createElement("label",{"cmdk-label":"",htmlFor:j.inputId,id:j.labelId,style:Ai},f),Re(e,p=>o.createElement(An.Provider,{value:C},o.createElement(Rn.Provider,{value:j},p))))}),bi=o.forwardRef((e,t)=>{var n,r;let a=W(),c=o.useRef(null),i=o.useContext(Dn),l=be(),f=jn(e),u=(r=(n=f.current)==null?void 0:n.forceMount)!=null?r:i==null?void 0:i.forceMount;re(()=>{if(!u)return l.item(a,i==null?void 0:i.id)},[u]);let h=In(a,c,[e.value,e.children,c],e.keywords),d=dt(),y=Q(_=>_.value&&_.value===h.current),g=Q(_=>u||l.filter()===!1?!0:_.search?_.filtered.items.get(a)>0:!0);o.useEffect(()=>{let _=c.current;if(!(!_||e.disabled))return _.addEventListener(et,m),()=>_.removeEventListener(et,m)},[g,e.onSelect,e.disabled]);function m(){var _,C;v(),(C=(_=f.current).onSelect)==null||C.call(_,h.current)}function v(){d.setState("value",h.current,!0)}if(!g)return null;let{disabled:k,value:x,onSelect:$,forceMount:b,keywords:S,...M}=e;return o.createElement(H.div,{ref:te(c,t),...M,id:a,"cmdk-item":"",role:"option","aria-disabled":!!k,"aria-selected":!!y,"data-disabled":!!k,"data-selected":!!y,onPointerMove:k||l.getDisablePointerSelection()?void 0:v,onClick:k?void 0:m},e.children)}),xi=o.forwardRef((e,t)=>{let{heading:n,children:r,forceMount:a,...c}=e,i=W(),l=o.useRef(null),f=o.useRef(null),u=W(),h=be(),d=Q(g=>a||h.filter()===!1?!0:g.search?g.filtered.groups.has(i):!0);re(()=>h.group(i),[]),In(i,l,[e.value,e.heading,f]);let y=o.useMemo(()=>({id:i,forceMount:a}),[a]);return o.createElement(H.div,{ref:te(l,t),...c,"cmdk-group":"",role:"presentation",hidden:d?void 0:!0},n&&o.createElement("div",{ref:f,"cmdk-group-heading":"","aria-hidden":!0,id:u},n),Re(e,g=>o.createElement("div",{"cmdk-group-items":"",role:"group","aria-labelledby":n?u:void 0},o.createElement(Dn.Provider,{value:y},g))))}),wi=o.forwardRef((e,t)=>{let{alwaysRender:n,...r}=e,a=o.useRef(null),c=Q(i=>!i.search);return!n&&!c?null:o.createElement(H.div,{ref:te(a,t),...r,"cmdk-separator":"",role:"separator"})}),_i=o.forwardRef((e,t)=>{let{onValueChange:n,...r}=e,a=e.value!=null,c=dt(),i=Q(u=>u.search),l=Q(u=>u.selectedItemId),f=be();return o.useEffect(()=>{e.value!=null&&c.setState("search",e.value)},[e.value]),o.createElement(H.input,{ref:t,...r,"cmdk-input":"",autoComplete:"off",autoCorrect:"off",spellCheck:!1,"aria-autocomplete":"list",role:"combobox","aria-expanded":!0,"aria-controls":f.listId,"aria-labelledby":f.labelId,"aria-activedescendant":l,id:f.inputId,type:"text",value:a?e.value:i,onChange:u=>{a||c.setState("search",u.target.value),n==null||n(u.target.value)}})}),Mi=o.forwardRef((e,t)=>{let{children:n,label:r="Suggestions",...a}=e,c=o.useRef(null),i=o.useRef(null),l=Q(u=>u.selectedItemId),f=be();return o.useEffect(()=>{if(i.current&&c.current){let u=i.current,h=c.current,d,y=new ResizeObserver(()=>{d=requestAnimationFrame(()=>{let g=u.offsetHeight;h.style.setProperty("--cmdk-list-height",g.toFixed(1)+"px")})});return y.observe(u),()=>{cancelAnimationFrame(d),y.unobserve(u)}}},[]),o.createElement(H.div,{ref:te(c,t),...a,"cmdk-list":"",role:"listbox",tabIndex:-1,"aria-activedescendant":l,"aria-label":r,id:f.listId},Re(e,u=>o.createElement("div",{ref:te(i,f.listInnerRef),"cmdk-list-sizer":""},u)))}),Ei=o.forwardRef((e,t)=>{let{open:n,onOpenChange:r,overlayClassName:a,contentClassName:c,container:i,...l}=e;return o.createElement(li,{open:n,onOpenChange:r},o.createElement(di,{container:i},o.createElement(fi,{"cmdk-overlay":"",className:a}),o.createElement(pi,{"aria-label":e.label,"cmdk-dialog":"",className:c},o.createElement(On,{ref:t,...l}))))}),Ci=o.forwardRef((e,t)=>Q(n=>n.filtered.count===0)?o.createElement(H.div,{ref:t,...e,"cmdk-empty":"",role:"presentation"}):null),Si=o.forwardRef((e,t)=>{let{progress:n,children:r,label:a="Loading...",...c}=e;return o.createElement(H.div,{ref:t,...c,"cmdk-loading":"",role:"progressbar","aria-valuenow":n,"aria-valuemin":0,"aria-valuemax":100,"aria-label":a},Re(e,i=>o.createElement("div",{"aria-hidden":!0},i)))}),gl=Object.assign(On,{List:Mi,Item:bi,Input:_i,Group:xi,Separator:wi,Dialog:Ei,Empty:Ci,Loading:Si});function Ni(e,t){let n=e.nextElementSibling;for(;n;){if(n.matches(t))return n;n=n.nextElementSibling}}function $i(e,t){let n=e.previousElementSibling;for(;n;){if(n.matches(t))return n;n=n.previousElementSibling}}function jn(e){let t=o.useRef(e);return re(()=>{t.current=e}),t}var re=typeof window>"u"?o.useEffect:o.useLayoutEffect;function de(e){let t=o.useRef();return t.current===void 0&&(t.current=e()),t}function Q(e){let t=dt(),n=()=>e(t.snapshot());return o.useSyncExternalStore(t.subscribe,n,n)}function In(e,t,n,r=[]){let a=o.useRef(),c=be();return re(()=>{var i;let l=(()=>{var u;for(let h of n){if(typeof h=="string")return h.trim();if(typeof h=="object"&&"current"in h)return h.current?(u=h.current.textContent)==null?void 0:u.trim():a.current}})(),f=r.map(u=>u.trim());c.value(e,l,f),(i=t.current)==null||i.setAttribute(ue,l),a.current=l}),a}var Pi=()=>{let[e,t]=o.useState(),n=de(()=>new Map);return re(()=>{n.current.forEach(r=>r()),n.current=new Map},[e]),(r,a)=>{n.current.set(r,a),t({})}};function Ri(e){let t=e.type;return typeof t=="function"?t(e.props):"render"in t?t.render(e.props):e}function Re({asChild:e,children:t},n){return e&&o.isValidElement(t)?o.cloneElement(Ri(t),{ref:t.ref},n(t.props.children)):n(t)}var Ai={position:"absolute",width:"1px",height:"1px",padding:"0",margin:"-1px",overflow:"hidden",clip:"rect(0, 0, 0, 0)",whiteSpace:"nowrap",borderWidth:"0"};export{ul as $,Oi as A,Gi as B,is as C,ws as D,Cs as E,Ps as F,Hs as G,Ki as H,Xs as I,e1 as J,Ys as K,Js as L,m1 as M,w1 as N,G1 as O,_1 as P,I1 as Q,F1 as R,V1 as S,Ss as T,fl as U,Ns as V,qi as W,pl as X,x1 as Y,Ti as Z,gl as _,cs as a,S1 as a$,d1 as a0,k1 as a1,ll as a2,el as a3,Hi as a4,L1 as a5,fs as a6,R1 as a7,sl as a8,Vi as a9,ml as aA,C1 as aB,Zs as aC,gs as aD,l1 as aE,X1 as aF,Z1 as aG,as as aH,rl as aI,o1 as aJ,ls as aK,us as aL,y1 as aM,yl as aN,q1 as aO,As as aP,Q1 as aQ,Us as aR,js as aS,Ii as aT,n1 as aU,i1 as aV,cl as aW,al as aX,Ls as aY,B1 as aZ,zi as a_,Fi as aa,Bi as ab,Xi as ac,K1 as ad,Ms as ae,Ds as af,dl as ag,A1 as ah,il as ai,ss as aj,v1 as ak,O1 as al,nl as am,Bs as an,Ji as ao,vl as ap,$s as aq,p1 as ar,$1 as as,Li as at,Ts as au,c1 as av,Es as aw,Ws as ax,Vs as ay,Wi as az,ts as b,Gs as b0,rs as b1,hs as b2,ys as b3,H1 as b4,D1 as b5,r1 as b6,u1 as b7,N1 as b8,Y1 as b9,ds as ba,Fs as bb,Rs as bc,qs as bd,Os as be,j1 as bf,Ui as bg,h1 as bh,Qs as bi,_s as bj,Qi as bk,P1 as bl,Ks as bm,zs as bn,os as bo,xs as bp,U1 as bq,hl as br,J1 as bs,ks as c,ns as d,ol as e,b1 as f,g1 as g,a1 as h,t1 as i,f1 as j,Is as k,vs as l,bs as m,Yi as n,Zi as o,ji as p,W1 as q,M1 as r,E1 as s,z1 as t,ms as u,s1 as v,T1 as w,ps as x,es as y,tl as z};
