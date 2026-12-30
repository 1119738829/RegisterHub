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
 */const qn=o.forwardRef(({color:e="currentColor",size:t=24,strokeWidth:n=2,absoluteStrokeWidth:r,className:a="",children:c,iconNode:i,...s},f)=>o.createElement("svg",{ref:f,...Tn,width:t,height:t,stroke:e,strokeWidth:r?Number(n)*24/Number(t):n,className:Dt("lucide",a),...!c&&!Fn(s)&&{"aria-hidden":"true"},...s},[...i.map(([u,h])=>o.createElement(u,h)),...Array.isArray(c)?c:[c]]));/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const l=(e,t)=>{const n=o.forwardRef(({className:r,...a},c)=>o.createElement(qn,{ref:c,iconNode:t,className:Dt(`lucide-${Ln(vt(e))}`,`lucide-${e}`,r),...a}));return n.displayName=vt(e),n};/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Vn=[["path",{d:"M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2",key:"169zse"}]],$i=l("activity",Vn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Hn=[["rect",{x:"2",y:"4",width:"20",height:"16",rx:"2",key:"izxlao"}],["path",{d:"M10 4v4",key:"pp8u80"}],["path",{d:"M2 8h20",key:"d11cs7"}],["path",{d:"M6 4v4",key:"1svtjw"}]],Pi=l("app-window",Hn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Bn=[["rect",{width:"20",height:"5",x:"2",y:"3",rx:"1",key:"1wp1u1"}],["path",{d:"M4 8v11a2 2 0 0 0 2 2h2",key:"tvwodi"}],["path",{d:"M20 8v11a2 2 0 0 1-2 2h-2",key:"1gkqxj"}],["path",{d:"m9 15 3-3 3 3",key:"1pd0qc"}],["path",{d:"M12 12v9",key:"192myk"}]],Ri=l("archive-restore",Bn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Un=[["rect",{width:"20",height:"5",x:"2",y:"3",rx:"1",key:"1wp1u1"}],["path",{d:"M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8",key:"1s80jp"}],["path",{d:"M10 12h4",key:"a56b0p"}]],Ai=l("archive",Un);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Wn=[["path",{d:"M12 17V3",key:"1cwfxf"}],["path",{d:"m6 11 6 6 6-6",key:"12ii2o"}],["path",{d:"M19 21H5",key:"150jfl"}]],Di=l("arrow-down-to-line",Wn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Kn=[["path",{d:"M12 5v14",key:"s699le"}],["path",{d:"m19 12-7 7-7-7",key:"1idqje"}]],Oi=l("arrow-down",Kn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Zn=[["path",{d:"m12 19-7-7 7-7",key:"1l729n"}],["path",{d:"M19 12H5",key:"x3x0zl"}]],ji=l("arrow-left",Zn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Gn=[["path",{d:"M5 12h14",key:"1ays0h"}],["path",{d:"m12 5 7 7-7 7",key:"xquz4c"}]],Ii=l("arrow-right",Gn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Xn=[["path",{d:"m21 16-4 4-4-4",key:"f6ql7i"}],["path",{d:"M17 20V4",key:"1ejh1v"}],["path",{d:"m3 8 4-4 4 4",key:"11wl7u"}],["path",{d:"M7 4v16",key:"1glfcx"}]],Li=l("arrow-up-down",Xn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Yn=[["path",{d:"M7 7h10v10",key:"1tivn9"}],["path",{d:"M7 17 17 7",key:"1vkiza"}]],zi=l("arrow-up-right",Yn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Qn=[["path",{d:"m5 12 7-7 7 7",key:"hav0vg"}],["path",{d:"M12 19V5",key:"x0mq9r"}]],Fi=l("arrow-up",Qn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Jn=[["path",{d:"m15.477 12.89 1.515 8.526a.5.5 0 0 1-.81.47l-3.58-2.687a1 1 0 0 0-1.197 0l-3.586 2.686a.5.5 0 0 1-.81-.469l1.514-8.526",key:"1yiouv"}],["circle",{cx:"12",cy:"8",r:"6",key:"1vp47v"}]],Ti=l("award",Jn);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const er=[["path",{d:"M10.268 21a2 2 0 0 0 3.464 0",key:"vwvbt9"}],["path",{d:"M17 17H4a1 1 0 0 1-.74-1.673C4.59 13.956 6 12.499 6 8a6 6 0 0 1 .258-1.742",key:"178tsu"}],["path",{d:"m2 2 20 20",key:"1ooewy"}],["path",{d:"M8.668 3.01A6 6 0 0 1 18 8c0 2.687.77 4.653 1.707 6.05",key:"1hqiys"}]],qi=l("bell-off",er);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const tr=[["path",{d:"M10.268 21a2 2 0 0 0 3.464 0",key:"vwvbt9"}],["path",{d:"M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326",key:"11g9vi"}]],Vi=l("bell",tr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const nr=[["path",{d:"M12 7v14",key:"1akyts"}],["path",{d:"M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z",key:"ruj8y"}]],Hi=l("book-open",nr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const rr=[["path",{d:"M12 8V4H8",key:"hb8ula"}],["rect",{width:"16",height:"12",x:"4",y:"8",rx:"2",key:"enze0r"}],["path",{d:"M2 14h2",key:"vft8re"}],["path",{d:"M20 14h2",key:"4cs60a"}],["path",{d:"M15 13v2",key:"1xurst"}],["path",{d:"M9 13v2",key:"rq6x2g"}]],Bi=l("bot",rr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ar=[["path",{d:"M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z",key:"l5xja"}],["path",{d:"M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z",key:"ep3f8r"}],["path",{d:"M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4",key:"1p4c4q"}],["path",{d:"M17.599 6.5a3 3 0 0 0 .399-1.375",key:"tmeiqw"}],["path",{d:"M6.003 5.125A3 3 0 0 0 6.401 6.5",key:"105sqy"}],["path",{d:"M3.477 10.896a4 4 0 0 1 .585-.396",key:"ql3yin"}],["path",{d:"M19.938 10.5a4 4 0 0 1 .585.396",key:"1qfode"}],["path",{d:"M6 18a4 4 0 0 1-1.967-.516",key:"2e4loj"}],["path",{d:"M19.967 17.484A4 4 0 0 1 18 18",key:"159ez6"}]],Ui=l("brain",ar);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const or=[["path",{d:"M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16",key:"jecpp"}],["rect",{width:"20",height:"14",x:"2",y:"6",rx:"2",key:"i6l2r4"}]],Wi=l("briefcase",or);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const cr=[["path",{d:"M6 22V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v18Z",key:"1b4qmf"}],["path",{d:"M6 12H4a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h2",key:"i71pzd"}],["path",{d:"M18 9h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2",key:"10jefs"}],["path",{d:"M10 6h4",key:"1itunk"}],["path",{d:"M10 10h4",key:"tcdvrf"}],["path",{d:"M10 14h4",key:"kelpxr"}],["path",{d:"M10 18h4",key:"1ulq68"}]],Ki=l("building-2",cr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ir=[["path",{d:"M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z",key:"1tc9qg"}],["circle",{cx:"12",cy:"13",r:"3",key:"1vg3eu"}]],Zi=l("camera",ir);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const sr=[["path",{d:"M3 3v16a2 2 0 0 0 2 2h16",key:"c24i48"}],["path",{d:"M18 17V9",key:"2bz60n"}],["path",{d:"M13 17V5",key:"1frdt8"}],["path",{d:"M8 17v-3",key:"17ska0"}]],Gi=l("chart-column",sr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const lr=[["path",{d:"M20 6 9 17l-5-5",key:"1gmf2c"}]],Xi=l("check",lr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ur=[["path",{d:"m6 9 6 6 6-6",key:"qrunsl"}]],Yi=l("chevron-down",ur);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const dr=[["path",{d:"m15 18-6-6 6-6",key:"1wnfg3"}]],Qi=l("chevron-left",dr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const fr=[["path",{d:"m9 18 6-6-6-6",key:"mthhwq"}]],Ji=l("chevron-right",fr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const hr=[["path",{d:"m18 15-6-6-6 6",key:"153udz"}]],es=l("chevron-up",hr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const yr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["line",{x1:"12",x2:"12",y1:"8",y2:"12",key:"1pkeuh"}],["line",{x1:"12",x2:"12.01",y1:"16",y2:"16",key:"4dfq90"}]],ts=l("circle-alert",yr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const pr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"m9 12 2 2 4-4",key:"dzmm74"}]],ns=l("circle-check",pr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const vr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3",key:"1u773s"}],["path",{d:"M12 17h.01",key:"p32p05"}]],rs=l("circle-help",vr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const mr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"m15 9-6 6",key:"1uzhvr"}],["path",{d:"m9 9 6 6",key:"z0biqf"}]],as=l("circle-x",mr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const kr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}]],os=l("circle",kr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const gr=[["path",{d:"M11 14h10",key:"1w8e9d"}],["path",{d:"M16 4h2a2 2 0 0 1 2 2v1.344",key:"1e62lh"}],["path",{d:"m17 18 4-4-4-4",key:"z2g111"}],["path",{d:"M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 1.793-1.113",key:"bjbb7m"}],["rect",{x:"8",y:"2",width:"8",height:"4",rx:"1",key:"ublpy"}]],cs=l("clipboard-paste",gr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const br=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["polyline",{points:"12 6 12 12 16 14",key:"68esgv"}]],is=l("clock",br);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const xr=[["path",{d:"M12 13v8l-4-4",key:"1f5nwf"}],["path",{d:"m12 21 4-4",key:"1lfcce"}],["path",{d:"M4.393 15.269A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.436 8.284",key:"ui1hmy"}]],ss=l("cloud-download",xr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const wr=[["path",{d:"M12 13v8",key:"1l5pq0"}],["path",{d:"M4 14.899A7 7 0 1 1 15.71 8h1.79a4.5 4.5 0 0 1 2.5 8.242",key:"1pljnt"}],["path",{d:"m8 17 4-4 4 4",key:"1quai1"}]],ls=l("cloud-upload",wr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const _r=[["path",{d:"m18 16 4-4-4-4",key:"1inbqp"}],["path",{d:"m6 8-4 4 4 4",key:"15zrgr"}],["path",{d:"m14.5 4-5 16",key:"e7oirm"}]],us=l("code-xml",_r);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Mr=[["circle",{cx:"8",cy:"8",r:"6",key:"3yglwk"}],["path",{d:"M18.09 10.37A6 6 0 1 1 10.34 18",key:"t5s6rm"}],["path",{d:"M7 6h1v4",key:"1obek4"}],["path",{d:"m16.71 13.88.7.71-2.82 2.82",key:"1rbuyh"}]],ds=l("coins",Mr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Er=[["path",{d:"m16.24 7.76-1.804 5.411a2 2 0 0 1-1.265 1.265L7.76 16.24l1.804-5.411a2 2 0 0 1 1.265-1.265z",key:"9ktpf1"}],["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}]],fs=l("compass",Er);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Cr=[["rect",{width:"14",height:"14",x:"8",y:"8",rx:"2",ry:"2",key:"17jyea"}],["path",{d:"M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",key:"zix9uf"}]],hs=l("copy",Cr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Sr=[["path",{d:"m15 10 5 5-5 5",key:"qqa56n"}],["path",{d:"M4 4v7a4 4 0 0 0 4 4h12",key:"z08zvw"}]],ys=l("corner-down-right",Sr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Nr=[["path",{d:"M12 20v2",key:"1lh1kg"}],["path",{d:"M12 2v2",key:"tus03m"}],["path",{d:"M17 20v2",key:"1rnc9c"}],["path",{d:"M17 2v2",key:"11trls"}],["path",{d:"M2 12h2",key:"1t8f8n"}],["path",{d:"M2 17h2",key:"7oei6x"}],["path",{d:"M2 7h2",key:"asdhe0"}],["path",{d:"M20 12h2",key:"1q8mjw"}],["path",{d:"M20 17h2",key:"1fpfkl"}],["path",{d:"M20 7h2",key:"1o8tra"}],["path",{d:"M7 20v2",key:"4gnj0m"}],["path",{d:"M7 2v2",key:"1i4yhu"}],["rect",{x:"4",y:"4",width:"16",height:"16",rx:"2",key:"1vbyd7"}],["rect",{x:"8",y:"8",width:"8",height:"8",rx:"1",key:"z9xiuo"}]],ps=l("cpu",Nr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const $r=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["line",{x1:"22",x2:"18",y1:"12",y2:"12",key:"l9bcsi"}],["line",{x1:"6",x2:"2",y1:"12",y2:"12",key:"13hhkx"}],["line",{x1:"12",x2:"12",y1:"6",y2:"2",key:"10w3f3"}],["line",{x1:"12",x2:"12",y1:"22",y2:"18",key:"15g9kq"}]],vs=l("crosshair",$r);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Pr=[["ellipse",{cx:"12",cy:"5",rx:"9",ry:"3",key:"msslwz"}],["path",{d:"M3 5V19A9 3 0 0 0 21 19V5",key:"1wlel7"}],["path",{d:"M3 12A9 3 0 0 0 21 12",key:"mv7ke4"}]],ms=l("database",Pr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Rr=[["rect",{width:"12",height:"12",x:"2",y:"10",rx:"2",ry:"2",key:"6agr2n"}],["path",{d:"m17.92 14 3.5-3.5a2.24 2.24 0 0 0 0-3l-5-4.92a2.24 2.24 0 0 0-3 0L10 6",key:"1o487t"}],["path",{d:"M6 18h.01",key:"uhywen"}],["path",{d:"M10 14h.01",key:"ssrbsk"}],["path",{d:"M15 6h.01",key:"cblpky"}],["path",{d:"M18 9h.01",key:"2061c0"}]],ks=l("dices",Rr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ar=[["path",{d:"M12 15V3",key:"m9g1x1"}],["path",{d:"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",key:"ih7n3h"}],["path",{d:"m7 10 5 5 5-5",key:"brsn70"}]],gs=l("download",Ar);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Dr=[["circle",{cx:"12",cy:"12",r:"1",key:"41hilf"}],["circle",{cx:"19",cy:"12",r:"1",key:"1wjl8i"}],["circle",{cx:"5",cy:"12",r:"1",key:"1pcz8c"}]],bs=l("ellipsis",Dr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Or=[["path",{d:"M15 3h6v6",key:"1q9fwt"}],["path",{d:"M10 14 21 3",key:"gplh6r"}],["path",{d:"M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6",key:"a6xqqp"}]],xs=l("external-link",Or);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const jr=[["path",{d:"M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49",key:"ct8e1f"}],["path",{d:"M14.084 14.158a3 3 0 0 1-4.242-4.242",key:"151rxh"}],["path",{d:"M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143",key:"13bj9a"}],["path",{d:"m2 2 20 20",key:"1ooewy"}]],ws=l("eye-off",jr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ir=[["path",{d:"M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0",key:"1nclc0"}],["circle",{cx:"12",cy:"12",r:"3",key:"1v7zrd"}]],_s=l("eye",Ir);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Lr=[["path",{d:"M4 22h14a2 2 0 0 0 2-2V7l-5-5H6a2 2 0 0 0-2 2v4",key:"1pf5j1"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"m5 12-3 3 3 3",key:"oke12k"}],["path",{d:"m9 18 3-3-3-3",key:"112psh"}]],Ms=l("file-code-2",Lr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const zr=[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M10 12a1 1 0 0 0-1 1v1a1 1 0 0 1-1 1 1 1 0 0 1 1 1v1a1 1 0 0 0 1 1",key:"1oajmo"}],["path",{d:"M14 18a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1 1 1 0 0 1-1-1v-1a1 1 0 0 0-1-1",key:"mpwhp6"}]],Es=l("file-json",zr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Fr=[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M8 13h2",key:"yr2amv"}],["path",{d:"M14 13h2",key:"un5t4a"}],["path",{d:"M8 17h2",key:"2yhykz"}],["path",{d:"M14 17h2",key:"10kma7"}]],Cs=l("file-spreadsheet",Fr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Tr=[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M10 9H8",key:"b1mrlr"}],["path",{d:"M16 13H8",key:"t4e002"}],["path",{d:"M16 17H8",key:"z1uh3a"}]],Ss=l("file-text",Tr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const qr=[["path",{d:"M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z",key:"1rqfz7"}],["path",{d:"M14 2v4a2 2 0 0 0 2 2h4",key:"tnqrlb"}],["path",{d:"M12 12v6",key:"3ahymv"}],["path",{d:"m15 15-3-3-3 3",key:"15xj92"}]],Ns=l("file-up",qr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Vr=[["path",{d:"M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z",key:"96xj49"}]],$s=l("flame",Vr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Hr=[["path",{d:"M14 2v6a2 2 0 0 0 .245.96l5.51 10.08A2 2 0 0 1 18 22H6a2 2 0 0 1-1.755-2.96l5.51-10.08A2 2 0 0 0 10 8V2",key:"18mbvz"}],["path",{d:"M6.453 15h11.094",key:"3shlmq"}],["path",{d:"M8.5 2h7",key:"csnxdl"}]],Ps=l("flask-conical",Hr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Br=[["circle",{cx:"16",cy:"20",r:"2",key:"1vifvg"}],["path",{d:"M10 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v2",key:"3hgo9p"}],["path",{d:"m22 14-4.5 4.5",key:"1ef6z8"}],["path",{d:"m21 15 1 1",key:"1ejcpy"}]],Rs=l("folder-key",Br);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ur=[["path",{d:"m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2",key:"usdka0"}]],As=l("folder-open",Ur);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Wr=[["path",{d:"M20 10a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1h-2.5a1 1 0 0 1-.8-.4l-.9-1.2A1 1 0 0 0 15 3h-2a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z",key:"hod4my"}],["path",{d:"M20 21a1 1 0 0 0 1-1v-3a1 1 0 0 0-1-1h-2.9a1 1 0 0 1-.88-.55l-.42-.85a1 1 0 0 0-.92-.6H13a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1Z",key:"w4yl2u"}],["path",{d:"M3 5a2 2 0 0 0 2 2h3",key:"f2jnh7"}],["path",{d:"M3 3v13a2 2 0 0 0 2 2h3",key:"k8epm1"}]],Ds=l("folder-tree",Wr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Kr=[["path",{d:"M12.531 3H3a1 1 0 0 0-.742 1.67l7.225 7.989A2 2 0 0 1 10 14v6a1 1 0 0 0 .553.895l2 1A1 1 0 0 0 14 21v-7a2 2 0 0 1 .517-1.341l.427-.473",key:"ol2ft2"}],["path",{d:"m16.5 3.5 5 5",key:"15e6fa"}],["path",{d:"m21.5 3.5-5 5",key:"m0lwru"}]],Os=l("funnel-x",Kr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Zr=[["path",{d:"m12 14 4-4",key:"9kzdfg"}],["path",{d:"M3.34 19a10 10 0 1 1 17.32 0",key:"19p75a"}]],js=l("gauge",Zr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Gr=[["line",{x1:"6",x2:"6",y1:"3",y2:"15",key:"17qcm7"}],["circle",{cx:"18",cy:"6",r:"3",key:"1h7g24"}],["circle",{cx:"6",cy:"18",r:"3",key:"fqmcym"}],["path",{d:"M18 9a9 9 0 0 1-9 9",key:"n2h4wq"}]],Is=l("git-branch",Gr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Xr=[["circle",{cx:"18",cy:"18",r:"3",key:"1xkwt0"}],["circle",{cx:"6",cy:"6",r:"3",key:"1lh9wr"}],["path",{d:"M13 6h3a2 2 0 0 1 2 2v7",key:"1yeb86"}],["path",{d:"M11 18H8a2 2 0 0 1-2-2V9",key:"19pyzm"}]],Ls=l("git-compare",Xr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Yr=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20",key:"13o1zl"}],["path",{d:"M2 12h20",key:"9i4pu4"}]],zs=l("globe",Yr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Qr=[["circle",{cx:"9",cy:"12",r:"1",key:"1vctgf"}],["circle",{cx:"9",cy:"5",r:"1",key:"hp0tcf"}],["circle",{cx:"9",cy:"19",r:"1",key:"fkjjf6"}],["circle",{cx:"15",cy:"12",r:"1",key:"1tmaij"}],["circle",{cx:"15",cy:"5",r:"1",key:"19l28e"}],["circle",{cx:"15",cy:"19",r:"1",key:"f4zoj3"}]],Fs=l("grip-vertical",Qr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Jr=[["line",{x1:"4",x2:"20",y1:"9",y2:"9",key:"4lhtct"}],["line",{x1:"4",x2:"20",y1:"15",y2:"15",key:"vyu0kd"}],["line",{x1:"10",x2:"8",y1:"3",y2:"21",key:"1ggp8o"}],["line",{x1:"16",x2:"14",y1:"3",y2:"21",key:"weycgp"}]],Ts=l("hash",Jr);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ea=[["path",{d:"M16 10h2",key:"8sgtl7"}],["path",{d:"M16 14h2",key:"epxaof"}],["path",{d:"M6.17 15a3 3 0 0 1 5.66 0",key:"n6f512"}],["circle",{cx:"9",cy:"11",r:"2",key:"yxgjnd"}],["rect",{x:"2",y:"5",width:"20",height:"14",rx:"2",key:"qneu4z"}]],qs=l("id-card",ea);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ta=[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",ry:"2",key:"1m3agn"}],["circle",{cx:"9",cy:"9",r:"2",key:"af1f0g"}],["path",{d:"m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21",key:"1xmnt7"}]],Vs=l("image",ta);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const na=[["polyline",{points:"22 12 16 12 14 15 10 15 8 12 2 12",key:"o97t9d"}],["path",{d:"M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",key:"oot6mr"}]],Hs=l("inbox",na);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ra=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["path",{d:"M12 16v-4",key:"1dtifu"}],["path",{d:"M12 8h.01",key:"e9boi3"}]],Bs=l("info",ra);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const aa=[["path",{d:"M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z",key:"1s6t7t"}],["circle",{cx:"16.5",cy:"7.5",r:".5",fill:"currentColor",key:"w0ekpg"}]],Us=l("key-round",aa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const oa=[["path",{d:"M12.4 2.7a2.5 2.5 0 0 1 3.4 0l5.5 5.5a2.5 2.5 0 0 1 0 3.4l-3.7 3.7a2.5 2.5 0 0 1-3.4 0L8.7 9.8a2.5 2.5 0 0 1 0-3.4z",key:"165ttr"}],["path",{d:"m14 7 3 3",key:"1r5n42"}],["path",{d:"m9.4 10.6-6.814 6.814A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814",key:"1ubxi2"}]],Ws=l("key-square",oa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ca=[["path",{d:"m5 8 6 6",key:"1wu5hv"}],["path",{d:"m4 14 6-6 2-3",key:"1k1g8d"}],["path",{d:"M2 5h12",key:"or177f"}],["path",{d:"M7 2h1",key:"1t2jsx"}],["path",{d:"m22 22-5-10-5 10",key:"don7ne"}],["path",{d:"M14 18h6",key:"1m8k6r"}]],Ks=l("languages",ca);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ia=[["path",{d:"M12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83z",key:"zw3jo"}],["path",{d:"M2 12a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 12",key:"1wduqc"}],["path",{d:"M2 17a1 1 0 0 0 .58.91l8.6 3.91a2 2 0 0 0 1.65 0l8.58-3.9A1 1 0 0 0 22 17",key:"kqbvx6"}]],Zs=l("layers",ia);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const sa=[["rect",{width:"7",height:"9",x:"3",y:"3",rx:"1",key:"10lvy0"}],["rect",{width:"7",height:"5",x:"14",y:"3",rx:"1",key:"16une8"}],["rect",{width:"7",height:"9",x:"14",y:"12",rx:"1",key:"1hutg5"}],["rect",{width:"7",height:"5",x:"3",y:"16",rx:"1",key:"ldoo1y"}]],Gs=l("layout-dashboard",sa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const la=[["rect",{width:"7",height:"7",x:"3",y:"3",rx:"1",key:"1g98yp"}],["rect",{width:"7",height:"7",x:"14",y:"3",rx:"1",key:"6d4xhi"}],["rect",{width:"7",height:"7",x:"14",y:"14",rx:"1",key:"nxv5o0"}],["rect",{width:"7",height:"7",x:"3",y:"14",rx:"1",key:"1bb6yr"}]],Xs=l("layout-grid",la);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ua=[["path",{d:"M9 17H7A5 5 0 0 1 7 7h2",key:"8i5ue5"}],["path",{d:"M15 7h2a5 5 0 1 1 0 10h-2",key:"1b9ql8"}],["line",{x1:"8",x2:"16",y1:"12",y2:"12",key:"1jonct"}]],Ys=l("link-2",ua);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const da=[["path",{d:"m3 17 2 2 4-4",key:"1jhpwq"}],["path",{d:"m3 7 2 2 4-4",key:"1obspn"}],["path",{d:"M13 6h8",key:"15sg57"}],["path",{d:"M13 12h8",key:"h98zly"}],["path",{d:"M13 18h8",key:"oe0vm4"}]],Qs=l("list-checks",da);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const fa=[["rect",{x:"3",y:"5",width:"6",height:"6",rx:"1",key:"1defrl"}],["path",{d:"m3 17 2 2 4-4",key:"1jhpwq"}],["path",{d:"M13 6h8",key:"15sg57"}],["path",{d:"M13 12h8",key:"h98zly"}],["path",{d:"M13 18h8",key:"oe0vm4"}]],Js=l("list-todo",fa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ha=[["path",{d:"M21 12h-8",key:"1bmf0i"}],["path",{d:"M21 6H8",key:"1pqkrb"}],["path",{d:"M21 18h-8",key:"1tm79t"}],["path",{d:"M3 6v4c0 1.1.9 2 2 2h3",key:"1ywdgy"}],["path",{d:"M3 10v6c0 1.1.9 2 2 2h3",key:"2wc746"}]],e1=l("list-tree",ha);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ya=[["path",{d:"M3 12h.01",key:"nlz23k"}],["path",{d:"M3 18h.01",key:"1tta3j"}],["path",{d:"M3 6h.01",key:"1rqtza"}],["path",{d:"M8 12h13",key:"1za7za"}],["path",{d:"M8 18h13",key:"1lx6n3"}],["path",{d:"M8 6h13",key:"ik3vkj"}]],t1=l("list",ya);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const pa=[["path",{d:"M21 12a9 9 0 1 1-6.219-8.56",key:"13zald"}]],n1=l("loader-circle",pa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const va=[["rect",{width:"18",height:"11",x:"3",y:"11",rx:"2",ry:"2",key:"1w4ew1"}],["path",{d:"M7 11V7a5 5 0 0 1 10 0v4",key:"fwvmzm"}]],r1=l("lock",va);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ma=[["path",{d:"m16 17 5-5-5-5",key:"1bji2h"}],["path",{d:"M21 12H9",key:"dn1m92"}],["path",{d:"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4",key:"1uf3rs"}]],a1=l("log-out",ma);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ka=[["path",{d:"m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7",key:"132q7q"}],["rect",{x:"2",y:"4",width:"20",height:"16",rx:"2",key:"izxlao"}]],o1=l("mail",ka);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ga=[["path",{d:"M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0",key:"1r0f0z"}],["circle",{cx:"12",cy:"10",r:"3",key:"ilqhr7"}]],c1=l("map-pin",ga);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ba=[["path",{d:"M15 3h6v6",key:"1q9fwt"}],["path",{d:"m21 3-7 7",key:"1l2asr"}],["path",{d:"m3 21 7-7",key:"tjx5ai"}],["path",{d:"M9 21H3v-6",key:"wtvkvv"}]],i1=l("maximize-2",ba);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const xa=[["path",{d:"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z",key:"1lielz"}]],s1=l("message-square",xa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const wa=[["path",{d:"m14 10 7-7",key:"oa77jy"}],["path",{d:"M20 10h-6V4",key:"mjg0md"}],["path",{d:"m3 21 7-7",key:"tjx5ai"}],["path",{d:"M4 14h6v6",key:"rmj7iw"}]],l1=l("minimize-2",wa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const _a=[["path",{d:"M5 12h14",key:"1ays0h"}]],u1=l("minus",_a);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ma=[["rect",{width:"20",height:"14",x:"2",y:"3",rx:"2",key:"48i651"}],["line",{x1:"8",x2:"16",y1:"21",y2:"21",key:"1svkeh"}],["line",{x1:"12",x2:"12",y1:"17",y2:"21",key:"vw1qmm"}]],d1=l("monitor",Ma);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ea=[["path",{d:"M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z",key:"a7tn18"}]],f1=l("moon",Ea);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ca=[["path",{d:"M14 4.1 12 6",key:"ita8i4"}],["path",{d:"m5.1 8-2.9-.8",key:"1go3kf"}],["path",{d:"m6 12-1.9 2",key:"mnht97"}],["path",{d:"M7.2 2.2 8 5.1",key:"1cfko1"}],["path",{d:"M9.037 9.69a.498.498 0 0 1 .653-.653l11 4.5a.5.5 0 0 1-.074.949l-4.349 1.041a1 1 0 0 0-.74.739l-1.04 4.35a.5.5 0 0 1-.95.074z",key:"s0h3yz"}]],h1=l("mouse-pointer-click",Ca);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Sa=[["rect",{x:"16",y:"16",width:"6",height:"6",rx:"1",key:"4q2zg0"}],["rect",{x:"2",y:"16",width:"6",height:"6",rx:"1",key:"8cvhb9"}],["rect",{x:"9",y:"2",width:"6",height:"6",rx:"1",key:"1egb70"}],["path",{d:"M5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3",key:"1jsf9p"}],["path",{d:"M12 12V8",key:"2874zd"}]],y1=l("network",Sa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Na=[["path",{d:"M12 22a1 1 0 0 1 0-20 10 9 0 0 1 10 9 5 5 0 0 1-5 5h-2.25a1.75 1.75 0 0 0-1.4 2.8l.3.4a1.75 1.75 0 0 1-1.4 2.8z",key:"e79jfc"}],["circle",{cx:"13.5",cy:"6.5",r:".5",fill:"currentColor",key:"1okk4w"}],["circle",{cx:"17.5",cy:"10.5",r:".5",fill:"currentColor",key:"f64h9f"}],["circle",{cx:"6.5",cy:"12.5",r:".5",fill:"currentColor",key:"qy21gx"}],["circle",{cx:"8.5",cy:"7.5",r:".5",fill:"currentColor",key:"fotxhn"}]],p1=l("palette",Na);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const $a=[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}],["path",{d:"M9 3v18",key:"fh3hqa"}],["path",{d:"m16 15-3-3 3-3",key:"14y99z"}]],v1=l("panel-left-close",$a);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Pa=[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}],["path",{d:"M9 3v18",key:"fh3hqa"}],["path",{d:"m14 9 3 3-3 3",key:"8010ee"}]],m1=l("panel-left-open",Pa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ra=[["path",{d:"M13.234 20.252 21 12.3",key:"1cbrk9"}],["path",{d:"m16 6-8.414 8.586a2 2 0 0 0 0 2.828 2 2 0 0 0 2.828 0l8.414-8.586a4 4 0 0 0 0-5.656 4 4 0 0 0-5.656 0l-8.415 8.585a6 6 0 1 0 8.486 8.486",key:"1pkts6"}]],k1=l("paperclip",Ra);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Aa=[["rect",{x:"14",y:"4",width:"4",height:"16",rx:"1",key:"zuxfzm"}],["rect",{x:"6",y:"4",width:"4",height:"16",rx:"1",key:"1okwgv"}]],g1=l("pause",Aa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Da=[["path",{d:"M12 20h9",key:"t2du7b"}],["path",{d:"M16.376 3.622a1 1 0 0 1 3.002 3.002L7.368 18.635a2 2 0 0 1-.855.506l-2.872.838a.5.5 0 0 1-.62-.62l.838-2.872a2 2 0 0 1 .506-.854z",key:"1ykcvy"}]],b1=l("pen-line",Da);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Oa=[["path",{d:"M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",key:"1a8usu"}],["path",{d:"m15 5 4 4",key:"1mk7zo"}]],x1=l("pencil",Oa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ja=[["path",{d:"M13.832 16.568a1 1 0 0 0 1.213-.303l.355-.465A2 2 0 0 1 17 15h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2A18 18 0 0 1 2 4a2 2 0 0 1 2-2h3a2 2 0 0 1 2 2v3a2 2 0 0 1-.8 1.6l-.468.351a1 1 0 0 0-.292 1.233 14 14 0 0 0 6.392 6.384",key:"9njp5v"}]],w1=l("phone",ja);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ia=[["path",{d:"M12 17v5",key:"bb1du9"}],["path",{d:"M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z",key:"1nkz8b"}]],_1=l("pin",Ia);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const La=[["polygon",{points:"6 3 20 12 6 21 6 3",key:"1oa8hb"}]],M1=l("play",La);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const za=[["path",{d:"M12 22v-5",key:"1ega77"}],["path",{d:"M9 8V2",key:"14iosj"}],["path",{d:"M15 8V2",key:"18g5xt"}],["path",{d:"M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z",key:"osxo6l"}]],E1=l("plug",za);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Fa=[["path",{d:"M5 12h14",key:"1ays0h"}],["path",{d:"M12 5v14",key:"s699le"}]],C1=l("plus",Fa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ta=[["path",{d:"M12 2v10",key:"mnfbl"}],["path",{d:"M18.4 6.6a9 9 0 1 1-12.77.04",key:"obofu9"}]],S1=l("power",Ta);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const qa=[["path",{d:"M4.9 19.1C1 15.2 1 8.8 4.9 4.9",key:"1vaf9d"}],["path",{d:"M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5",key:"u1ii0m"}],["circle",{cx:"12",cy:"12",r:"2",key:"1c9p78"}],["path",{d:"M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5",key:"1j5fej"}],["path",{d:"M19.1 4.9C23 8.8 23 15.1 19.1 19",key:"10b0cb"}]],N1=l("radio",qa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Va=[["path",{d:"M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8",key:"v9h5vc"}],["path",{d:"M21 3v5h-5",key:"1q7to0"}],["path",{d:"M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16",key:"3uifl3"}],["path",{d:"M8 16H3v5",key:"1cv678"}]],$1=l("refresh-cw",Va);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ha=[["path",{d:"M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z",key:"m3kijz"}],["path",{d:"m12 15-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z",key:"1fmvmk"}],["path",{d:"M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0",key:"1f8sc4"}],["path",{d:"M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5",key:"qeys4"}]],P1=l("rocket",Ha);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ba=[["path",{d:"M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8",key:"1357e3"}],["path",{d:"M3 3v5h5",key:"1xhq8a"}]],R1=l("rotate-ccw",Ba);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ua=[["path",{d:"M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",key:"1c8476"}],["path",{d:"M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7",key:"1ydtos"}],["path",{d:"M7 3v4a1 1 0 0 0 1 1h7",key:"t51u73"}]],A1=l("save",Ua);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Wa=[["path",{d:"m21 21-4.34-4.34",key:"14j7rj"}],["circle",{cx:"11",cy:"11",r:"8",key:"4ej97u"}]],D1=l("search",Wa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ka=[["path",{d:"M14.536 21.686a.5.5 0 0 0 .937-.024l6.5-19a.496.496 0 0 0-.635-.635l-19 6.5a.5.5 0 0 0-.024.937l7.93 3.18a2 2 0 0 1 1.112 1.11z",key:"1ffxy3"}],["path",{d:"m21.854 2.147-10.94 10.939",key:"12cjpa"}]],O1=l("send",Ka);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Za=[["path",{d:"M20 7h-9",key:"3s1dr2"}],["path",{d:"M14 17H5",key:"gfn3mx"}],["circle",{cx:"17",cy:"17",r:"3",key:"18b49y"}],["circle",{cx:"7",cy:"7",r:"3",key:"dfmy0x"}]],j1=l("settings-2",Za);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ga=[["rect",{width:"20",height:"8",x:"2",y:"2",rx:"2",ry:"2",key:"ngkwjq"}],["rect",{width:"20",height:"8",x:"2",y:"14",rx:"2",ry:"2",key:"iecqi9"}],["line",{x1:"6",x2:"6.01",y1:"6",y2:"6",key:"16zg32"}],["line",{x1:"6",x2:"6.01",y1:"18",y2:"18",key:"nzw8ys"}]],I1=l("server",Ga);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Xa=[["path",{d:"M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z",key:"1qme2f"}],["circle",{cx:"12",cy:"12",r:"3",key:"1v7zrd"}]],L1=l("settings",Xa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ya=[["circle",{cx:"18",cy:"5",r:"3",key:"gq8acd"}],["circle",{cx:"6",cy:"12",r:"3",key:"w7nqdw"}],["circle",{cx:"18",cy:"19",r:"3",key:"1xt0gg"}],["line",{x1:"8.59",x2:"15.42",y1:"13.51",y2:"17.49",key:"47mynk"}],["line",{x1:"15.41",x2:"8.59",y1:"6.51",y2:"10.49",key:"1n3mei"}]],z1=l("share-2",Ya);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Qa=[["path",{d:"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",key:"oel41y"}],["path",{d:"M12 8v4",key:"1got3b"}],["path",{d:"M12 16h.01",key:"1drbdi"}]],F1=l("shield-alert",Qa);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const Ja=[["path",{d:"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",key:"oel41y"}],["path",{d:"m9 12 2 2 4-4",key:"dzmm74"}]],T1=l("shield-check",Ja);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const eo=[["path",{d:"M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",key:"oel41y"}]],q1=l("shield",eo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const to=[["path",{d:"m18 14 4 4-4 4",key:"10pe0f"}],["path",{d:"m18 2 4 4-4 4",key:"pucp1d"}],["path",{d:"M2 18h1.973a4 4 0 0 0 3.3-1.7l5.454-8.6a4 4 0 0 1 3.3-1.7H22",key:"1ailkh"}],["path",{d:"M2 6h1.972a4 4 0 0 1 3.6 2.2",key:"km57vx"}],["path",{d:"M22 18h-6.041a4 4 0 0 1-3.3-1.8l-.359-.45",key:"os18l9"}]],V1=l("shuffle",to);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const no=[["line",{x1:"21",x2:"14",y1:"4",y2:"4",key:"obuewd"}],["line",{x1:"10",x2:"3",y1:"4",y2:"4",key:"1q6298"}],["line",{x1:"21",x2:"12",y1:"12",y2:"12",key:"1iu8h1"}],["line",{x1:"8",x2:"3",y1:"12",y2:"12",key:"ntss68"}],["line",{x1:"21",x2:"16",y1:"20",y2:"20",key:"14d8ph"}],["line",{x1:"12",x2:"3",y1:"20",y2:"20",key:"m0wm8r"}],["line",{x1:"14",x2:"14",y1:"2",y2:"6",key:"14e1ph"}],["line",{x1:"8",x2:"8",y1:"10",y2:"14",key:"1i6ji0"}],["line",{x1:"16",x2:"16",y1:"18",y2:"22",key:"1lctlv"}]],H1=l("sliders-horizontal",no);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ro=[["line",{x1:"4",x2:"4",y1:"21",y2:"14",key:"1p332r"}],["line",{x1:"4",x2:"4",y1:"10",y2:"3",key:"gb41h5"}],["line",{x1:"12",x2:"12",y1:"21",y2:"12",key:"hf2csr"}],["line",{x1:"12",x2:"12",y1:"8",y2:"3",key:"1kfi7u"}],["line",{x1:"20",x2:"20",y1:"21",y2:"16",key:"1lhrwl"}],["line",{x1:"20",x2:"20",y1:"12",y2:"3",key:"16vvfq"}],["line",{x1:"2",x2:"6",y1:"14",y2:"14",key:"1uebub"}],["line",{x1:"10",x2:"14",y1:"8",y2:"8",key:"1yglbp"}],["line",{x1:"18",x2:"22",y1:"16",y2:"16",key:"1jxqpz"}]],B1=l("sliders-vertical",ro);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ao=[["path",{d:"M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z",key:"4pj2yx"}],["path",{d:"M20 3v4",key:"1olli1"}],["path",{d:"M22 5h-4",key:"1gvqau"}],["path",{d:"M4 17v2",key:"vumght"}],["path",{d:"M5 18H3",key:"zchphs"}]],U1=l("sparkles",ao);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const oo=[["rect",{width:"18",height:"18",x:"3",y:"3",rx:"2",key:"afitv7"}]],W1=l("square",oo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const co=[["path",{d:"M11.525 2.295a.53.53 0 0 1 .95 0l2.31 4.679a2.123 2.123 0 0 0 1.595 1.16l5.166.756a.53.53 0 0 1 .294.904l-3.736 3.638a2.123 2.123 0 0 0-.611 1.878l.882 5.14a.53.53 0 0 1-.771.56l-4.618-2.428a2.122 2.122 0 0 0-1.973 0L6.396 21.01a.53.53 0 0 1-.77-.56l.881-5.139a2.122 2.122 0 0 0-.611-1.879L2.16 9.795a.53.53 0 0 1 .294-.906l5.165-.755a2.122 2.122 0 0 0 1.597-1.16z",key:"r04s7s"}]],K1=l("star",co);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const io=[["path",{d:"M16 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8Z",key:"qazsjp"}],["path",{d:"M15 3v4a2 2 0 0 0 2 2h4",key:"40519r"}]],Z1=l("sticky-note",io);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const so=[["circle",{cx:"12",cy:"12",r:"4",key:"4exip2"}],["path",{d:"M12 2v2",key:"tus03m"}],["path",{d:"M12 20v2",key:"1lh1kg"}],["path",{d:"m4.93 4.93 1.41 1.41",key:"149t6j"}],["path",{d:"m17.66 17.66 1.41 1.41",key:"ptbguv"}],["path",{d:"M2 12h2",key:"1t8f8n"}],["path",{d:"M20 12h2",key:"1q8mjw"}],["path",{d:"m6.34 17.66-1.41 1.41",key:"1m8zz5"}],["path",{d:"m19.07 4.93-1.41 1.41",key:"1shlcs"}]],G1=l("sun",so);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const lo=[["path",{d:"M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z",key:"vktsd0"}],["circle",{cx:"7.5",cy:"7.5",r:".5",fill:"currentColor",key:"kqv944"}]],X1=l("tag",lo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const uo=[["circle",{cx:"12",cy:"12",r:"10",key:"1mglay"}],["circle",{cx:"12",cy:"12",r:"6",key:"1vlfrh"}],["circle",{cx:"12",cy:"12",r:"2",key:"1c9p78"}]],Y1=l("target",uo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const fo=[["path",{d:"M12 19h8",key:"baeox8"}],["path",{d:"m4 17 6-6-6-6",key:"1yngyt"}]],Q1=l("terminal",fo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ho=[["path",{d:"M3 6h18",key:"d0wm0j"}],["path",{d:"M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6",key:"4alrt4"}],["path",{d:"M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2",key:"v07s0e"}],["line",{x1:"10",x2:"10",y1:"11",y2:"17",key:"1uufr5"}],["line",{x1:"14",x2:"14",y1:"11",y2:"17",key:"xtxkd"}]],J1=l("trash-2",ho);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const yo=[["path",{d:"m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3",key:"wmoenq"}],["path",{d:"M12 9v4",key:"juzpu7"}],["path",{d:"M12 17h.01",key:"p32p05"}]],el=l("triangle-alert",yo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const po=[["path",{d:"M12 3v12",key:"1x0j5s"}],["path",{d:"m17 8-5-5-5 5",key:"7q97r8"}],["path",{d:"M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",key:"ih7n3h"}]],tl=l("upload",po);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const vo=[["path",{d:"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2",key:"1yyitq"}],["path",{d:"M16 3.128a4 4 0 0 1 0 7.744",key:"16gr8j"}],["path",{d:"M22 21v-2a4 4 0 0 0-3-3.87",key:"kshegd"}],["circle",{cx:"9",cy:"7",r:"4",key:"nufk8"}]],nl=l("users",vo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const mo=[["path",{d:"m21.64 3.64-1.28-1.28a1.21 1.21 0 0 0-1.72 0L2.36 18.64a1.21 1.21 0 0 0 0 1.72l1.28 1.28a1.2 1.2 0 0 0 1.72 0L21.64 5.36a1.2 1.2 0 0 0 0-1.72",key:"ul74o6"}],["path",{d:"m14 7 3 3",key:"1r5n42"}],["path",{d:"M5 6v4",key:"ilb8ba"}],["path",{d:"M19 14v4",key:"blhpug"}],["path",{d:"M10 2v2",key:"7u0qdc"}],["path",{d:"M7 8H3",key:"zfb6yr"}],["path",{d:"M21 16h-4",key:"1cnmox"}],["path",{d:"M11 3H9",key:"1obp7u"}]],rl=l("wand-sparkles",mo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const ko=[["path",{d:"m16 16-2 2 2 2",key:"kkc6pm"}],["path",{d:"M3 12h15a3 3 0 1 1 0 6h-4",key:"1cl7v7"}],["path",{d:"M3 18h7",key:"sq21v6"}],["path",{d:"M3 6h18",key:"d0wm0j"}]],al=l("wrap-text",ko);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const go=[["path",{d:"M18 6 6 18",key:"1bl5f8"}],["path",{d:"m6 6 12 12",key:"d8bk6v"}]],ol=l("x",go);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const bo=[["path",{d:"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z",key:"cbrjhi"}]],cl=l("wrench",bo);/**
 * @license lucide-react v0.511.0 - ISC
 *
 * This source code is licensed under the ISC license.
 * See the LICENSE file in the root directory of this source tree.
 */const xo=[["path",{d:"M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z",key:"1xq2db"}]],il=l("zap",xo);var mt=1,wo=.9,_o=.8,Mo=.17,Oe=.1,je=.999,Eo=.9999,Co=.99,So=/[\\\/_+.#"@\[\(\{&]/,No=/[\\\/_+.#"@\[\(\{&]/g,$o=/[\s-]/,Ot=/[\s-]/g;function He(e,t,n,r,a,c,i){if(c===t.length)return a===e.length?mt:Co;var s=`${a},${c}`;if(i[s]!==void 0)return i[s];for(var f=r.charAt(c),u=n.indexOf(f,a),h=0,d,y,g,m;u>=0;)d=He(e,t,n,r,u+1,c+1,i),d>h&&(u===a?d*=mt:So.test(e.charAt(u-1))?(d*=_o,g=e.slice(a,u-1).match(No),g&&a>0&&(d*=Math.pow(je,g.length))):$o.test(e.charAt(u-1))?(d*=wo,m=e.slice(a,u-1).match(Ot),m&&a>0&&(d*=Math.pow(je,m.length))):(d*=Mo,a>0&&(d*=Math.pow(je,u-a))),e.charAt(u)!==t.charAt(c)&&(d*=Eo)),(d<Oe&&n.charAt(u-1)===r.charAt(c+1)||r.charAt(c+1)===r.charAt(c)&&n.charAt(u-1)!==r.charAt(c))&&(y=He(e,t,n,r,u+1,c+2,i),y*Oe>d&&(d=y*Oe)),d>h&&(h=d),u=n.indexOf(f,u+1);return i[s]=h,h}function kt(e){return e.toLowerCase().replace(Ot," ")}function Po(e,t,n){return e=n&&n.length>0?`${e+" "+n.join(" ")}`:e,He(e,t,kt(e),kt(t),0,0,{})}var Ro=Object.defineProperty,pe=(e,t)=>Ro(e,"name",{value:t,configurable:!0}),jt=!!(typeof window<"u"&&window.document&&window.document.createElement);function ee(e,t,{checkForDefaultPrevented:n=!0}={}){return pe(function(a){if(e==null||e(a),n===!1||!a||!a.defaultPrevented)return t==null?void 0:t(a)},"handleEvent")}pe(ee,"composeEventHandlers");function Ao(e){var t;if(!jt)throw new Error("Cannot access window outside of the DOM");return((t=e==null?void 0:e.ownerDocument)==null?void 0:t.defaultView)??window}pe(Ao,"getOwnerWindow");function Be(e){if(!jt)throw new Error("Cannot access document outside of the DOM");return(e==null?void 0:e.ownerDocument)??document}pe(Be,"getOwnerDocument");function It(e,t=!1){const{activeElement:n}=Be(e);if(!(n!=null&&n.nodeName))return null;if(Lt(n)&&n.contentDocument)return It(n.contentDocument.body,t);if(t){const r=n.getAttribute("aria-activedescendant");if(r){const a=Be(n).getElementById(r);if(a)return a}}return n}pe(It,"getActiveElement");function Lt(e){return e.tagName==="IFRAME"}pe(Lt,"isFrame");var Do=Object.defineProperty,tt=(e,t)=>Do(e,"name",{value:t,configurable:!0});function Ue(e,t){if(typeof e=="function")return e(t);e!=null&&(e.current=t)}tt(Ue,"setRef");function te(...e){return t=>{let n=!1;const r=e.map(a=>{const c=Ue(a,t);return!n&&typeof c=="function"&&(n=!0),c});if(n)return()=>{for(let a=0;a<r.length;a++){const c=r[a];typeof c=="function"?c():Ue(e[a],null)}}}}tt(te,"composeRefs");function ve(...e){return o.useCallback(te(...e),e)}tt(ve,"useComposedRefs");var Oo=Object.defineProperty,V=(e,t)=>Oo(e,"name",{value:t,configurable:!0});function jo(e,t){const n=o.createContext(t);n.displayName=e+"Context";const r=V(c=>{const{children:i,...s}=c,f=o.useMemo(()=>s,Object.values(s));return D.jsx(n.Provider,{value:f,children:i})},"Provider");r.displayName=e+"Provider";function a(c,i={}){const{optional:s=!1}=i,f=o.useContext(n);if(f)return f;if(t!==void 0)return t;if(!s)throw new Error(`\`${c}\` must be used within \`${e}\``)}return V(a,"useContext"),[r,a]}V(jo,"createContext");function zt(e,t=[]){let n=[];function r(c,i){const s=o.createContext(i);s.displayName=c+"Context";const f=n.length;n=[...n,i];const u=V(d=>{var x;const{scope:y,children:g,...m}=d,v=((x=y==null?void 0:y[e])==null?void 0:x[f])||s,k=o.useMemo(()=>m,Object.values(m));return D.jsx(v.Provider,{value:k,children:g})},"Provider");u.displayName=c+"Provider";function h(d,y,g={}){var x;const{optional:m=!1}=g,v=((x=y==null?void 0:y[e])==null?void 0:x[f])||s,k=o.useContext(v);if(k)return k;if(i!==void 0)return i;if(!m)throw new Error(`\`${d}\` must be used within \`${c}\``)}return V(h,"useContext"),[u,h]}V(r,"createContext");const a=V(()=>{const c=n.map(i=>o.createContext(i));return V(function(s){const f=(s==null?void 0:s[e])||c;return o.useMemo(()=>({[`__scope${e}`]:{...s,[e]:f}}),[s,f])},"useScope")},"createScope");return a.scopeName=e,[r,Ft(a,...t)]}V(zt,"createContextScope");function Ft(...e){const t=e[0];if(e.length===1)return t;const n=V(()=>{const r=e.map(a=>({useScope:a(),scopeName:a.scopeName}));return V(function(c){const i=r.reduce((s,{useScope:f,scopeName:u})=>{const d=f(c)[`__scope${u}`];return{...s,...d}},{});return o.useMemo(()=>({[`__scope${t.scopeName}`]:i}),[i])},"useComposedScopes")},"createScope");return n.scopeName=t.scopeName,n}V(Ft,"composeContextScopes");var ne=globalThis!=null&&globalThis.document?o.useLayoutEffect:()=>{},Io=Object.defineProperty,Lo=(e,t)=>Io(e,"name",{value:t,configurable:!0}),zo=ye[" useId ".trim().toString()]||(()=>{}),Fo=0;function W(e){const[t,n]=o.useState(zo());return ne(()=>{e||n(r=>r??String(Fo++))},[e]),e||(t?`radix-${t}`:"")}Lo(W,"useId");var To=Object.defineProperty,qo=(e,t)=>To(e,"name",{value:t,configurable:!0}),gt=ye[" useEffectEvent ".trim().toString()],bt=ye[" useInsertionEffect ".trim().toString()];function Tt(e){if(typeof gt=="function")return gt(e);const t=o.useRef(()=>{throw new Error("Cannot call an event handler while rendering.")});return typeof bt=="function"?bt(()=>{t.current=e}):ne(()=>{t.current=e}),o.useMemo(()=>((...n)=>{var r;return(r=t.current)==null?void 0:r.call(t,...n)}),[])}qo(Tt,"useEffectEvent");var Vo=Object.defineProperty,ge=(e,t)=>Vo(e,"name",{value:t,configurable:!0}),Ho=ye[" useInsertionEffect ".trim().toString()]||ne;function qt({prop:e,defaultProp:t,onChange:n=ge(()=>{},"onChange"),caller:r}){const[a,c,i]=Vt({defaultProp:t,onChange:n}),s=e!==void 0,f=s?e:a,u=o.useCallback(h=>{var d;if(s){const y=Ht(h)?h(e):h;y!==e&&((d=i.current)==null||d.call(i,y))}else c(h)},[s,e,c,i]);return[f,u]}ge(qt,"useControllableState");function Vt({defaultProp:e,onChange:t}){const[n,r]=o.useState(e),a=o.useRef(n),c=o.useRef(t);return Ho(()=>{c.current=t},[t]),o.useEffect(()=>{var i;a.current!==n&&((i=c.current)==null||i.call(c,n),a.current=n)},[n,a]),[n,r,c]}ge(Vt,"useUncontrolledState");function Ht(e){return typeof e=="function"}ge(Ht,"isFunction");var xt=Symbol("RADIX:SYNC_STATE");function Bo(e,t,n,r){const{prop:a,defaultProp:c,onChange:i,caller:s}=t,f=a!==void 0,u=Tt(i),h=[{...n,state:c}];r&&h.push(r);const[d,y]=o.useReducer((k,x)=>{if(x.type===xt)return{...k,state:x.state};const $=e(k,x);return f&&!Object.is($.state,k.state)&&u($.state),$},...h),g=d.state,m=o.useRef(g);o.useEffect(()=>{m.current!==g&&(m.current=g,f||u(g))},[g,m,f]);const v=o.useMemo(()=>a!==void 0?{...d,state:a}:d,[d,a]);return o.useEffect(()=>{f&&!Object.is(a,d.state)&&y({type:xt,state:a})},[a,d.state,f]),[v,y]}ge(Bo,"useControllableStateReducer");var Uo=Object.defineProperty,F=(e,t)=>Uo(e,"name",{value:t,configurable:!0});function nt(e){const t=o.forwardRef((n,r)=>{let{children:a,...c}=n,i=null,s=!1;const f=[];a=Gt(a),o.Children.forEach(a,y=>{var g;if(Kt(y)){s=!0;const m=y;let v="child"in m.props?m.props.child:m.props.children;for(;rt(v)&&typeof $e=="function";)v=$e(v._payload);i=Ko(m,v),f.push((g=i==null?void 0:i.props)==null?void 0:g.children)}else f.push(y)}),i?i=o.cloneElement(i,void 0,f):!s&&o.Children.count(a)===1&&o.isValidElement(a)&&(i=a);const u=i?Wt(i):void 0,h=ve(r,u);if(!i){if(a||a===0)throw new Error(s?Xo(e):Go(e));return a}const d=Ut(c,i.props??{});return i.type!==o.Fragment&&(d.ref=r?h:u),o.cloneElement(i,d)});return t.displayName=`${e}.Slot`,t}F(nt,"createSlot");var Bt=Symbol.for("radix.slottable");function Wo(e){const t=F(n=>"child"in n?n.children(n.child):n.children,"Slottable");return t.displayName=`${e}.Slottable`,t.__radixId=Bt,t}F(Wo,"createSlottable");var Ko=F((e,t)=>"child"in e.props?o.isValidElement(t)?o.cloneElement(t,void 0,e.props.children(t.props.children)):null:o.isValidElement(t)?t:null,"getSlottableElementFromSlottable");function Ut(e,t){const n={...t};for(const r in t){const a=e[r],c=t[r];/^on[A-Z]/.test(r)?a&&c?n[r]=(...s)=>{const f=c(...s);return a(...s),f}:a&&(n[r]=a):r==="style"?n[r]={...a,...c}:r==="className"?n[r]=[a,c].filter(Boolean).join(" "):r==="aria-describedby"&&(n[r]=Xt(c,a))}return{...e,...n}}F(Ut,"mergeProps");function Wt(e){var r,a;let t=(r=Object.getOwnPropertyDescriptor(e.props,"ref"))==null?void 0:r.get,n=t&&"isReactWarning"in t&&t.isReactWarning;return n?e.ref:(t=(a=Object.getOwnPropertyDescriptor(e,"ref"))==null?void 0:a.get,n=t&&"isReactWarning"in t&&t.isReactWarning,n?e.props.ref:e.props.ref||e.ref)}F(Wt,"getElementRef");function Kt(e){return o.isValidElement(e)&&typeof e.type=="function"&&"__radixId"in e.type&&e.type.__radixId===Bt}F(Kt,"isSlottable");var Zo=Symbol.for("react.lazy");function rt(e){return e!=null&&typeof e=="object"&&"$$typeof"in e&&e.$$typeof===Zo&&"_payload"in e&&Zt(e._payload)}F(rt,"isLazyComponent");function Zt(e){return typeof e=="object"&&e!==null&&"then"in e}F(Zt,"isPromiseLike");function Gt(e){let t=e;for(;rt(t)&&typeof $e=="function";)t=$e(t._payload);return t}F(Gt,"useUnwrappedLazy");function Xt(...e){const t=new Set;for(const n of e)if(typeof n=="string")for(const r of String(n).trim().split(/\s+/))r&&t.add(r);return t.size>0?Array.from(t).join(" "):void 0}F(Xt,"concatAriaDescribedby");var Go=F(e=>`${e} failed to slot onto its children. Expected a single React element child or \`Slottable\`.`,"createSlotError"),Xo=F(e=>`${e} failed to slot onto its \`Slottable\`. Expected \`Slottable\` to receive a single React element child.`,"createSlottableError"),$e=ye[" use ".trim().toString()],Yo=Object.defineProperty,Qo=(e,t)=>Yo(e,"name",{value:t,configurable:!0}),Jo=["a","button","div","form","h2","h3","img","input","label","li","nav","ol","p","select","span","svg","ul"],H=Jo.reduce((e,t)=>{const n=nt(`Primitive.${t}`),r=o.forwardRef((a,c)=>{const{asChild:i,...s}=a,f=i?n:t;return typeof window<"u"&&(window[Symbol.for("radix-ui")]=!0),D.jsx(f,{...s,ref:c})});return r.displayName=`Primitive.${t}`,{...e,[t]:r}},{});function Yt(e,t){e&&At.flushSync(()=>e.dispatchEvent(t))}Qo(Yt,"dispatchDiscreteCustomEvent");var ec=Object.defineProperty,tc=(e,t)=>ec(e,"name",{value:t,configurable:!0}),wt=ye[" useInsertionEffect ".trim().toString()];function he(e){const t=o.useRef(e);return typeof wt=="function"?wt(()=>{t.current=e}):ne(()=>{t.current=e}),o.useMemo(()=>((...n)=>{var r;return(r=t.current)==null?void 0:r.call(t,...n)}),[])}tc(he,"useCallbackRef");var nc=Object.defineProperty,I=(e,t)=>nc(e,"name",{value:t,configurable:!0}),We="dismissableLayer.update",rc="dismissableLayer.pointerDownOutside",ac="dismissableLayer.focusOutside",_t,Qt=o.createContext({layers:new Set,layersWithOutsidePointerEventsDisabled:new Set,branches:new Set,dismissableSurfaces:new Set}),oc=o.forwardRef(I(function(t,n){const{disableOutsidePointerEvents:r=!1,deferPointerDownOutside:a=!1,onEscapeKeyDown:c,onPointerDownOutside:i,onFocusOutside:s,onInteractOutside:f,onDismiss:u,...h}=t,d=o.useContext(Qt),[y,g]=o.useState(null),m=(y==null?void 0:y.ownerDocument)??(globalThis==null?void 0:globalThis.document),[,v]=o.useState({}),k=ve(n,g),x=Array.from(d.layers),[$]=[...d.layersWithOutsidePointerEventsDisabled].slice(-1),b=$?x.indexOf($):-1,S=y?x.indexOf(y):-1,M=d.layersWithOutsidePointerEventsDisabled.size>0,_=S>=b,C=o.useRef(!1),j=en(R=>{i==null||i(R),f==null||f(R),R.defaultPrevented||u==null||u()},{ownerDocument:m,deferPointerDownOutside:a,isDeferredPointerDownOutsideRef:C,dismissableSurfaces:d.dismissableSurfaces,shouldHandlePointerDownOutside:o.useCallback(R=>{if(!(R instanceof Node))return!1;const oe=[...d.branches].some(Z=>Z.contains(R));return _&&!oe},[d.branches,_])}),T=tn(R=>{if(a&&C.current)return;const oe=R.target;[...d.branches].some(J=>J.contains(oe))||(s==null||s(R),f==null||f(R),R.defaultPrevented||u==null||u())},m),Y=y?S===x.length-1:!1,q=he(R=>{R.key==="Escape"&&(c==null||c(R),!R.defaultPrevented&&u&&(R.preventDefault(),u()))});return o.useEffect(()=>{if(Y)return m.addEventListener("keydown",q,{capture:!0}),()=>m.removeEventListener("keydown",q,{capture:!0})},[m,Y,q]),o.useEffect(()=>{if(y)return r&&(d.layersWithOutsidePointerEventsDisabled.size===0&&(_t=m.body.style.pointerEvents,m.body.style.pointerEvents="none"),d.layersWithOutsidePointerEventsDisabled.add(y)),d.layers.add(y),Ke(),()=>{r&&(d.layersWithOutsidePointerEventsDisabled.delete(y),d.layersWithOutsidePointerEventsDisabled.size===0&&(m.body.style.pointerEvents=_t))}},[y,m,r,d]),o.useEffect(()=>()=>{y&&(d.layers.delete(y),d.layersWithOutsidePointerEventsDisabled.delete(y),Ke())},[y,d]),o.useEffect(()=>{const R=I(()=>v({}),"handleUpdate");return document.addEventListener(We,R),()=>document.removeEventListener(We,R)},[]),D.jsx(H.div,{...h,ref:k,style:{pointerEvents:M?_?"auto":"none":void 0,...t.style},onFocusCapture:ee(t.onFocusCapture,T.onFocusCapture),onBlurCapture:ee(t.onBlurCapture,T.onBlurCapture),onPointerDownCapture:ee(t.onPointerDownCapture,j.onPointerDownCapture)})},"DismissableLayer"));function Jt(){const e=o.useContext(Qt),[t,n]=o.useState(null);return o.useEffect(()=>{if(t)return e.dismissableSurfaces.add(t),()=>{e.dismissableSurfaces.delete(t)}},[t,e.dismissableSurfaces]),n}I(Jt,"useDismissableLayerSurface");var cc=I(()=>!0,"IS_TRUE");function en(e,t){const{ownerDocument:n=globalThis==null?void 0:globalThis.document,deferPointerDownOutside:r=!1,isDeferredPointerDownOutsideRef:a,dismissableSurfaces:c,shouldHandlePointerDownOutside:i=cc}=t,s=he(e),f=o.useRef(!1),u=o.useRef(!1),h=o.useRef(new Map),d=o.useRef(()=>{});return o.useEffect(()=>{function y(){u.current=!1,a.current=!1,h.current.clear()}I(y,"resetOutsideInteraction");function g(){return Array.from(h.current.values()).some(Boolean)}I(g,"isOutsideInteractionIntercepted");function m(b){if(!u.current)return;const S=b.target;S instanceof Node&&[...c].some(_=>_.contains(S))||h.current.set(b.type,!0),b.type==="click"&&window.setTimeout(()=>{u.current&&d.current()},0)}I(m,"handleInteractionCapture");function v(b){u.current&&h.current.set(b.type,!1)}I(v,"handleInteractionBubble");const k=I(b=>{if(b.target&&!f.current){let S=function(){n.removeEventListener("click",d.current);const _=g();y(),_||at(rc,s,M,{discrete:!0})};if(I(S,"handleAndDispatchPointerDownOutsideEvent"),!i(b.target)){n.removeEventListener("click",d.current),y(),f.current=!1;return}const M={originalEvent:b};u.current=!0,a.current=r&&b.button===0,h.current.clear(),!r||b.button!==0?S():(n.removeEventListener("click",d.current),d.current=S,n.addEventListener("click",d.current,{once:!0}))}else n.removeEventListener("click",d.current),y();f.current=!1},"handlePointerDown"),x=["pointerup","mousedown","mouseup","touchstart","touchend","click"];for(const b of x)n.addEventListener(b,m,!0),n.addEventListener(b,v);const $=window.setTimeout(()=>{n.addEventListener("pointerdown",k)},0);return()=>{window.clearTimeout($),n.removeEventListener("pointerdown",k),n.removeEventListener("click",d.current);for(const b of x)n.removeEventListener(b,m,!0),n.removeEventListener(b,v)}},[n,s,r,a,c,i]),{onPointerDownCapture:I(()=>f.current=!0,"onPointerDownCapture")}}I(en,"usePointerDownOutside");function tn(e,t=globalThis==null?void 0:globalThis.document){const n=he(e),r=o.useRef(!1);return o.useEffect(()=>{const a=I(c=>{c.target&&!r.current&&at(ac,n,{originalEvent:c},{discrete:!1})},"handleFocus");return t.addEventListener("focusin",a),()=>t.removeEventListener("focusin",a)},[t,n]),{onFocusCapture:I(()=>r.current=!0,"onFocusCapture"),onBlurCapture:I(()=>r.current=!1,"onBlurCapture")}}I(tn,"useFocusOutside");function Ke(){const e=new CustomEvent(We);document.dispatchEvent(e)}I(Ke,"dispatchUpdate");function at(e,t,n,{discrete:r}){const a=n.originalEvent.target,c=new CustomEvent(e,{bubbles:!1,cancelable:!0,detail:n});t&&a.addEventListener(e,t,{once:!0}),r?Yt(a,c):a.dispatchEvent(c)}I(at,"handleAndDispatchCustomEvent");var ic=Object.defineProperty,O=(e,t)=>ic(e,"name",{value:t,configurable:!0}),Ie="focusScope.autoFocusOnMount",Le="focusScope.autoFocusOnUnmount",Mt={bubbles:!1,cancelable:!0},sc=o.forwardRef(O(function(t,n){const{loop:r=!1,trapped:a=!1,branches:c,onMountAutoFocus:i,onUnmountAutoFocus:s,...f}=t,[u,h]=o.useState(null),d=he(i),y=he(s),g=o.useRef(null),m=ve(n,h),v=o.useRef(c);o.useEffect(()=>{v.current=c});const k=o.useCallback(b=>{var S;return b?u!=null&&u.contains(b)?!0:!!((S=v.current)!=null&&S.some(M=>M.contains(b))):!1},[u]),x=o.useRef({paused:!1,pause(){this.paused=!0},resume(){this.paused=!1}}).current;o.useEffect(()=>{if(a){let b=function(C){if(x.paused||!u)return;const j=C.target;k(j)?g.current=j:G(g.current,{select:!0})},S=function(C){if(x.paused||!u)return;const j=C.relatedTarget;j!==null&&(k(j)||G(g.current,{select:!0}))},M=function(C){if(document.activeElement===document.body)for(const T of C)T.removedNodes.length>0&&G(u)};O(b,"handleFocusIn"),O(S,"handleFocusOut"),O(M,"handleMutations"),document.addEventListener("focusin",b),document.addEventListener("focusout",S);const _=new MutationObserver(M);return u&&_.observe(u,{childList:!0,subtree:!0}),()=>{document.removeEventListener("focusin",b),document.removeEventListener("focusout",S),_.disconnect()}}},[a,u,x.paused,k]),o.useEffect(()=>{if(u){Et.add(x);const b=document.activeElement;if(!u.contains(b)){const M=new CustomEvent(Ie,Mt);u.addEventListener(Ie,d),u.dispatchEvent(M),M.defaultPrevented||(on(dn(ot(u)),{select:!0}),document.activeElement===b&&G(u))}return()=>{u.removeEventListener(Ie,d);const M=u.ownerDocument,_=CustomEvent;setTimeout(()=>{const C=new _(Le,Mt);u.addEventListener(Le,y),u.dispatchEvent(C),C.defaultPrevented||G(b??M.body,{select:!0}),u.removeEventListener(Le,y),Et.remove(x)},0)}}},[u,d,y,x]);const $=o.useCallback(b=>{if(!r&&!a||x.paused)return;const S=b.key==="Tab"&&!b.altKey&&!b.ctrlKey&&!b.metaKey,M=document.activeElement;if(S&&M){const _=b.currentTarget,[C,j]=cn(_);C&&j?!b.shiftKey&&M===j?(b.preventDefault(),r&&G(C,{select:!0})):b.shiftKey&&M===C&&(b.preventDefault(),r&&G(j,{select:!0})):M===_&&b.preventDefault()}},[r,a,x.paused]);return D.jsx(H.div,{tabIndex:-1,...f,ref:m,onKeyDown:$})},"FocusScope")),nn=o.createContext(null);function rn({registry:e,children:t}){return e?D.jsx(nn.Provider,{value:e,children:t}):t}O(rn,"FocusScopeBranchProvider");function an(){const[e,t]=o.useState([]),n=o.useMemo(()=>({add:O(r=>t(a=>a.includes(r)?a:[...a,r]),"add"),remove:O(r=>t(a=>a.filter(c=>c!==r)),"remove")}),[]);return{nodes:e,registry:n}}O(an,"useFocusScopeBranchRegistry");function lc(e){const t=o.useContext(nn);o.useEffect(()=>{if(!(!e||!t))return t.add(e),()=>t.remove(e)},[e,t])}O(lc,"useFocusScopeBranch");function on(e,{select:t=!1}={}){const n=document.activeElement;for(const r of e)if(G(r,{select:t}),document.activeElement!==n)return}O(on,"focusFirst");function cn(e){const t=ot(e),n=Ze(t,e),r=Ze(t.reverse(),e);return[n,r]}O(cn,"getTabbableEdges");function ot(e){const t=[],r=e.ownerDocument.createTreeWalker(e,NodeFilter.SHOW_ELEMENT,{acceptNode:O(a=>{const c=a.tagName==="INPUT"&&a.type==="hidden";return a.disabled||a.hidden||c?NodeFilter.FILTER_SKIP:a.tabIndex>=0?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_SKIP},"acceptNode")});for(;r.nextNode();)t.push(r.currentNode);return t}O(ot,"getTabbableCandidates");function Ze(e,t){const n=typeof t.checkVisibility=="function"&&t.checkVisibility({checkVisibilityCSS:!0});for(const r of e)if(!(n?!r.checkVisibility({checkVisibilityCSS:!0}):sn(r,{upTo:t})))return r}O(Ze,"findVisible");function sn(e,{upTo:t}){if(getComputedStyle(e).visibility==="hidden")return!0;for(;e;){if(t!==void 0&&e===t)return!1;if(getComputedStyle(e).display==="none")return!0;e=e.parentElement}return!1}O(sn,"isHidden");function ln(e){return e.tagName==="INPUT"&&typeof e.select=="function"}O(ln,"isSelectableInput");function G(e,{select:t=!1}={}){if(e&&e.focus){const r=(e.ownerDocument??document).activeElement;e.focus({preventScroll:!0}),e!==r&&ln(e)&&t&&e.select()}}O(G,"focus");var Et=un();function un(){let e=[];return{add(t){const n=e[0];t!==n&&(n==null||n.pause()),e=Ge(e,t),e.unshift(t)},remove(t){var n;e=Ge(e,t),(n=e[0])==null||n.resume()}}}O(un,"createFocusScopesStack");function Ge(e,t){const n=[...e],r=n.indexOf(t);return r!==-1&&n.splice(r,1),n}O(Ge,"arrayRemove");function dn(e){return e.filter(t=>t.tagName!=="A")}O(dn,"removeLinks");var uc=Object.defineProperty,dc=(e,t)=>uc(e,"name",{value:t,configurable:!0}),fc=o.forwardRef(dc(function(t,n){var f;const{container:r,...a}=t,[c,i]=o.useState(!1);ne(()=>i(!0),[]);const s=r||c&&((f=globalThis==null?void 0:globalThis.document)==null?void 0:f.body);return s?At.createPortal(D.jsx(H.div,{...a,ref:n}),s):null},"Portal")),hc=Object.defineProperty,X=(e,t)=>hc(e,"name",{value:t,configurable:!0});function fn(e,t){return o.useReducer((n,r)=>t[n][r]??n,e)}X(fn,"useStateMachine");var ct=X(e=>{const{present:t,children:n}=e,r=hn(t),a=typeof n=="function"?n({present:r.isPresent}):o.Children.only(n),c=yn(r.ref,pn(a));return typeof n=="function"||r.isPresent?o.cloneElement(a,{ref:c}):null},"Presence");function hn(e){const[t,n]=o.useState(),r=o.useRef(null),a=o.useRef(e),c=o.useRef("none"),i=o.useRef(void 0),s=e?"mounted":"unmounted",[f,u]=fn(s,{mounted:{UNMOUNT:"unmounted",ANIMATION_OUT:"unmountSuspended"},unmountSuspended:{MOUNT:"mounted",ANIMATION_END:"unmounted"},unmounted:{MOUNT:"mounted"}});return o.useEffect(()=>{f==="mounted"?(c.current=i.current??le(r.current),i.current=void 0):c.current="none"},[f]),ne(()=>{const h=r.current,d=a.current;if(d!==e){const g=c.current,m=le(h);e?(i.current=m,u("MOUNT")):m==="none"||(h==null?void 0:h.display)==="none"?u("UNMOUNT"):u(d&&g!==m?"ANIMATION_OUT":"UNMOUNT"),a.current=e}},[e,u]),ne(()=>{if(t){let h;const d=t.ownerDocument.defaultView??window,y=X(m=>{const k=le(r.current).includes(CSS.escape(m.animationName));if(m.target===t&&k&&(u("ANIMATION_END"),!a.current)){const x=t.style.animationFillMode;t.style.animationFillMode="forwards",h=d.setTimeout(()=>{t.style.animationFillMode==="forwards"&&(t.style.animationFillMode=x)})}},"handleAnimationEnd"),g=X(m=>{m.target===t&&(c.current=le(r.current))},"handleAnimationStart");return t.addEventListener("animationstart",g),t.addEventListener("animationcancel",y),t.addEventListener("animationend",y),()=>{d.clearTimeout(h),t.removeEventListener("animationstart",g),t.removeEventListener("animationcancel",y),t.removeEventListener("animationend",y)}}else u("ANIMATION_END")},[t,u]),{isPresent:["mounted","unmountSuspended"].includes(f),ref:o.useCallback(h=>{if(h){const d=getComputedStyle(h);r.current=d,i.current=le(d)}else r.current=null;n(h)},[])}}X(hn,"usePresence");function Xe(e,t){if(typeof e=="function")return e(t);e!=null&&(e.current=t)}X(Xe,"setRef");function yn(...e){const t=o.useRef(e);return t.current=e,o.useCallback(n=>{const r=t.current;let a=!1;const c=r.map(i=>{const s=Xe(i,n);return!a&&typeof s=="function"&&(a=!0),s});if(a)return()=>{for(let i=0;i<c.length;i++){const s=c[i];typeof s=="function"?s():Xe(r[i],null)}}},[])}X(yn,"useStableComposedRefs");function le(e){return(e==null?void 0:e.animationName)||"none"}X(le,"getAnimationName");function pn(e){var r,a;let t=(r=Object.getOwnPropertyDescriptor(e.props,"ref"))==null?void 0:r.get,n=t&&"isReactWarning"in t&&t.isReactWarning;return n?e.ref:(t=(a=Object.getOwnPropertyDescriptor(e,"ref"))==null?void 0:a.get,n=t&&"isReactWarning"in t&&t.isReactWarning,n?e.props.ref:e.props.ref||e.ref)}X(pn,"getElementRef");var yc=Object.defineProperty,it=(e,t)=>yc(e,"name",{value:t,configurable:!0}),we=0,B=null;function pc(e){return st(),e.children}it(pc,"FocusGuards");function st(){o.useEffect(()=>{B||(B={start:Ye(),end:Ye()});const{start:e,end:t}=B;return document.body.firstElementChild!==e&&document.body.insertAdjacentElement("afterbegin",e),document.body.lastElementChild!==t&&document.body.insertAdjacentElement("beforeend",t),we++,()=>{we===1&&(B==null||B.start.remove(),B==null||B.end.remove(),B=null),we=Math.max(0,we-1)}},[])}it(st,"useFocusGuards");function Ye(){const e=document.createElement("span");return e.setAttribute("data-radix-focus-guard",""),e.tabIndex=0,e.style.outline="none",e.style.opacity="0",e.style.position="fixed",e.style.pointerEvents="none",e}it(Ye,"createFocusGuard");var U=function(){return U=Object.assign||function(t){for(var n,r=1,a=arguments.length;r<a;r++){n=arguments[r];for(var c in n)Object.prototype.hasOwnProperty.call(n,c)&&(t[c]=n[c])}return t},U.apply(this,arguments)};function vn(e,t){var n={};for(var r in e)Object.prototype.hasOwnProperty.call(e,r)&&t.indexOf(r)<0&&(n[r]=e[r]);if(e!=null&&typeof Object.getOwnPropertySymbols=="function")for(var a=0,r=Object.getOwnPropertySymbols(e);a<r.length;a++)t.indexOf(r[a])<0&&Object.prototype.propertyIsEnumerable.call(e,r[a])&&(n[r[a]]=e[r[a]]);return n}function vc(e,t,n){if(n||arguments.length===2)for(var r=0,a=t.length,c;r<a;r++)(c||!(r in t))&&(c||(c=Array.prototype.slice.call(t,0,r)),c[r]=t[r]);return e.concat(c||Array.prototype.slice.call(t))}var Se="right-scroll-bar-position",Ne="width-before-scroll-bar",mc="with-scroll-bars-hidden",kc="--removed-body-scroll-bar-size";function ze(e,t){return typeof e=="function"?e(t):e&&(e.current=t),e}function gc(e,t){var n=o.useState(function(){return{value:e,callback:t,facade:{get current(){return n.value},set current(r){var a=n.value;a!==r&&(n.value=r,n.callback(r,a))}}}})[0];return n.callback=t,n.facade}var bc=typeof window<"u"?o.useLayoutEffect:o.useEffect,Ct=new WeakMap;function xc(e,t){var n=gc(null,function(r){return e.forEach(function(a){return ze(a,r)})});return bc(function(){var r=Ct.get(n);if(r){var a=new Set(r),c=new Set(e),i=n.current;a.forEach(function(s){c.has(s)||ze(s,null)}),c.forEach(function(s){a.has(s)||ze(s,i)})}Ct.set(n,e)},[e]),n}function wc(e){return e}function _c(e,t){t===void 0&&(t=wc);var n=[],r=!1,a={read:function(){if(r)throw new Error("Sidecar: could not `read` from an `assigned` medium. `read` could be used only with `useMedium`.");return n.length?n[n.length-1]:e},useMedium:function(c){var i=t(c,r);return n.push(i),function(){n=n.filter(function(s){return s!==i})}},assignSyncMedium:function(c){for(r=!0;n.length;){var i=n;n=[],i.forEach(c)}n={push:function(s){return c(s)},filter:function(){return n}}},assignMedium:function(c){r=!0;var i=[];if(n.length){var s=n;n=[],s.forEach(c),i=n}var f=function(){var h=i;i=[],h.forEach(c)},u=function(){return Promise.resolve().then(f)};u(),n={push:function(h){i.push(h),u()},filter:function(h){return i=i.filter(h),n}}}};return a}function Mc(e){e===void 0&&(e={});var t=_c(null);return t.options=U({async:!0,ssr:!1},e),t}var mn=function(e){var t=e.sideCar,n=vn(e,["sideCar"]);if(!t)throw new Error("Sidecar: please provide `sideCar` property to import the right car");var r=t.read();if(!r)throw new Error("Sidecar medium not found");return o.createElement(r,U({},n))};mn.isSideCarExport=!0;function Ec(e,t){return e.useMedium(t),mn}var kn=Mc(),Fe=function(){},Pe=o.forwardRef(function(e,t){var n=o.useRef(null),r=o.useState({onScrollCapture:Fe,onWheelCapture:Fe,onTouchMoveCapture:Fe}),a=r[0],c=r[1],i=e.forwardProps,s=e.children,f=e.className,u=e.removeScrollBar,h=e.enabled,d=e.shards,y=e.sideCar,g=e.noRelative,m=e.noIsolation,v=e.inert,k=e.allowPinchZoom,x=e.as,$=x===void 0?"div":x,b=e.gapMode,S=vn(e,["forwardProps","children","className","removeScrollBar","enabled","shards","sideCar","noRelative","noIsolation","inert","allowPinchZoom","as","gapMode"]),M=y,_=xc([n,t]),C=U(U({},S),a);return o.createElement(o.Fragment,null,h&&o.createElement(M,{sideCar:kn,removeScrollBar:u,shards:d,noRelative:g,noIsolation:m,inert:v,setCallbacks:c,allowPinchZoom:!!k,lockRef:n,gapMode:b}),i?o.cloneElement(o.Children.only(s),U(U({},C),{ref:_})):o.createElement($,U({},C,{className:f,ref:_}),s))});Pe.defaultProps={enabled:!0,removeScrollBar:!0,inert:!1};Pe.classNames={fullWidth:Ne,zeroRight:Se};var Cc=function(){if(typeof __webpack_nonce__<"u")return __webpack_nonce__};function Sc(){if(!document)return null;var e=document.createElement("style");e.type="text/css";var t=Cc();return t&&e.setAttribute("nonce",t),e}function Nc(e,t){e.styleSheet?e.styleSheet.cssText=t:e.appendChild(document.createTextNode(t))}function $c(e){var t=document.head||document.getElementsByTagName("head")[0];t.appendChild(e)}var Pc=function(){var e=0,t=null;return{add:function(n){e==0&&(t=Sc())&&(Nc(t,n),$c(t)),e++},remove:function(){e--,!e&&t&&(t.parentNode&&t.parentNode.removeChild(t),t=null)}}},Rc=function(){var e=Pc();return function(t,n){o.useEffect(function(){return e.add(t),function(){e.remove()}},[t&&n])}},gn=function(){var e=Rc(),t=function(n){var r=n.styles,a=n.dynamic;return e(r,a),null};return t},Ac={left:0,top:0,right:0,gap:0},Te=function(e){return parseInt(e||"",10)||0},Dc=function(e){var t=window.getComputedStyle(document.body),n=t[e==="padding"?"paddingLeft":"marginLeft"],r=t[e==="padding"?"paddingTop":"marginTop"],a=t[e==="padding"?"paddingRight":"marginRight"];return[Te(n),Te(r),Te(a)]},Oc=function(e){if(e===void 0&&(e="margin"),typeof window>"u")return Ac;var t=Dc(e),n=document.documentElement.clientWidth,r=window.innerWidth;return{left:t[0],top:t[1],right:t[2],gap:Math.max(0,r-n+t[2]-t[0])}},jc=gn(),fe="data-scroll-locked",Ic=function(e,t,n,r){var a=e.left,c=e.top,i=e.right,s=e.gap;return n===void 0&&(n="margin"),`
  .`.concat(mc,` {
   overflow: hidden `).concat(r,`;
   padding-right: `).concat(s,"px ").concat(r,`;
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
    margin-right: `).concat(s,"px ").concat(r,`;
    `),n==="padding"&&"padding-right: ".concat(s,"px ").concat(r,";")].filter(Boolean).join(""),`
  }
  
  .`).concat(Se,` {
    right: `).concat(s,"px ").concat(r,`;
  }
  
  .`).concat(Ne,` {
    margin-right: `).concat(s,"px ").concat(r,`;
  }
  
  .`).concat(Se," .").concat(Se,` {
    right: 0 `).concat(r,`;
  }
  
  .`).concat(Ne," .").concat(Ne,` {
    margin-right: 0 `).concat(r,`;
  }
  
  body[`).concat(fe,`] {
    `).concat(kc,": ").concat(s,`px;
  }
`)},St=function(){var e=parseInt(document.body.getAttribute(fe)||"0",10);return isFinite(e)?e:0},Lc=function(){o.useEffect(function(){return document.body.setAttribute(fe,(St()+1).toString()),function(){var e=St()-1;e<=0?document.body.removeAttribute(fe):document.body.setAttribute(fe,e.toString())}},[])},zc=function(e){var t=e.noRelative,n=e.noImportant,r=e.gapMode,a=r===void 0?"margin":r;Lc();var c=o.useMemo(function(){return Oc(a)},[a]);return o.createElement(jc,{styles:Ic(c,!t,a,n?"":"!important")})},Qe=!1;if(typeof window<"u")try{var _e=Object.defineProperty({},"passive",{get:function(){return Qe=!0,!0}});window.addEventListener("test",_e,_e),window.removeEventListener("test",_e,_e)}catch{Qe=!1}var ce=Qe?{passive:!1}:!1,Fc=function(e){return e.tagName==="TEXTAREA"},bn=function(e,t){if(!(e instanceof Element))return!1;var n=window.getComputedStyle(e);return n[t]!=="hidden"&&!(n.overflowY===n.overflowX&&!Fc(e)&&n[t]==="visible")},Tc=function(e){return bn(e,"overflowY")},qc=function(e){return bn(e,"overflowX")},Nt=function(e,t){var n=t.ownerDocument,r=t;do{typeof ShadowRoot<"u"&&r instanceof ShadowRoot&&(r=r.host);var a=xn(e,r);if(a){var c=wn(e,r),i=c[1],s=c[2];if(i>s)return!0}r=r.parentNode}while(r&&r!==n.body);return!1},Vc=function(e){var t=e.scrollTop,n=e.scrollHeight,r=e.clientHeight;return[t,n,r]},Hc=function(e){var t=e.scrollLeft,n=e.scrollWidth,r=e.clientWidth;return[t,n,r]},xn=function(e,t){return e==="v"?Tc(t):qc(t)},wn=function(e,t){return e==="v"?Vc(t):Hc(t)},Bc=function(e,t){return e==="h"&&t==="rtl"?-1:1},Uc=function(e,t,n,r,a){var c=Bc(e,window.getComputedStyle(t).direction),i=c*r,s=n.target,f=t.contains(s),u=!1,h=i>0,d=0,y=0;do{if(!s)break;var g=wn(e,s),m=g[0],v=g[1],k=g[2],x=v-k-c*m;(m||x)&&xn(e,s)&&(d+=x,y+=m);var $=s.parentNode;s=$&&$.nodeType===Node.DOCUMENT_FRAGMENT_NODE?$.host:$}while(!f&&s!==document.body||f&&(t.contains(s)||t===s));return(h&&Math.abs(d)<1||!h&&Math.abs(y)<1)&&(u=!0),u},Me=function(e){return"changedTouches"in e?[e.changedTouches[0].clientX,e.changedTouches[0].clientY]:[0,0]},$t=function(e){return[e.deltaX,e.deltaY]},Pt=function(e){return e&&"current"in e?e.current:e},Wc=function(e,t){return e[0]===t[0]&&e[1]===t[1]},Kc=function(e){return`
  .block-interactivity-`.concat(e,` {pointer-events: none;}
  .allow-interactivity-`).concat(e,` {pointer-events: all;}
`)},Zc=0,ie=[];function Gc(e){var t=o.useRef([]),n=o.useRef([0,0]),r=o.useRef(),a=o.useState(Zc++)[0],c=o.useState(gn)[0],i=o.useRef(e);o.useEffect(function(){i.current=e},[e]),o.useEffect(function(){if(e.inert){document.body.classList.add("block-interactivity-".concat(a));var v=vc([e.lockRef.current],(e.shards||[]).map(Pt),!0).filter(Boolean);return v.forEach(function(k){return k.classList.add("allow-interactivity-".concat(a))}),function(){document.body.classList.remove("block-interactivity-".concat(a)),v.forEach(function(k){return k.classList.remove("allow-interactivity-".concat(a))})}}},[e.inert,e.lockRef.current,e.shards]);var s=o.useCallback(function(v,k){if("touches"in v&&v.touches.length===2||v.type==="wheel"&&v.ctrlKey)return!i.current.allowPinchZoom;var x=Me(v),$=n.current,b="deltaX"in v?v.deltaX:$[0]-x[0],S="deltaY"in v?v.deltaY:$[1]-x[1],M,_=v.target,C=Math.abs(b)>Math.abs(S)?"h":"v";if("touches"in v&&C==="h"&&_.type==="range")return!1;var j=window.getSelection(),T=j&&j.anchorNode,Y=T?T===_||T.contains(_):!1;if(Y)return!1;var q=Nt(C,_);if(!q)return!0;if(q?M=C:(M=C==="v"?"h":"v",q=Nt(C,_)),!q)return!1;if(!r.current&&"changedTouches"in v&&(b||S)&&(r.current=M),!M)return!0;var R=r.current||M;return Uc(R,k,v,R==="h"?b:S)},[]),f=o.useCallback(function(v){var k=v;if(!(!ie.length||ie[ie.length-1]!==c)){var x="deltaY"in k?$t(k):Me(k),$=t.current.filter(function(M){return M.name===k.type&&(M.target===k.target||k.target===M.shadowParent)&&Wc(M.delta,x)})[0];if($&&$.should){k.cancelable&&k.preventDefault();return}if(!$){var b=(i.current.shards||[]).map(Pt).filter(Boolean).filter(function(M){return M.contains(k.target)}),S=b.length>0?s(k,b[0]):!i.current.noIsolation;S&&k.cancelable&&k.preventDefault()}}},[]),u=o.useCallback(function(v,k,x,$){var b={name:v,delta:k,target:x,should:$,shadowParent:Xc(x)};t.current.push(b),setTimeout(function(){t.current=t.current.filter(function(S){return S!==b})},1)},[]),h=o.useCallback(function(v){n.current=Me(v),r.current=void 0},[]),d=o.useCallback(function(v){u(v.type,$t(v),v.target,s(v,e.lockRef.current))},[]),y=o.useCallback(function(v){u(v.type,Me(v),v.target,s(v,e.lockRef.current))},[]);o.useEffect(function(){return ie.push(c),e.setCallbacks({onScrollCapture:d,onWheelCapture:d,onTouchMoveCapture:y}),document.addEventListener("wheel",f,ce),document.addEventListener("touchmove",f,ce),document.addEventListener("touchstart",h,ce),function(){ie=ie.filter(function(v){return v!==c}),document.removeEventListener("wheel",f,ce),document.removeEventListener("touchmove",f,ce),document.removeEventListener("touchstart",h,ce)}},[]);var g=e.removeScrollBar,m=e.inert;return o.createElement(o.Fragment,null,m?o.createElement(c,{styles:Kc(a)}):null,g?o.createElement(zc,{noRelative:e.noRelative,gapMode:e.gapMode}):null)}function Xc(e){for(var t=null;e!==null;)e instanceof ShadowRoot&&(t=e.host,e=e.host),e=e.parentNode;return t}const Yc=Ec(kn,Gc);var _n=o.forwardRef(function(e,t){return o.createElement(Pe,U({},e,{ref:t,sideCar:Yc}))});_n.classNames=Pe.classNames;var Qc=function(e){if(typeof document>"u")return null;var t=Array.isArray(e)?e[0]:e;return t.ownerDocument.body},se=new WeakMap,Ee=new WeakMap,Ce={},qe=0,Mn=function(e){return e&&(e.host||Mn(e.parentNode))},Jc=function(e,t){return t.map(function(n){if(e.contains(n))return n;var r=Mn(n);return r&&e.contains(r)?r:(console.error("aria-hidden",n,"in not contained inside",e,". Doing nothing"),null)}).filter(function(n){return!!n})},ei=function(e,t,n,r){var a=Jc(t,Array.isArray(e)?e:[e]);Ce[n]||(Ce[n]=new WeakMap);var c=Ce[n],i=[],s=new Set,f=new Set(a),u=function(d){!d||s.has(d)||(s.add(d),u(d.parentNode))};a.forEach(u);var h=function(d){!d||f.has(d)||Array.prototype.forEach.call(d.children,function(y){if(s.has(y))h(y);else try{var g=y.getAttribute(r),m=g!==null&&g!=="false",v=(se.get(y)||0)+1,k=(c.get(y)||0)+1;se.set(y,v),c.set(y,k),i.push(y),v===1&&m&&Ee.set(y,!0),k===1&&y.setAttribute(n,"true"),m||y.setAttribute(r,"true")}catch(x){console.error("aria-hidden: cannot operate on ",y,x)}})};return h(t),s.clear(),qe++,function(){i.forEach(function(d){var y=se.get(d)-1,g=c.get(d)-1;se.set(d,y),c.set(d,g),y||(Ee.has(d)||d.removeAttribute(r),Ee.delete(d)),g||d.removeAttribute(n)}),qe--,qe||(se=new WeakMap,se=new WeakMap,Ee=new WeakMap,Ce={})}},ti=function(e,t,n){n===void 0&&(n="data-aria-hidden");var r=Array.from(Array.isArray(e)?e:[e]),a=Qc(e);return a?(r.push.apply(r,Array.from(a.querySelectorAll("[aria-live], script"))),ei(r,a,n,"aria-hidden")):function(){return null}},ni=Object.defineProperty,K=(e,t)=>ni(e,"name",{value:t,configurable:!0}),lt="Dialog",[En,sl]=zt(lt),[ri,ae]=En(lt),ai=K(e=>{const{__scopeDialog:t,children:n,open:r,defaultOpen:a,onOpenChange:c,modal:i=!0}=e,s=o.useRef(null),f=o.useRef(null),{nodes:u,registry:h}=an(),[d,y]=qt({prop:r,defaultProp:a??!1,onChange:c,caller:lt}),[g,m]=o.useState(0),[v,k]=o.useState(0);return D.jsx(ri,{scope:t,triggerRef:s,contentRef:f,contentId:W(),titleId:W(),descriptionId:W(),titlePresent:g>0,descriptionPresent:v>0,setTitleCount:m,setDescriptionCount:k,open:d,onOpenChange:y,onOpenToggle:o.useCallback(()=>y(x=>!x),[y]),modal:i,branchNodes:u,branchRegistry:h,children:n})},"Dialog"),Cn="DialogPortal",[oi,Sn]=En(Cn,{forceMount:void 0}),ci=K(e=>{const{__scopeDialog:t,forceMount:n,children:r,container:a}=e,c=ae(Cn,t);return D.jsx(oi,{scope:t,forceMount:n,children:o.Children.map(r,i=>D.jsx(ct,{present:n||c.open,children:D.jsx(fc,{asChild:!0,container:a,children:i})}))})},"DialogPortal"),Je="DialogOverlay",ii=o.forwardRef(K(function(t,n){const r=Sn(Je,t.__scopeDialog),{forceMount:a=r.forceMount,...c}=t,i=ae(Je,t.__scopeDialog);return i.modal?D.jsx(ct,{present:a||i.open,children:D.jsx(li,{...c,ref:n})}):null},"DialogOverlay")),si=nt("DialogOverlay.RemoveScroll"),li=o.forwardRef(K(function(t,n){const{__scopeDialog:r,...a}=t,c=ae(Je,r),i=Jt(),s=ve(n,i);return D.jsx(_n,{as:si,allowPinchZoom:!0,shards:o.useMemo(()=>[c.contentRef,...c.branchNodes.map(f=>({current:f}))],[c.contentRef,c.branchNodes]),children:D.jsx(H.div,{"data-state":ut(c.open),...a,ref:s,style:{pointerEvents:"auto",...a.style}})})},"DialogOverlayImpl")),ke="DialogContent",ui=o.forwardRef(K(function(t,n){const r=Sn(ke,t.__scopeDialog),{forceMount:a=r.forceMount,...c}=t,i=ae(ke,t.__scopeDialog);return D.jsx(ct,{present:a||i.open,children:i.modal?D.jsx(di,{...c,ref:n}):D.jsx(fi,{...c,ref:n})})},"DialogContent")),di=o.forwardRef(K(function(t,n){const r=ae(ke,t.__scopeDialog),a=o.useRef(null),c=ve(n,r.contentRef,a);return o.useEffect(()=>{const i=a.current;if(i)return ti(i)},[]),D.jsx(Nn,{...t,ref:c,trapFocus:r.open,disableOutsidePointerEvents:r.open,onCloseAutoFocus:ee(t.onCloseAutoFocus,i=>{var s;i.preventDefault(),(s=r.triggerRef.current)==null||s.focus()}),onPointerDownOutside:ee(t.onPointerDownOutside,i=>{const s=i.detail.originalEvent,f=s.button===0&&s.ctrlKey===!0;(s.button===2||f)&&i.preventDefault()}),onFocusOutside:ee(t.onFocusOutside,i=>i.preventDefault())})},"DialogContentModal")),fi=o.forwardRef(K(function(t,n){const r=ae(ke,t.__scopeDialog),a=o.useRef(!1),c=o.useRef(!1);return D.jsx(Nn,{...t,ref:n,trapFocus:!1,disableOutsidePointerEvents:!1,onCloseAutoFocus:i=>{var s,f;(s=t.onCloseAutoFocus)==null||s.call(t,i),i.defaultPrevented||(a.current||(f=r.triggerRef.current)==null||f.focus(),i.preventDefault()),a.current=!1,c.current=!1},onInteractOutside:i=>{var u,h;(u=t.onInteractOutside)==null||u.call(t,i),i.defaultPrevented||(a.current=!0,i.detail.originalEvent.type==="pointerdown"&&(c.current=!0));const s=i.target;((h=r.triggerRef.current)==null?void 0:h.contains(s))&&i.preventDefault(),i.detail.originalEvent.type==="focusin"&&c.current&&i.preventDefault()}})},"DialogContentNonModal")),Nn=o.forwardRef(K(function(t,n){const{__scopeDialog:r,trapFocus:a,onOpenAutoFocus:c,onCloseAutoFocus:i,"aria-describedby":s,children:f,...u}=t,h=ae(ke,r);return st(),D.jsx(rn,{registry:h.branchRegistry,children:D.jsx(sc,{asChild:!0,loop:!0,trapped:a,branches:h.branchNodes,onMountAutoFocus:c,onUnmountAutoFocus:i,children:D.jsx(oc,{role:"dialog",id:h.contentId,"aria-labelledby":h.titlePresent?h.titleId:void 0,"aria-describedby":h.descriptionPresent?$n(s,h.descriptionId):s,"data-state":ut(h.open),...u,ref:n,deferPointerDownOutside:!0,onDismiss:()=>h.onOpenChange(!1),children:f})})})},"DialogContentImpl"));function $n(...e){const t=new Set;for(const n of e)if(typeof n=="string")for(const r of String(n).trim().split(/\s+/))r&&t.add(r);return t.size>0?Array.from(t).join(" "):void 0}K($n,"concatAriaDescribedby");function ut(e){return e?"open":"closed"}K(ut,"getState");var me='[cmdk-group=""]',Ve='[cmdk-group-items=""]',hi='[cmdk-group-heading=""]',Pn='[cmdk-item=""]',Rt=`${Pn}:not([aria-disabled="true"])`,et="cmdk-item-select",ue="data-value",yi=(e,t,n)=>Po(e,t,n),Rn=o.createContext(void 0),be=()=>o.useContext(Rn),An=o.createContext(void 0),dt=()=>o.useContext(An),Dn=o.createContext(void 0),On=o.forwardRef((e,t)=>{let n=de(()=>{var p,E;return{search:"",value:(E=(p=e.value)!=null?p:e.defaultValue)!=null?E:"",selectedItemId:void 0,filtered:{count:0,items:new Map,groups:new Set}}}),r=de(()=>new Set),a=de(()=>new Map),c=de(()=>new Map),i=de(()=>new Set),s=jn(e),{label:f,children:u,value:h,onValueChange:d,filter:y,shouldFilter:g,loop:m,disablePointerSelection:v=!1,vimBindings:k=!0,...x}=e,$=W(),b=W(),S=W(),M=o.useRef(null),_=Ei();re(()=>{if(h!==void 0){let p=h.trim();n.current.value=p,C.emit()}},[h]),re(()=>{_(6,oe)},[]);let C=o.useMemo(()=>({subscribe:p=>(i.current.add(p),()=>i.current.delete(p)),snapshot:()=>n.current,setState:(p,E,N)=>{var w,P,A,z;if(!Object.is(n.current[p],E)){if(n.current[p]=E,p==="search")R(),Y(),_(1,q);else if(p==="value"){if(document.activeElement.hasAttribute("cmdk-input")||document.activeElement.hasAttribute("cmdk-root")){let L=document.getElementById(S);L?L.focus():(w=document.getElementById($))==null||w.focus()}if(_(7,()=>{var L;n.current.selectedItemId=(L=Z())==null?void 0:L.id,C.emit()}),N||_(5,oe),((P=s.current)==null?void 0:P.value)!==void 0){let L=E??"";(z=(A=s.current).onValueChange)==null||z.call(A,L);return}}C.emit()}},emit:()=>{i.current.forEach(p=>p())}}),[]),j=o.useMemo(()=>({value:(p,E,N)=>{var w;E!==((w=c.current.get(p))==null?void 0:w.value)&&(c.current.set(p,{value:E,keywords:N}),n.current.filtered.items.set(p,T(E,N)),_(2,()=>{Y(),C.emit()}))},item:(p,E)=>(r.current.add(p),E&&(a.current.has(E)?a.current.get(E).add(p):a.current.set(E,new Set([p]))),_(3,()=>{R(),Y(),n.current.value||q(),C.emit()}),()=>{c.current.delete(p),r.current.delete(p),n.current.filtered.items.delete(p);let N=Z();_(4,()=>{R(),(N==null?void 0:N.getAttribute("id"))===p&&q(),C.emit()})}),group:p=>(a.current.has(p)||a.current.set(p,new Set),()=>{c.current.delete(p),a.current.delete(p)}),filter:()=>s.current.shouldFilter,label:f||e["aria-label"],getDisablePointerSelection:()=>s.current.disablePointerSelection,listId:$,inputId:S,labelId:b,listInnerRef:M}),[]);function T(p,E){var N,w;let P=(w=(N=s.current)==null?void 0:N.filter)!=null?w:yi;return p?P(p,n.current.search,E):0}function Y(){if(!n.current.search||s.current.shouldFilter===!1)return;let p=n.current.filtered.items,E=[];n.current.filtered.groups.forEach(w=>{let P=a.current.get(w),A=0;P.forEach(z=>{let L=p.get(z);A=Math.max(L,A)}),E.push([w,A])});let N=M.current;J().sort((w,P)=>{var A,z;let L=w.getAttribute("id"),xe=P.getAttribute("id");return((A=p.get(xe))!=null?A:0)-((z=p.get(L))!=null?z:0)}).forEach(w=>{let P=w.closest(Ve);P?P.appendChild(w.parentElement===P?w:w.closest(`${Ve} > *`)):N.appendChild(w.parentElement===N?w:w.closest(`${Ve} > *`))}),E.sort((w,P)=>P[1]-w[1]).forEach(w=>{var P;let A=(P=M.current)==null?void 0:P.querySelector(`${me}[${ue}="${encodeURIComponent(w[0])}"]`);A==null||A.parentElement.appendChild(A)})}function q(){let p=J().find(N=>N.getAttribute("aria-disabled")!=="true"),E=p==null?void 0:p.getAttribute(ue);C.setState("value",E||void 0)}function R(){var p,E,N,w;if(!n.current.search||s.current.shouldFilter===!1){n.current.filtered.count=r.current.size;return}n.current.filtered.groups=new Set;let P=0;for(let A of r.current){let z=(E=(p=c.current.get(A))==null?void 0:p.value)!=null?E:"",L=(w=(N=c.current.get(A))==null?void 0:N.keywords)!=null?w:[],xe=T(z,L);n.current.filtered.items.set(A,xe),xe>0&&P++}for(let[A,z]of a.current)for(let L of z)if(n.current.filtered.items.get(L)>0){n.current.filtered.groups.add(A);break}n.current.filtered.count=P}function oe(){var p,E,N;let w=Z();w&&(((p=w.parentElement)==null?void 0:p.firstChild)===w&&((N=(E=w.closest(me))==null?void 0:E.querySelector(hi))==null||N.scrollIntoView({block:"nearest"})),w.scrollIntoView({block:"nearest"}))}function Z(){var p;return(p=M.current)==null?void 0:p.querySelector(`${Pn}[aria-selected="true"]`)}function J(){var p;return Array.from(((p=M.current)==null?void 0:p.querySelectorAll(Rt))||[])}function Ae(p){let E=J()[p];E&&C.setState("value",E.getAttribute(ue))}function De(p){var E;let N=Z(),w=J(),P=w.findIndex(z=>z===N),A=w[P+p];(E=s.current)!=null&&E.loop&&(A=P+p<0?w[w.length-1]:P+p===w.length?w[0]:w[P+p]),A&&C.setState("value",A.getAttribute(ue))}function ft(p){let E=Z(),N=E==null?void 0:E.closest(me),w;for(;N&&!w;)N=p>0?_i(N,me):Mi(N,me),w=N==null?void 0:N.querySelector(Rt);w?C.setState("value",w.getAttribute(ue)):De(p)}let ht=()=>Ae(J().length-1),yt=p=>{p.preventDefault(),p.metaKey?ht():p.altKey?ft(1):De(1)},pt=p=>{p.preventDefault(),p.metaKey?Ae(0):p.altKey?ft(-1):De(-1)};return o.createElement(H.div,{ref:t,tabIndex:-1,...x,"cmdk-root":"",onKeyDown:p=>{var E;(E=x.onKeyDown)==null||E.call(x,p);let N=p.nativeEvent.isComposing||p.keyCode===229;if(!(p.defaultPrevented||N))switch(p.key){case"n":case"j":{k&&p.ctrlKey&&yt(p);break}case"ArrowDown":{yt(p);break}case"p":case"k":{k&&p.ctrlKey&&pt(p);break}case"ArrowUp":{pt(p);break}case"Home":{p.preventDefault(),Ae(0);break}case"End":{p.preventDefault(),ht();break}case"Enter":{p.preventDefault();let w=Z();if(w){let P=new Event(et);w.dispatchEvent(P)}}}}},o.createElement("label",{"cmdk-label":"",htmlFor:j.inputId,id:j.labelId,style:Si},f),Re(e,p=>o.createElement(An.Provider,{value:C},o.createElement(Rn.Provider,{value:j},p))))}),pi=o.forwardRef((e,t)=>{var n,r;let a=W(),c=o.useRef(null),i=o.useContext(Dn),s=be(),f=jn(e),u=(r=(n=f.current)==null?void 0:n.forceMount)!=null?r:i==null?void 0:i.forceMount;re(()=>{if(!u)return s.item(a,i==null?void 0:i.id)},[u]);let h=In(a,c,[e.value,e.children,c],e.keywords),d=dt(),y=Q(_=>_.value&&_.value===h.current),g=Q(_=>u||s.filter()===!1?!0:_.search?_.filtered.items.get(a)>0:!0);o.useEffect(()=>{let _=c.current;if(!(!_||e.disabled))return _.addEventListener(et,m),()=>_.removeEventListener(et,m)},[g,e.onSelect,e.disabled]);function m(){var _,C;v(),(C=(_=f.current).onSelect)==null||C.call(_,h.current)}function v(){d.setState("value",h.current,!0)}if(!g)return null;let{disabled:k,value:x,onSelect:$,forceMount:b,keywords:S,...M}=e;return o.createElement(H.div,{ref:te(c,t),...M,id:a,"cmdk-item":"",role:"option","aria-disabled":!!k,"aria-selected":!!y,"data-disabled":!!k,"data-selected":!!y,onPointerMove:k||s.getDisablePointerSelection()?void 0:v,onClick:k?void 0:m},e.children)}),vi=o.forwardRef((e,t)=>{let{heading:n,children:r,forceMount:a,...c}=e,i=W(),s=o.useRef(null),f=o.useRef(null),u=W(),h=be(),d=Q(g=>a||h.filter()===!1?!0:g.search?g.filtered.groups.has(i):!0);re(()=>h.group(i),[]),In(i,s,[e.value,e.heading,f]);let y=o.useMemo(()=>({id:i,forceMount:a}),[a]);return o.createElement(H.div,{ref:te(s,t),...c,"cmdk-group":"",role:"presentation",hidden:d?void 0:!0},n&&o.createElement("div",{ref:f,"cmdk-group-heading":"","aria-hidden":!0,id:u},n),Re(e,g=>o.createElement("div",{"cmdk-group-items":"",role:"group","aria-labelledby":n?u:void 0},o.createElement(Dn.Provider,{value:y},g))))}),mi=o.forwardRef((e,t)=>{let{alwaysRender:n,...r}=e,a=o.useRef(null),c=Q(i=>!i.search);return!n&&!c?null:o.createElement(H.div,{ref:te(a,t),...r,"cmdk-separator":"",role:"separator"})}),ki=o.forwardRef((e,t)=>{let{onValueChange:n,...r}=e,a=e.value!=null,c=dt(),i=Q(u=>u.search),s=Q(u=>u.selectedItemId),f=be();return o.useEffect(()=>{e.value!=null&&c.setState("search",e.value)},[e.value]),o.createElement(H.input,{ref:t,...r,"cmdk-input":"",autoComplete:"off",autoCorrect:"off",spellCheck:!1,"aria-autocomplete":"list",role:"combobox","aria-expanded":!0,"aria-controls":f.listId,"aria-labelledby":f.labelId,"aria-activedescendant":s,id:f.inputId,type:"text",value:a?e.value:i,onChange:u=>{a||c.setState("search",u.target.value),n==null||n(u.target.value)}})}),gi=o.forwardRef((e,t)=>{let{children:n,label:r="Suggestions",...a}=e,c=o.useRef(null),i=o.useRef(null),s=Q(u=>u.selectedItemId),f=be();return o.useEffect(()=>{if(i.current&&c.current){let u=i.current,h=c.current,d,y=new ResizeObserver(()=>{d=requestAnimationFrame(()=>{let g=u.offsetHeight;h.style.setProperty("--cmdk-list-height",g.toFixed(1)+"px")})});return y.observe(u),()=>{cancelAnimationFrame(d),y.unobserve(u)}}},[]),o.createElement(H.div,{ref:te(c,t),...a,"cmdk-list":"",role:"listbox",tabIndex:-1,"aria-activedescendant":s,"aria-label":r,id:f.listId},Re(e,u=>o.createElement("div",{ref:te(i,f.listInnerRef),"cmdk-list-sizer":""},u)))}),bi=o.forwardRef((e,t)=>{let{open:n,onOpenChange:r,overlayClassName:a,contentClassName:c,container:i,...s}=e;return o.createElement(ai,{open:n,onOpenChange:r},o.createElement(ci,{container:i},o.createElement(ii,{"cmdk-overlay":"",className:a}),o.createElement(ui,{"aria-label":e.label,"cmdk-dialog":"",className:c},o.createElement(On,{ref:t,...s}))))}),xi=o.forwardRef((e,t)=>Q(n=>n.filtered.count===0)?o.createElement(H.div,{ref:t,...e,"cmdk-empty":"",role:"presentation"}):null),wi=o.forwardRef((e,t)=>{let{progress:n,children:r,label:a="Loading...",...c}=e;return o.createElement(H.div,{ref:t,...c,"cmdk-loading":"",role:"progressbar","aria-valuenow":n,"aria-valuemin":0,"aria-valuemax":100,"aria-label":a},Re(e,i=>o.createElement("div",{"aria-hidden":!0},i)))}),ll=Object.assign(On,{List:gi,Item:pi,Input:ki,Group:vi,Separator:mi,Dialog:bi,Empty:xi,Loading:wi});function _i(e,t){let n=e.nextElementSibling;for(;n;){if(n.matches(t))return n;n=n.nextElementSibling}}function Mi(e,t){let n=e.previousElementSibling;for(;n;){if(n.matches(t))return n;n=n.previousElementSibling}}function jn(e){let t=o.useRef(e);return re(()=>{t.current=e}),t}var re=typeof window>"u"?o.useEffect:o.useLayoutEffect;function de(e){let t=o.useRef();return t.current===void 0&&(t.current=e()),t}function Q(e){let t=dt(),n=()=>e(t.snapshot());return o.useSyncExternalStore(t.subscribe,n,n)}function In(e,t,n,r=[]){let a=o.useRef(),c=be();return re(()=>{var i;let s=(()=>{var u;for(let h of n){if(typeof h=="string")return h.trim();if(typeof h=="object"&&"current"in h)return h.current?(u=h.current.textContent)==null?void 0:u.trim():a.current}})(),f=r.map(u=>u.trim());c.value(e,s,f),(i=t.current)==null||i.setAttribute(ue,s),a.current=s}),a}var Ei=()=>{let[e,t]=o.useState(),n=de(()=>new Map);return re(()=>{n.current.forEach(r=>r()),n.current=new Map},[e]),(r,a)=>{n.current.set(r,a),t({})}};function Ci(e){let t=e.type;return typeof t=="function"?t(e.props):"render"in t?t.render(e.props):e}function Re({asChild:e,children:t},n){return e&&o.isValidElement(t)?o.cloneElement(Ci(t),{ref:t.ref},n(t.props.children)):n(t)}var Si={position:"absolute",width:"1px",height:"1px",padding:"0",margin:"-1px",overflow:"hidden",clip:"rect(0, 0, 0, 0)",whiteSpace:"nowrap",borderWidth:"0"};export{is as $,$i as A,Bi as B,ns as C,ms as D,xs as E,Es as F,Ls as G,Zs as H,Bs as I,T1 as J,Us as K,Ks as L,u1 as M,y1 as N,ws as O,p1 as P,_s as Q,P1 as R,D1 as S,Ii as T,nl as U,h1 as V,ji as W,ol as X,zi as Y,N1 as Z,ll as _,ts as a,E1 as a$,_1 as a0,Q1 as a1,Li as a2,Oi as a3,Fi as a4,n1 as a5,Ui as a6,z1 as a7,gs as a8,Ns as a9,K1 as aA,Js as aB,as as aC,os as aD,i1 as aE,Ji as aF,al as aG,A1 as aH,Ss as aI,H1 as aJ,q1 as aK,Fs as aL,Ps as aM,Ri as aN,Xs as aO,t1 as aP,X1 as aQ,Z1 as aR,As as aS,j1 as aT,Di as aU,g1 as aV,Hs as aW,Qi as aX,ss as aY,ls as aZ,O1 as a_,tl as aa,M1 as ab,Y1 as ac,rs as ad,l1 as ae,C1 as af,W1 as ag,zs as ah,Zi as ai,cl as aj,Ms as ak,s1 as al,x1 as am,Ai as an,J1 as ao,e1 as ap,bs as aq,Ts as ar,Is as as,qi as at,il as au,el as av,k1 as aw,Vs as ax,ys as ay,F1 as az,Xi as b,Ys as b0,r1 as b1,b1 as b2,V1 as b3,cs as b4,Os as b5,Cs as b6,js as b7,$s as b8,S1 as b9,Ti as ba,c1 as bb,Ws as bc,ks as bd,Ki as be,w1 as bf,qs as bg,Ds as bh,es as bi,vs as bj,I1 as bk,rl as bl,B1 as bm,a1 as bn,hs as c,Yi as d,G1 as e,f1 as f,d1 as g,Qs as h,Gs as i,o1 as j,Rs as k,ds as l,ps as m,Wi as n,Hi as o,Pi as p,L1 as q,v1 as r,m1 as s,$1 as t,fs as u,R1 as v,us as w,Gi as x,U1 as y,Vi as z};
