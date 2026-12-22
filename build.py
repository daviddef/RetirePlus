#!/usr/bin/env python3
"""Builds index.html from src/ (template + runtime + plan logic). Run: python3 build.py"""
import pathlib
root = pathlib.Path(__file__).parent
src = root / 'src'
tpl = (src / 'template.html').read_text()
runtime = (src / 'runtime.js').read_text()
plan = (src / 'plan.js').read_text()
assert '</script' not in tpl and '</script' not in plan
import hashlib
stamp = hashlib.sha1((tpl + runtime + plan + pathlib.Path(__file__).read_text()).encode()).hexdigest()[:10]
newver = '''<script>
(function () {
  var m0 = document.querySelector('meta[name=build]');
  if (!m0 || !window.fetch) return;
  var cur = m0.getAttribute('content'), shown = false, busy = false;
  var base = location.pathname.replace(/[^/]*$/, '');
  function banner() {
    var d = document.createElement('button');
    d.type = 'button';
    d.id = 'newver';
    d.setAttribute('role', 'status');
    d.textContent = 'A newer version is ready. Tap to refresh.';
    d.style.cssText = 'position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom,0px));transform:translateX(-50%);z-index:2147483000;min-height:48px;padding:0 20px;border:2px solid #1B2340;border-radius:999px;background:#FFC83D;color:#1B2340;font:800 16px Nunito,sans-serif;box-shadow:3px 3px 0 #1B2340;cursor:pointer;max-width:92vw';
    d.onclick = function () { location.reload(); };
    document.body.appendChild(d);
  }
  function seen(t) { t = String(t || '').trim(); if (/^[a-z0-9]{6,}$/.test(t) && t !== cur) { shown = true; banner(); } }
  function viaPage() {
    return fetch(location.pathname + '?v=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (t) {
      var m = /<meta name="build" content="([a-z0-9]+)"/.exec(t); if (m) seen(m[1]);
    });
  }
  function check() {
    if (shown || busy || document.hidden) return;
    busy = true;
    fetch(base + 'build.txt?v=' + Date.now(), { cache: 'no-store' }).then(function (r) { if (!r.ok) throw 0; return r.text(); }).then(seen).catch(function () { return viaPage(); }).catch(function () {}).then(function () { busy = false; });
  }
  setTimeout(check, 3000);
  setInterval(check, 60000);
  ['visibilitychange', 'focus', 'pageshow', 'online'].forEach(function (ev) { window.addEventListener(ev, check); });
  document.addEventListener('visibilitychange', check);
})();
</script>'''
html = f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="build" content="{stamp}">
<title>Someday: a simple, fun Australian retirement planner</title>
<link rel="icon" type="image/svg+xml" href="icons/icon.svg">
<link rel="icon" type="image/png" sizes="32x32" href="icons/favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="icons/favicon-16.png">
<link rel="shortcut icon" href="favicon.ico">
<link rel="apple-touch-icon" sizes="180x180" href="icons/apple-touch-icon.png">
<link rel="manifest" href="manifest.webmanifest">
<meta name="theme-color" content="#FFC83D">
<script>try{{var __u=JSON.parse(localStorage.getItem("someday-ui-v1")||"null"),__t=__u&&__u.theme;if(__t==="dark"||(__t!=="light"&&window.matchMedia&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}}catch(e){{}}</script>
<meta name="apple-mobile-web-app-title" content="Someday">
<meta name="description" content="Work out when you can retire, what you need, and what to do about it. Super, shares, savings, the Age Pension and your own costs. Saves privately in your browser.">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preload" as="style" href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Nunito:wght@400;600;700;800&display=swap" onload="this.onload=null;this.rel='stylesheet'">
<noscript><link href="https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600;700&family=Nunito:wght@400;600;700;800&display=swap" rel="stylesheet"></noscript>
<script data-goatcounter="https://someday.goatcounter.com/count" async src="https://gc.zgo.at/count.js"></script>
<style>
body{{margin:0;background:#FFF6E5}}
button{{font-family:inherit;cursor:pointer}}
input[type=range]{{accent-color:#1B2340;width:100%;height:28px;margin:0}}
.dvw{{position:relative;height:28px}}
.dvw .tr{{position:absolute;left:0;right:0;top:10px;height:8px;border-radius:99px;background:#E4DDC8;z-index:0}}
.dvw .db{{position:absolute;top:8px;height:12px;border-radius:99px;opacity:.9;z-index:1}}
.dvw .bt{{position:absolute;top:2px;width:4px;height:24px;margin-left:-2px;border-radius:2px;background:#1B2340;z-index:1}}
.dvw input[type=range]{{position:absolute;left:0;top:0;width:100%;height:28px;margin:0;background:transparent;-webkit-appearance:none;appearance:none;z-index:2}}
.dvw input[type=range]::-webkit-slider-runnable-track{{background:transparent;height:28px;border:0}}
.dvw input[type=range]::-moz-range-track{{background:transparent;height:28px;border:0}}
.dvw input[type=range]::-webkit-slider-thumb{{-webkit-appearance:none;box-sizing:border-box;width:24px;height:24px;border-radius:50%;background:#fff;border:3px solid #1B2340;margin-top:2px;box-shadow:0 1px 0 #1B2340}}
.dvw input[type=range]::-moz-range-thumb{{box-sizing:border-box;width:24px;height:24px;border-radius:50%;background:#fff;border:3px solid #1B2340}}
.dvn{{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;font-size:12px;font-weight:700;color:#3A4266}}
.dvn button{{min-height:32px;border:2px solid #1B2340;border-radius:999px;padding:0 12px;background:#fff;font-weight:800;font-size:12px;color:#1B2340}}
.scx{{display:flex;gap:10px;align-items:center;width:100%;min-height:48px;border:0;background:transparent;padding:8px 12px;text-align:left;color:#1B2340;font-family:inherit;border-top:1px solid #E4DDC8}}
.scx:hover{{background:#FFF1C9}}
.lrow,.lhead{{display:grid;grid-template-columns:minmax(0,1fr) 120px 84px 110px 44px 44px 44px;gap:8px;align-items:center}}
.lhead{{font-size:11px;font-weight:800;color:#3A4266;padding:0 2px}}
.lrow{{border-top:1px solid #D9D3C3;padding-top:8px}}
.lc{{display:flex;flex-direction:column;gap:2px;min-width:0}}
input[type=date],input[type=month]{{min-width:0;max-width:100%;min-inline-size:0;width:100%;box-sizing:border-box;display:block;text-align:left;-webkit-appearance:none;appearance:none;background:#fff;min-height:44px}}label:has(>input[type=date]),label:has(>input[type=month]){{min-width:0;overflow:hidden}}input[type=date]::-webkit-date-and-time-value,input[type=month]::-webkit-date-and-time-value{{text-align:left;min-width:0}}
.lcap{{display:none;font-size:11px;font-weight:800}}
@media (max-width:1140px){{.lhead{{display:none}}.lrow{{grid-template-columns:repeat(6,minmax(0,1fr))}}.lrow>.lname{{grid-column:1/4;grid-row:1}}.lrow>.ltyp{{grid-column:4;grid-row:1;justify-self:end;width:44px}}.lrow>.lcic{{grid-column:5;grid-row:1;justify-self:end;width:44px}}.lrow>.ldel{{grid-column:6;grid-row:1;justify-self:end;width:44px}}.lrow>.lc{{grid-column:span 2}}.lcap{{display:block}}}}
.lcalc{{padding:0 0 6px}}
.lcb{{min-height:36px;border:2px solid #1B2340;border-radius:999px;padding:0 14px;background:#fff;font-weight:800;font-size:13px;color:#1B2340}}
.lpanel{{margin-top:8px;background:#F4F9F6;border:2px solid #1B2340;border-radius:14px;padding:12px 14px;display:flex;flex-direction:column;gap:10px}}
.lgrid{{display:grid;grid-template-columns:repeat(auto-fit,minmax(112px,1fr));gap:6px}}
@media (max-width:560px){{.lgrid{{grid-template-columns:repeat(2,minmax(0,1fr))}}}}
.prow{{display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) 44px;gap:8px;align-items:end;border:2px solid #1B2340;border-radius:14px;padding:10px 12px;background:#FFF6E5}}.prow>input{{grid-column:1/-1}}.prow>label{{min-width:0}}@media (max-width:620px){{.prow{{grid-template-columns:repeat(2,minmax(0,1fr))}}.prow>button{{grid-column:1/-1;justify-self:end}}}}
.arow,.ahead{{display:grid;grid-template-columns:minmax(0,1fr) 96px 96px 44px 44px;gap:8px;align-items:center}}.ahead span{{white-space:nowrap}}.arow{{border:2px solid #1B2340;border-radius:14px;padding:8px}}.ahead{{padding:0 10px}}@keyframes ovbp{{0%,100%{{box-shadow:0 0 0 0 rgba(63,130,255,0)}}50%{{box-shadow:0 0 0 6px rgba(63,130,255,.55)}}}}.ovb{{animation:ovbp 2.2s ease-in-out infinite;outline:2px solid #3F82FF;outline-offset:3px;border-radius:12px}}.ahead{{font-weight:800;font-size:12px;color:#3A4266;letter-spacing:.04em;text-transform:uppercase}}@media (max-width:620px){{.ahead{{display:none}}.arow{{grid-template-columns:minmax(0,1fr) minmax(0,1fr) 44px 44px}}.arow>.aname{{grid-column:1/-1}}.arow>.apot,.arow>.adel{{justify-self:start;width:44px}}}}
.ltcards{{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:8px}}.ltcard{{display:flex;gap:10px;align-items:flex-start;text-align:left;border:2px solid #1B2340;border-radius:12px;padding:10px;cursor:pointer;font-family:Nunito,sans-serif;color:#1B2340}}.ltcard b{{display:block;font-size:15px}}.lti{{flex:none;margin-top:1px}}.lts{{display:block;font-size:12.5px;font-weight:600;color:#3A4266;line-height:1.35}}.ltnote{{font-size:13px;font-weight:700;color:#3A4266;line-height:1.4;padding:2px 4px}}.pptiles{{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}}@media (max-width:700px){{.pptiles{{grid-template-columns:repeat(2,minmax(0,1fr))}}}}.lcell{{background:#fff;border:2px solid #1B2340;border-radius:12px;padding:6px 8px;min-width:0;display:flex;flex-direction:column;gap:1px}}
.lcell b{{font-family:'Fredoka',sans-serif;font-size:15px;line-height:1.25}}
.lcell span{{font-size:11px;font-weight:800;letter-spacing:.4px;color:#3A4266}}
.lchip{{min-height:36px;border:2px solid #1B2340;border-radius:999px;padding:0 12px;background:#fff;font-weight:800;font-size:12px;color:#1B2340}}
.wsteps{{display:flex;gap:5px;overflow-x:auto;padding:2px 2px 6px;-webkit-overflow-scrolling:touch}}
.wsteps button{{flex:none;display:flex;align-items:center;gap:6px;min-height:44px;border:2px solid #1B2340;border-radius:999px;padding:2px 12px 2px 4px;font-weight:800;font-size:13px;color:#1B2340;cursor:pointer;font-family:'Nunito',sans-serif}}
.wn{{width:30px;height:30px;border-radius:50%;border:2px solid #1B2340;display:flex;align-items:center;justify-content:center;font-family:'Fredoka',sans-serif;font-size:15px;font-weight:700}}
@media (max-width:700px){{.wsteps .wl{{display:none}}.wsteps button.wcur .wl{{display:inline}}}}.wsteps button{{flex:1 1 auto;justify-content:center}}.wsteps .wt{{display:flex;flex-direction:column;align-items:flex-start;line-height:1.1;min-width:0}}.wsteps .wm{{font-size:11px;font-weight:700;color:#3A4266;white-space:nowrap}}.wsteps .wm:empty{{display:none}}.wsteps button.wcur .wm{{color:#1B2340}}@media (max-width:700px){{.wsteps .wm{{display:none}}.wsteps button.wcur .wm{{display:block}}}}
[data-wiz="1"] [data-s]{{display:none!important}}[id^="sec-"]{{scroll-margin-top:calc(var(--tbh,150px) + 12px)}}.secflash{{animation:secflash 1.2s ease-out}}@keyframes secflash{{0%{{box-shadow:0 0 0 0 #FFC83D,5px 5px 0 #1B2340}}30%{{box-shadow:0 0 0 10px rgba(255,200,61,.85),5px 5px 0 #1B2340}}100%{{box-shadow:0 0 0 18px rgba(255,200,61,0),5px 5px 0 #1B2340}}}}
[data-wiz="1"][data-step="1"] [data-s~="1"]{{display:flex!important}}
/* the right-hand pane wrapper only holds the dark pane on steps 2 to 6: hide it elsewhere so it does not push the right column down */
[data-wiz="1"]:is([data-step="1"],[data-step="7"],[data-step="8"],[data-step="9"],[data-step="10"],[data-step="11"]) .rstick{{display:none}}
[data-wiz="1"][data-step="2"] [data-s~="2"]{{display:flex!important}}
[data-wiz="1"][data-step="3"] [data-s~="3"]{{display:flex!important}}
[data-wiz="1"][data-step="4"] [data-s~="4"]{{display:flex!important}}
[data-wiz="1"][data-step="5"] [data-s~="5"]{{display:flex!important}}
[data-wiz="1"][data-step="6"] [data-s~="6"]{{display:flex!important}}[data-wiz="1"][data-step="6"] section.popx[data-s~="6"]{{display:none!important}}
[data-wiz="1"][data-step="7"] [data-s~="7"]{{display:flex!important}}[data-wiz="1"][data-step="10"] [data-s~="10"]{{display:flex!important}}[data-wiz="1"][data-step="11"] [data-s~="11"]{{display:flex!important}}.ledh{{display:flex;flex-wrap:wrap;gap:2px 10px;align-items:baseline;margin-top:12px;padding:6px 10px;background:#1B2340;color:#FFF6E5;border-radius:10px;font-size:12px}}.ledh b{{font-family:'Fredoka',sans-serif;font-size:15px;font-weight:600;letter-spacing:.3px}}.ledh span{{opacity:.8;font-weight:700}}.ledr,.ledc{{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1.8fr) minmax(0,1fr) 136px;gap:4px 12px;align-items:center;padding:7px 10px;border-bottom:2px solid #EFE9D8;font-size:14px}}.ledc{{font-size:11px;font-weight:800;letter-spacing:.6px;color:#3A4266;border-bottom:2px solid #1B2340}}.ledr .ll{{font-weight:800}}.ledr .lb{{color:#3A4266}}.ledr .ls{{justify-self:start;font-size:12px;font-weight:800;border-radius:999px;padding:2px 10px;white-space:nowrap}}@media (max-width:760px){{.ledr{{grid-template-columns:minmax(0,1fr) auto}}.ledc{{display:none}}.ledr .lv,.ledr .lb{{grid-column:1/-1}}.ledr .lb:empty{{display:none}}.ledr .lb:not(:empty):before{{content:'Baseline: '}}}}
[data-wiz="1"][data-step="8"] [data-s~="8"]{{display:flex!important}}
[data-wiz="1"][data-step="9"] [data-s~="9"]{{display:flex!important}}
#topbar .wsteps{{padding-bottom:2px}}#topbar .wsteps button{{min-height:38px}}#topbar .wn{{width:26px;height:26px;font-size:14px}}.wframe{{border:2px solid #1B2340;border-radius:16px;box-shadow:3px 3px 0 #1B2340;background:#FFF6E5;padding:5px}}.wframe{{display:flex;flex-wrap:wrap;align-items:center;gap:0 6px}}.wframe .wsteps{{flex:1 1 0;min-width:0}}.wframe .subwrap{{flex:1 1 100%}}
.wchev{{flex:none;width:34px;height:34px;border:2px solid #1B2340;border-radius:50%;background:#fff;display:inline-flex;align-items:center;justify-content:center;padding:0;margin:0;cursor:pointer}}.wnext{{background:#FFC83D;box-shadow:2px 2px 0 #1B2340}}.wgap{{border-color:transparent;background:none;cursor:default}}
.srh{{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;margin:0}}
.wsteps button:not(.wcur) .wh{{filter:grayscale(.9) opacity(.55);transition:filter .2s}}.wsteps button:not(.wcur) .wl,.wsteps button:not(.wcur) .wm{{opacity:.6;transition:opacity .2s}}.wsteps button:not(.wcur):hover .wh,.wsteps button:not(.wcur):focus-visible .wh{{filter:none}}.wsteps button:not(.wcur):hover .wl,.wsteps button:not(.wcur):hover .wm,.wsteps button:not(.wcur):focus-visible .wl,.wsteps button:not(.wcur):focus-visible .wm{{opacity:1}}.wsteps button.wcur .wh{{filter:none}}
.chead{{position:relative;--cease:cubic-bezier(.22,1,.36,1)}}
.chrow{{display:block;padding:0 2px}}
.cwho{{position:relative;z-index:2;display:flex;align-items:center;gap:10px;border:2px solid transparent;border-radius:16px;background:none;padding:3px 10px 3px 3px;text-align:left;cursor:pointer;font-family:inherit;color:#1B2340;flex:none;transition:background .3s,border-color .3s,transform .3s var(--cease)}}
.cwho:hover,.cwho:focus-visible,.cwho[aria-expanded=true]{{background:#fff;border-color:#1B2340}}.cwho:active{{transform:scale(.97)}}
.cring{{position:relative;width:46px;height:46px;flex:none}}.cring svg{{transform:rotate(-90deg);width:46px;height:46px}}.cring circle{{fill:none;stroke-width:5}}.cring .bg{{stroke:#E3DCC8}}.cring .fg{{stroke:#2E9E68;stroke-linecap:round;transition:stroke-dashoffset .8s var(--cease)}}
.cring>span{{position:absolute;left:0;top:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:13px}}
.cttl{{display:flex;flex-direction:column;line-height:1.1;min-width:0}}.cttl b{{font-family:'Fredoka',sans-serif;font-size:22px;font-weight:600;white-space:nowrap}}
.cttl small{{font-size:12px;font-weight:800;color:#5A6285;white-space:nowrap;display:flex;align-items:center;gap:4px}}.ccaret{{width:12px;height:12px;transition:transform .4s var(--cease)}}.cwho:hover .ccaret,.cwho[aria-expanded=true] .ccaret{{transform:translateY(2px)}}
.csteps{{display:flex;gap:6px;flex:none}}
.csc{{display:inline-flex;align-items:center;height:38px;border:2px solid #B9B29C;border-radius:99px;background:#fff;padding:0 5px;font-family:inherit;font-weight:800;font-size:13px;color:#5A6285;cursor:pointer;transition:background .45s var(--cease),box-shadow .45s var(--cease),border-color .3s,color .3s}}
.csc:hover{{border-color:#1B2340;color:#1B2340}}.csc[aria-current=true]{{background:var(--c);border-color:#1B2340;color:#1B2340;box-shadow:2px 2px 0 #1B2340}}
.cci{{width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;flex:none}}.csc[aria-current=true] .cci{{background:#fff!important}}
.ic{{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}}
.clb{{max-width:110px;overflow:hidden;white-space:nowrap;padding:0 8px 0 4px;transition:max-width .5s var(--cease),opacity .35s,padding .45s var(--cease)}}
.jdrop{{position:relative;margin-top:16px;display:flex}}.jgrp{{display:flex;align-items:center;gap:8px;max-width:100%;min-width:0}}.jacts{{display:flex;gap:6px;flex:none}}.jact{{position:relative;width:42px;height:42px;border:2px solid #1B2340;border-radius:50%;background:#fff;color:#1B2340;display:flex;align-items:center;justify-content:center;padding:0;cursor:pointer;font-family:'Nunito',sans-serif;transition:transform .2s,background .2s,box-shadow .2s}}.jact .ic{{width:20px;height:20px}}.jbadge{{position:absolute;top:-7px;right:-5px;min-width:20px;height:20px;border-radius:10px;border:2px solid #1B2340;background:#FFC83D;font:800 11px 'Nunito',sans-serif;display:grid;place-items:center;padding:0 4px;box-sizing:border-box}}.jacts.lbl .jbadge{{position:static;margin-left:2px}}.jact .jal{{display:none}}.jacts.lbl .jact{{width:auto;height:44px;padding:0 16px 0 12px;border-radius:999px;gap:8px;font:800 15px 'Nunito',sans-serif}}.jacts.lbl .jal{{display:inline;position:static;white-space:nowrap}}.jacts.lbl{{position:relative;z-index:1;background:#fff;border:2px solid #1B2340;border-radius:99px;padding:3px;gap:2px}}.jacts.lbl .jact{{height:38px;border-color:transparent;box-shadow:none;background:transparent}}.jacts.lbl .jact:hover,.jacts.lbl .jact:focus-visible{{background:#FFF1C9;box-shadow:none;transform:none}}.jacts.lbl .jact.pri{{background:#FFC83D}}
/* one look for both bars: same height, font, icon size and colours */
.csubs button{{min-height:38px;font-size:14px}}.csubs .cci2{{width:20px;height:20px}}.jacts.lbl .jact{{font:800 14px 'Nunito',sans-serif;color:#5A6285}}.jacts.lbl .jact:hover,.jacts.lbl .jact:focus-visible{{color:#1B2340}}.jacts.lbl .jact.pri{{color:#1B2340}}.jacts.lbl .jact .ic{{width:20px;height:20px}}.jacts.lbl .jact.jx{{width:auto;padding:0 12px 0 10px;border-radius:999px}}.jacts.lbl .jx .jal{{display:inline}}.jact.pri{{background:#FFC83D}}.jact.alt{{background:#C9B6FF}}.jact:hover,.jact:focus-visible{{transform:translateY(-1px);box-shadow:2px 3px 0 #1B2340}}.jact:active{{transform:scale(.94)}}.jcar{{clip-path:polygon(0 0,100% 0,0 100%);position:absolute;top:-5px;left:0;width:14px;height:14px;background:#fff;border-top:2px solid #1B2340;border-left:2px solid #1B2340;border-radius:3px 0 0 0;transform:rotate(45deg);z-index:2;pointer-events:none;transition:left .45s var(--cease,cubic-bezier(.22,1,.36,1))}}.jdrop.jgo .jcar{{animation:jcarin .4s var(--cease,cubic-bezier(.22,1,.36,1)) both}}.jdrop.jgo .jgrp{{animation:jdrop .5s var(--cease,cubic-bezier(.22,1,.36,1)) both}}@keyframes jdrop{{from{{opacity:0;transform:scale(.45,.2)}}to{{opacity:1;transform:none}}}}@keyframes jcarin{{from{{opacity:0;transform:rotate(45deg) scale(.2)}}to{{opacity:1;transform:rotate(45deg)}}}}
.csubs{{position:relative;z-index:1;display:flex;gap:2px;margin-left:0;background:#fff;border:2px solid #1B2340;border-radius:99px;padding:3px;overflow-x:auto;scrollbar-width:none;max-width:100%}}.csubs::-webkit-scrollbar{{display:none}}
.csl{{position:absolute;left:0;top:3px;bottom:3px;width:0;border-radius:99px;border:0;background:var(--tone,#FFE08A);pointer-events:none;z-index:0}}
.csubs button{{position:relative;z-index:1;flex:none;display:inline-flex;align-items:center;border:0;background:none;border-radius:99px;padding:5px 6px;font-family:inherit;font-weight:800;font-size:13px;color:#5A6285;cursor:pointer;transition:color .35s}}
.csubs button[aria-current=true]{{color:#1B2340}}.csubs:not(.has-sl) button[aria-current=true]{{background:var(--tone,#FFE08A)}}.csubs button:hover{{color:#1B2340}}
.cci2{{display:flex;width:20px;height:20px;align-items:center;justify-content:center}}.cci2 .ic{{width:17px;height:17px}}
.cbd{{position:fixed;left:0;top:0;right:0;bottom:0;z-index:1;background:rgba(27,35,64,.4);animation:cfade .3s ease}}@keyframes cfade{{from{{opacity:0}}to{{opacity:1}}}}
.cmap{{position:absolute;z-index:3;left:0;top:calc(100% + 2px);width:min(460px,100%);max-height:calc(100vh - 230px);overflow:auto;background:#FFF6E5;border:2px solid #1B2340;border-radius:20px;box-shadow:5px 5px 0 #1B2340;padding:10px 12px 14px;transform-origin:34px -12px;animation:cmapin .5s var(--cease)}}
@keyframes cmapin{{from{{opacity:0;transform:translateY(-14px) scale(.92)}}to{{opacity:1;transform:none}}}}
.cgh{{display:flex;align-items:center;gap:8px;margin:10px 4px 2px;font-size:12px;font-weight:800;letter-spacing:1.2px;text-transform:uppercase;color:#5A6285}}.cgh:first-child{{margin-top:2px}}.chi{{width:22px;height:22px;border-radius:8px;display:flex;align-items:center;justify-content:center}}.chi .ic{{width:14px;height:14px}}
.ctr{{position:relative;display:flex;align-items:center;gap:12px;width:100%;border:0;background:none;padding:6px;text-align:left;border-radius:14px;font-family:inherit;color:#1B2340;cursor:pointer;transition:background .3s;animation:cin .45s var(--cease) both;animation-delay:calc(var(--i)*30ms + 90ms)}}
.ctr:hover{{background:#FFEFCB}}.ctr.cur{{background:#FFE9B0}}@keyframes cin{{from{{opacity:0;transform:translateY(10px)}}to{{opacity:1;transform:none}}}}
.cdot{{width:34px;height:34px;border-radius:50%;border:2px solid #1B2340;display:flex;align-items:center;justify-content:center;flex:none;position:relative}}.cdot .ic{{width:17px;height:17px}}
.ctr b{{font-size:15.5px}}.ctr i{{display:block;font-style:normal;font-size:12.5px;font-weight:700;color:#5A6285}}.ctr.done .cdot::after{{content:'';position:absolute;right:-4px;top:-4px;width:13px;height:13px;border-radius:50%;background:#2E9E68;border:2px solid #fff}}
.cdock{{position:fixed;z-index:28;left:50%;bottom:0;transform:translateX(-50%);width:min(760px,100%);display:flex;background:#fff;border:2px solid #1B2340;border-bottom:0;border-radius:20px 20px 0 0;padding:6px 6px calc(8px + env(safe-area-inset-bottom));box-shadow:0 -4px 0 rgba(27,35,64,.08)}}
.cdock button{{flex:1;border:0;background:none;display:flex;flex-direction:column;align-items:center;gap:1px;padding:6px 2px;font-family:inherit;font-weight:800;font-size:11.5px;color:#5A6285;position:relative;z-index:1;cursor:pointer;transition:color .3s}}
.cdock button[aria-selected=true]{{color:#1B2340}}.cdic{{width:34px;height:34px;border-radius:12px;display:flex;align-items:center;justify-content:center;transition:transform .5s var(--cease),background .45s,opacity .45s,filter .45s}}.cdic .ic{{width:19px;height:19px;color:#1B2340}}
.cdock button[aria-selected=true] .cdic{{transform:translateY(-6px) scale(1.12)}}.cdock button:not([aria-selected=true]) .cdic{{background:transparent!important;filter:grayscale(.9);opacity:.7}}
.cblob{{position:absolute;top:2px;width:36px;height:4px;border-radius:4px;background:#1B2340;transition:left .55s cubic-bezier(.22,1,.36,1)}}.cdocksp{{height:96px}}
@media (max-width:640px){{.jacts{{flex:0 1 auto;flex-wrap:wrap}}.jacts.lbl.sub{{flex-wrap:nowrap}}.jacts.lbl.sub .jact{{width:38px;padding:0;border-radius:50%;justify-content:center}}.jacts.lbl.sub .jal{{display:none}}.jacts.lbl.sub .jbadge{{position:absolute;margin:0}}.jacts.lbl .jact.jx{{width:38px;padding:0;border-radius:50%}}.jacts.lbl .jact{{padding:0 12px 0 10px;font-size:14px;gap:6px}}.jacts.lbl .jx .jal{{display:none}}.jacts.lbl .jx .jbadge{{position:absolute;margin:0}}.csteps{{margin-left:auto}}.csubs{{justify-content:space-between}}.csc[aria-current=false] .clb{{max-width:0;opacity:0;padding:0}}.csc[aria-current=false]{{padding:0 4px}}.csubs button[aria-current=false] .clb{{max-width:0;opacity:0;padding:0}}.csubs button[aria-current=false]{{padding:5px 7px}}.cmap{{width:100%}}}}
@media (prefers-reduced-motion:reduce){{.chead *,.cdock *{{animation-duration:.01ms!important;transition-duration:.01ms!important}}}}
.jrn{{margin:0 0 2px;--cease:cubic-bezier(.22,1,.36,1)}}
.jchap{{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr));gap:0 5px;margin-bottom:6px}}
.jchap span{{font-family:'Nunito',sans-serif;font-weight:800;font-size:11px;letter-spacing:.07em;text-transform:uppercase;color:#5A6385;border-bottom:4px solid var(--c);border-radius:3px;padding:0 2px 3px;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
.jtrack{{display:grid;grid-template-columns:repeat(var(--n),minmax(0,1fr))}}
.jst{{position:relative;min-width:0;border:0;background:none;padding:0 0 38px;display:flex;flex-direction:column;align-items:center;font-family:'Nunito',sans-serif;color:#5A6385;cursor:pointer;-webkit-tap-highlight-color:transparent}}
.jst::before,.jst::after{{content:"";position:absolute;top:17px;height:4px;width:50%;background:#E3DCC8;transition:background .3s var(--cease)}}
.jst::before{{left:0}}.jst::after{{right:0}}
.jst.first::before,.jst.last::after{{display:none}}
.jst.done::before,.jst.done::after,.jst.cur::before{{background:#1B2340}}
.jd{{position:relative;z-index:1;width:38px;height:38px;border-radius:50%;border:2px solid #C9C2AC;background:#fff;color:#8A8FA8;display:flex;align-items:center;justify-content:center;transition:transform .4s var(--cease),background .25s,box-shadow .3s,color .25s}}
.jd .ic{{width:20px;height:20px}}
.jst.done .jd{{background:var(--c);border-color:#1B2340;color:#1B2340}}
.jst.cur .jd{{background:var(--c);border-color:#1B2340;color:#1B2340;transform:scale(1.2);box-shadow:3px 3px 0 #1B2340}}
.jst:hover .jd,.jst:focus-visible .jd{{border-color:#1B2340;color:#1B2340}}
.jst:focus-visible{{outline:3px solid #1B2340;outline-offset:2px;border-radius:12px}}
.jl{{position:absolute;top:47px;left:50%;transform:translateX(-50%);font-weight:800;font-size:12px;white-space:nowrap;text-align:center;line-height:1.15}}
.jl small{{display:block;font-size:11px;font-weight:700;color:#5A6385}}
/* compact header: less vertical room for the step bar and its tool row */
#topbar{{gap:4px;padding:4px 0 6px}}.lcol,.rcol{{gap:16px!important}}.rstick{{gap:16px}}#topbar + #wizbar{{margin-top:-18px}}.jdrop{{margin-top:12px}}
.jact{{width:36px;height:36px}}.jacts.lbl .jact{{height:32px}}.csubs button{{min-height:32px}}.jbadge{{top:-8px}}
@media (min-width:900px){{.jst{{padding-bottom:28px}}.jl{{top:44px}}.jst.cur .jl{{top:48px}}.jst.cur .jl small{{display:inline;margin-left:6px}}}}
.jst.cur .jl{{color:#1B2340;font-size:13px;top:53px}}
@media (max-width:900px){{.jst:not(.cur) .jl{{display:none}}.jst.first .jl{{left:0;transform:none;text-align:left}}.jst.last .jl{{left:auto;right:0;transform:none;text-align:right}}}}
@media (max-width:640px){{.jst{{padding-bottom:44px}}.jd{{width:24px;height:24px}}.jd .ic{{width:14px;height:14px}}.jst.cur .jd{{transform:scale(1.25)}}.jst::before,.jst::after{{top:10px}}.jl{{top:34px}}.jst.cur .jl{{top:40px}}.jchap{{gap:0 3px}}.jchap span{{font-size:10px;letter-spacing:.03em}}}}
@media (prefers-reduced-motion:reduce){{.jst *,.jst::before,.jst::after{{transition:none!important}}}}
@media (max-width:640px){{.wchev{{width:28px;height:28px}}.wchev svg{{width:16px;height:16px}}}}#topbar .wsteps{{display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:6px;padding:0;overflow:visible}}#topbar .wsteps button{{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;gap:1px;min-height:0;padding:4px 10px;border-radius:12px;text-align:left;min-width:0}}#topbar .wsteps .wh{{display:flex;align-items:center;gap:6px;min-width:0;max-width:100%}}#topbar .wsteps .wl{{font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}#topbar .wsteps .wm,#topbar .wsteps .wm:empty{{display:block;font-family:'Fredoka',sans-serif;font-size:16px;font-weight:600;line-height:1.05;color:#1B2340;white-space:nowrap;min-height:17px;padding-left:2px}}@media (max-width:1320px){{#topbar .wsteps button{{padding:4px 7px}}#topbar .wsteps .wh{{gap:5px}}#topbar .wsteps .wl{{font-size:12.5px}}#topbar .wn{{width:22px;height:22px;font-size:12px}}}}@media (max-width:900px){{#topbar .wsteps .wl{{font-size:12px}}#topbar .wsteps .wm{{font-size:15px}}#topbar .wn{{width:22px;height:22px;font-size:12px}}#topbar .wsteps button{{padding:5px 8px}}}}@media (min-width:701px) and (max-width:1100px){{#topbar .wsteps .wn{{display:none}}#topbar .wsteps button{{padding:4px 8px}}#topbar .wsteps .wl{{font-size:13px}}}}@media (min-width:701px) and (max-width:900px){{#topbar .wsteps button{{padding:4px 6px}}#topbar .wsteps .wl{{font-size:12px}}}}#topbar>div:first-child>button:not(:first-child){{width:40px!important;height:40px!important;border-radius:11px!important}}#topbar [role=combobox]{{min-height:40px!important}}#topbar>div:first-child>div[style*="position:relative"]>span{{top:10px!important}}#topbar .wsteps button{{padding-top:3px!important;padding-bottom:3px!important}}@media (max-width:700px){{#wizbar .wzone{{display:none}}}}@media (max-width:700px){{#topbar .wframe{{padding:4px}}#topbar .wsteps{{display:flex;overflow-x:auto;gap:5px}}#topbar .wsteps button{{flex:none;flex-direction:row;align-items:center;gap:6px;border-radius:999px;padding:2px 10px 2px 4px;min-height:38px}}#topbar .wsteps .wl{{display:none}}#topbar .wsteps button.wcur .wl{{display:inline;overflow:visible}}#topbar .wsteps .wm{{display:none}}#topbar .wsteps button.wcur .wm{{display:inline;font-size:14px;min-height:0}}#topbar .wn{{width:26px;height:26px;font-size:14px}}}}#topbar .wsteps button{{position:relative}}#topbar .wsteps button .wic,#topbar .wsteps button .wh,#topbar .wsteps button .wm{{transition:transform .12s}}#topbar .wsteps button:hover .wic,#topbar .wsteps button:hover .wh,#topbar .wsteps button:hover .wm{{transform:translateY(-2px)}}#topbar .wsteps button.wcur{{box-shadow:2px 3px 0 #1B2340}}.wic{{position:relative;flex:none;width:26px;height:26px;border-radius:50%;border:2px solid #1B2340;display:flex;align-items:center;justify-content:center}}.wic svg{{width:15px;height:15px}}.wck{{position:absolute;right:6px;top:5px;width:16px;height:16px;border-radius:50%;background:#157A55;color:#fff;font-size:9px;font-weight:900;line-height:1;display:flex;align-items:center;justify-content:center;border:1.5px solid #fff}}@media (min-width:701px) and (max-width:1100px){{#topbar .wsteps button{{padding:4px 5px}}#topbar .wsteps .wh{{gap:4px}}#topbar .wic{{width:20px;height:20px}}#topbar .wic svg{{width:12px;height:12px}}#topbar .wsteps .wl{{font-size:11.5px}}.wck{{right:3px;top:3px;width:13px;height:13px;font-size:8px}}[data-wiz][data-home]{{padding-left:14px!important;padding-right:14px!important}}#topbar .wsteps{{gap:4px}}#topbar .wframe{{padding:4px}}}}@media (max-width:700px){{#topbar .wic{{width:30px;height:30px}}#topbar .wic svg{{width:17px;height:17px}}#topbar .wsteps button{{padding:2px 10px 2px 3px!important}}}}@media (max-width:700px){{#wizbar .wzrow{{display:flex!important;flex-wrap:wrap!important;gap:6px 8px!important}}#wizbar .wzl,#wizbar .wzr{{display:contents!important}}#wizbar .wzt{{order:2;flex:1 1 100%}}#wizbar .wznext{{order:1;margin-left:auto}}#wizbar .wzt span:first-child{{font-size:19px!important}}#wizbar .wzt span:last-child{{font-size:12px!important}}#wizbar .wzrow button{{min-height:40px!important;padding:4px 12px!important;font-size:14px!important}}}}@keyframes chgpulse{{0%,100%{{box-shadow:0 0 0 0 rgba(255,200,61,0)}}50%{{box-shadow:0 0 0 6px rgba(255,200,61,.7)}}}}.chgp{{animation:chgpulse 2.2s ease-in-out infinite;outline:2px solid #FFC83D;outline-offset:3px;border-radius:12px}}.chgs{{position:relative;animation:chgpulse 2.6s ease-in-out infinite;outline:3px solid #FFC83D;outline-offset:2px}}.chgs:before{{content:'Edited in this what-if';position:absolute;top:-13px;right:22px;background:#FFC83D;border:2px solid #1B2340;border-radius:999px;padding:1px 12px;font:800 11px 'Nunito',sans-serif;color:#1B2340;letter-spacing:.3px;z-index:2}}#topbar .scpulse{{background:#FFE08A!important;animation:chgpulse 2s ease-in-out infinite}}@media (prefers-reduced-motion:reduce){{.chgp,.chgs,.ovb,#topbar .scpulse{{animation:none}}}}@media (max-width:700px){{#topbar>div:first-child{{flex-wrap:nowrap!important;gap:6px!important}}#topbar>div:first-child>div[style*="position:relative"]{{min-width:0!important;flex:1 1 0!important}}#topbar>div:first-child>button:not(:first-child){{width:40px!important;height:40px!important}}}}
@media (max-width:520px){{#topbar>div:first-child{{flex-wrap:wrap!important}}#topbar>div:first-child>div[style*="position:relative"]{{order:9;flex:1 0 100%!important;max-width:none!important;margin-left:0!important}}}}@media (max-width:400px){{#topbar>div:first-child>button:not(:first-child){{width:36px!important;height:36px!important}}}}
/* journey path workflow bar */
#topbar .wsteps{{display:flex;gap:0;overflow-x:auto;overflow-y:hidden;padding:6px 2px 4px;position:relative;scroll-snap-type:x proximity;scrollbar-width:none;-webkit-overflow-scrolling:touch}}
#topbar .wsteps::-webkit-scrollbar{{display:none}}
#topbar .wsteps button{{position:relative;flex:1 0 74px;min-width:74px;display:flex;flex-direction:column;align-items:center;justify-content:flex-start;gap:2px;padding:0 2px 2px;border:0;border-radius:10px;background:transparent!important;text-align:center;scroll-snap-align:center;box-shadow:none;min-height:0;overflow:visible}}
#topbar .wsteps button::before{{content:'';position:absolute;top:24px;left:0;right:0;height:5px;background:#E3DCC8;z-index:0}}
#topbar .wsteps button:first-child::before{{left:50%}}
#topbar .wsteps button:last-child::before{{right:50%}}
#topbar .wsteps button.wdn::before{{background:#3FB982}}
#topbar .wsteps button.wcur::before{{background:linear-gradient(90deg,#3FB982 50%,#E3DCC8 50%)}}
#topbar .wsteps button.wcur:first-child::before{{background:#E3DCC8}}
#topbar .wsteps button.wcur:last-child::before{{background:#3FB982}}
#topbar .wsteps button,#topbar .wsteps button.wcur{{box-shadow:none!important;border:0!important}}
#topbar .wsteps button:focus-visible{{outline:2px solid #1B2340;outline-offset:-2px}}
#topbar .wsteps .wh{{flex-direction:column;align-items:center;gap:3px;min-width:0;max-width:none;position:relative;z-index:1}}
#topbar .wsteps .wic{{width:40px;height:40px;border-width:2px;background-clip:padding-box}}
#topbar .wsteps .wic svg{{width:21px;height:21px}}
#topbar .wsteps button.wcur .wic{{width:48px;height:48px;margin-top:-4px;background:#FFC83D!important;box-shadow:0 0 0 5px rgba(255,200,61,.5)}}
#topbar .wsteps button.wcur .wic svg{{width:25px;height:25px}}
#topbar .wsteps .wh .wl{{display:block;font-size:13px;font-weight:800;white-space:nowrap;overflow:visible;text-overflow:clip;line-height:1.1}}
#topbar .wsteps button.wcur .wh .wl{{font-size:15px}}
#topbar .wsteps .wm,#topbar .wsteps .wm:empty{{display:block;font-family:'Nunito',sans-serif;font-size:12px;font-weight:800;color:#3A4266;line-height:1.1;min-height:14px;padding:0;white-space:nowrap}}
#topbar .wsteps button.wcur .wm{{color:#1B2340;font-size:13px}}
#topbar .wsteps .wck{{right:auto;left:calc(50% + 9px);top:-3px;z-index:2}}
#topbar .wsteps button.wcur .wck{{display:none}}
@media (max-width:820px){{#topbar .wsteps{{-webkit-mask-image:linear-gradient(90deg,transparent 0,#000 16px,#000 calc(100% - 16px),transparent 100%);mask-image:linear-gradient(90deg,transparent 0,#000 16px,#000 calc(100% - 16px),transparent 100%)}}}}
@media (max-width:700px){{#topbar .wsteps .wh .wl,#topbar .wsteps .wm{{display:block!important}}}}
.savepulse{{animation:svp 2.6s ease-out infinite}}
.subnav{{display:flex;align-items:center;gap:0;overflow-x:auto;padding:5px 8px;margin-top:0;border:2px solid #1B2340;border-radius:14px;background:color-mix(in srgb,var(--tone) 30%,#FFF6E5);box-shadow:3px 3px 0 #1B2340;scrollbar-width:none}}.subnav::-webkit-scrollbar{{display:none}}
.sn-k{{flex:none;font-weight:800;font-size:11px;letter-spacing:1.2px;color:#3A4266;padding-right:8px}}
.sn-item{{display:flex;align-items:center;flex:none;animation-duration:.4s;animation-timing-function:cubic-bezier(.2,.9,.3,1.3);animation-fill-mode:both;animation-delay:calc(var(--i)*60ms)}}.sn-item.sa{{animation-name:snin}}.sn-item.sb{{animation-name:snin2}}
.sn-node{{display:flex;align-items:center;gap:6px;border:0;background:none;padding:3px 10px 3px 3px;border-radius:999px;font-family:inherit;font-weight:800;font-size:13px;color:#1B2340;cursor:pointer;transition:background .25s,box-shadow .25s,transform .2s;min-height:30px}}.sn-node:hover{{transform:translateY(-1px)}}
.sn-dot{{width:22px;height:22px;border-radius:50%;border:2px solid #1B2340;background:#fff;display:flex;align-items:center;justify-content:center;font-family:'Fredoka',sans-serif;font-weight:700;font-size:12px;transition:background .3s,transform .3s}}
.sn-node.cur{{background:#fff;box-shadow:inset 0 0 0 2px #1B2340}}.sn-node.cur .sn-dot{{background:var(--tone);transform:scale(1.12);animation:snpop .45s ease-out,snpulse 1.8s .45s ease-out infinite}}
.sn-node.dn .sn-dot{{background:#7ED9B5}}
.sn-line{{width:16px;height:3px;border-radius:2px;background:#E3DCC8;margin:0 1px;transition:background .5s}}.sn-line.dn{{background:#3FB982}}.sn-line.lst{{display:none}}
@keyframes snin{{from{{opacity:0;transform:translateX(-12px) scale(.8)}}to{{opacity:1;transform:none}}}}@keyframes snin2{{from{{opacity:0;transform:translateX(-12px) scale(.8)}}to{{opacity:1;transform:none}}}}
@keyframes snpulse{{0%{{box-shadow:0 0 0 0 color-mix(in srgb,var(--tone) 75%,transparent)}}100%{{box-shadow:0 0 0 9px transparent}}}}
@media (prefers-reduced-motion:reduce){{.sn-item,.sn-node.cur .sn-dot,.subwrap::before,.subwrap::after,.secflash{{animation:none!important}}}}
.subwrap{{position:relative;margin-top:14px}}.subwrap::before{{content:"";position:absolute;left:var(--stemx,40px);bottom:100%;width:3px;height:var(--stemh,8px);margin-left:-1.5px;background:#1B2340;border-radius:2px;transform-origin:top;pointer-events:none}}.subwrap::after{{content:"";position:absolute;left:var(--stemx,40px);bottom:100%;width:9px;height:9px;margin:0 0 -4px -4.5px;border-radius:50%;background:var(--tone);border:2px solid #1B2340;pointer-events:none}}
.subwrap.ka::before{{animation:stemgrow .45s ease-out}}.subwrap.kb::before{{animation:stemgrow2 .45s ease-out}}.subwrap.ka::after{{animation:stemdot .6s ease-out}}.subwrap.kb::after{{animation:stemdot2 .6s ease-out}}
@keyframes stemgrow{{from{{transform:scaleY(0)}}to{{transform:scaleY(1)}}}}@keyframes stemgrow2{{from{{transform:scaleY(0)}}to{{transform:scaleY(1)}}}}
@keyframes stemdot{{0%{{transform:translateY(calc(var(--stemh,8px) * -1)) scale(.4);opacity:0}}60%{{transform:none;opacity:1}}80%{{transform:scale(1.5)}}100%{{transform:none}}}}@keyframes stemdot2{{0%{{transform:translateY(calc(var(--stemh,8px) * -1)) scale(.4);opacity:0}}60%{{transform:none;opacity:1}}80%{{transform:scale(1.5)}}100%{{transform:none}}}}
@keyframes snpop{{0%{{transform:scale(.6)}}60%{{transform:scale(1.4)}}100%{{transform:scale(1.12)}}}}
@keyframes srchfl{{0%{{box-shadow:0 0 0 0 #FFC83D;background:#FFF1C2}}60%{{box-shadow:0 0 0 10px rgba(255,200,61,0);background:#FFF1C2}}100%{{box-shadow:0 0 0 0 rgba(255,200,61,0);background:transparent}}}}.srchflash{{animation:srchfl 2s ease-out;border-radius:12px}}
.newspulse{{animation:nwp 1.6s ease-in-out infinite}}@keyframes nwp{{0%{{box-shadow:0 0 0 0 rgba(255,200,61,.95);background:#FFF1C2}}70%{{box-shadow:0 0 0 12px rgba(255,200,61,0)}}100%{{box-shadow:0 0 0 0 rgba(255,200,61,0)}}}}@media (prefers-reduced-motion:reduce){{.newspulse{{animation:none;box-shadow:0 0 0 4px #FFC83D}}}}
@keyframes svp{{0%{{box-shadow:0 0 0 0 rgba(63,185,130,.85)}}70%{{box-shadow:0 0 0 11px rgba(63,185,130,0)}}100%{{box-shadow:0 0 0 0 rgba(63,185,130,0)}}}}
@media (prefers-reduced-motion:reduce){{.savepulse{{animation:none}}}}
@media (max-width:560px){{.tbname{{display:none}}}}
input[type=range]:disabled{{opacity:.45;cursor:not-allowed}}
[data-wiz][data-mode="retired"] .m-lever{{display:none!important}}
[data-wiz][data-mode="costs"] .rcol>*:not(.m-cost):not(.rstick){{display:none!important}}
.pane{{position:static}}.rstick{{position:sticky;top:138px;display:flex;flex-direction:column;gap:24px;max-height:calc(100vh - 150px);overflow-y:auto;padding:0 8px 8px 0;margin:0 -8px -8px 0}}
[data-wiz]:not([data-wiz="1"]) .pane,[data-wiz]:not([data-wiz="1"]) .rstick{{display:none!important}}
[data-wiz="1"][data-step="2"] .rcol,[data-wiz="1"][data-step="3"] .rcol,[data-wiz="1"][data-step="4"] .rcol,[data-wiz="1"][data-step="5"] .rcol,[data-wiz="1"][data-step="6"] .rcol{{align-self:stretch}}
[data-wiz="1"][data-step="5"] .lcol,[data-wiz="1"][data-step="6"] .lcol{{flex:2 1 560px!important}}
[data-wiz="1"][data-step="5"] .rcol,[data-wiz="1"][data-step="6"] .rcol{{flex:1 1 280px!important}}
@media (max-width:900px){{.pane{{position:static}}.rstick{{position:static;max-height:none;overflow:visible;padding:0;margin:0}}}}
[data-wiz]:not([data-mode="costs"]) .m-cost{{display:none!important}}
[data-wiz][data-mode="costs"] .m-quest,[data-wiz][data-mode="costs"] .hchips{{display:none!important}}
.rfreq{{display:flex;gap:3px;flex:1 1 100%}}.rfreq button{{min-height:44px;min-width:30px;padding:0 2px;border:2px solid #1B2340;border-radius:10px;font-weight:800;font-size:13px;color:#1B2340;cursor:pointer;font-family:'Nunito',sans-serif}}
@keyframes trsun{{0%,100%{{transform:scale(1)}}50%{{transform:scale(1.1)}}}}.tr-sun{{position:absolute;right:26px;top:18px;width:38px;height:38px;border-radius:50%;background:#FFC83D;border:2.5px solid #1B2340;box-shadow:0 0 0 7px rgba(255,200,61,.3);animation:trsun 3s ease-in-out infinite}}@media(prefers-reduced-motion:reduce){{.tr-sun{{animation:none!important}}}}
@keyframes trdrop{{0%{{transform:translateY(-160px) scale(.9,1.1);opacity:0}}55%{{transform:translateY(0) scale(1.14,.86);opacity:1}}72%{{transform:translateY(-16px) scale(.96,1.05)}}86%{{transform:translateY(0) scale(1.04,.96)}}100%{{transform:none}}}}@keyframes trbob{{0%,100%{{transform:translateY(0)}}50%{{transform:translateY(-4px)}}}}@keyframes trup{{from{{opacity:0;transform:translateY(14px)}}to{{opacity:1;transform:none}}}}@keyframes trblink{{0%,92%,100%{{transform:scaleY(1)}}95%{{transform:scaleY(.1)}}}}@keyframes trfloat{{0%,100%{{transform:translateY(0) rotate(0)}}50%{{transform:translateY(-12px) rotate(18deg)}}}}@keyframes trpopA{{0%{{transform:scale(.8)}}60%{{transform:scale(1.12)}}100%{{transform:scale(1)}}}}@keyframes trpopB{{0%{{transform:scale(.8)}}60%{{transform:scale(1.12)}}100%{{transform:scale(1)}}}}@keyframes trspA{{0%{{opacity:1;transform:translate(0,0) scale(1)}}100%{{opacity:0;transform:translate(var(--dx),var(--dy)) scale(.3)}}}}@keyframes trspB{{0%{{opacity:1;transform:translate(0,0) scale(1)}}100%{{opacity:0;transform:translate(var(--dx),var(--dy)) scale(.3)}}}}@keyframes trwalk{{from{{left:2%}}}}@keyframes trcloud{{from{{transform:translateX(-120px)}}to{{transform:translateX(640px)}}}}@keyframes trtick{{0%,16%{{transform:translateY(0)}}20%,36%{{transform:translateY(-1.35em)}}40%,56%{{transform:translateY(-2.7em)}}60%,76%{{transform:translateY(-4.05em)}}80%,100%{{transform:translateY(-5.4em)}}}}@keyframes trshack{{0%,30%{{transform:translateY(-14px)}}55%,100%{{transform:translateY(0)}}}}@keyframes trchk{{0%,55%{{transform:scale(0)}}80%{{transform:scale(1.25)}}100%{{transform:scale(1)}}}}
.tr-drop{{animation:trdrop 1s cubic-bezier(.3,.7,.4,1) both}}.tr-bob{{animation:trbob 2.2s ease-in-out infinite}}.tr-eye{{transform-box:fill-box;transform-origin:center;animation:trblink 4.5s infinite}}.tr-w{{display:inline-block;opacity:0;animation:trup .6s ease-out forwards}}.tr-fade{{opacity:0;animation:trup .7s ease-out forwards}}.tr-shadow{{position:absolute;bottom:-6px;left:50%;width:100px;height:12px;margin-left:-50px;border-radius:50%;background:rgba(27,35,64,.18)}}.tr-coin{{position:absolute;width:22px;height:22px;border-radius:50%;background:#FFC83D;border:2.5px solid #1B2340;animation:trfloat 3.4s ease-in-out infinite}}.tr-cloud{{position:absolute;left:0;width:64px;height:22px;border-radius:20px;background:#fff;opacity:.9;animation:trcloud 40s linear infinite}}.tr-umb{{position:absolute;bottom:14px;width:54px;height:64px;margin-left:-27px;transition:left 1.1s cubic-bezier(.34,1.3,.5,1)}}.tr-walker{{position:absolute;bottom:14px;width:46px;height:54px;margin-left:-23px;transition:left 1.1s cubic-bezier(.34,1.3,.5,1);animation:trwalk 1.6s cubic-bezier(.4,.1,.3,1) both}}.tr-sp{{position:absolute;left:50%;top:0;width:9px;height:9px;margin-left:-4px;border-radius:50%;background:#FFC83D;border:2px solid #1B2340;opacity:0}}.trsA .tr-sp{{animation:trspA .9s ease-out .9s}}.trsB .tr-sp{{animation:trspB .9s ease-out .9s}}.tr-popA{{animation:trpopA .5s ease-out}}.tr-popB{{animation:trpopB .5s ease-out}}.tr-tier{{width:92px;height:92px;border:2px solid #1B2340;border-radius:50%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;color:#1B2340;cursor:pointer;transition:transform .25s cubic-bezier(.34,1.56,.5,1),box-shadow .25s;padding:0}}.tr-tick{{display:inline-block;height:1.35em;overflow:hidden;vertical-align:bottom;text-align:left}}.tr-tickin{{display:flex;flex-direction:column;animation:trtick 10s ease-in-out infinite}}.tr-tickin>span{{height:1.35em;line-height:1.35em;white-space:nowrap;font-weight:600;color:#C2410C}}.tr-shackle{{animation:trshack 1.4s ease-out both}}.tr-tick2{{transform-box:fill-box;transform-origin:center;animation:trchk 1.4s ease-out both}}@media(prefers-reduced-motion:reduce){{.tr-drop,.tr-bob,.tr-eye,.tr-w,.tr-fade,.tr-coin,.tr-cloud,.tr-walker,.tr-tickin,.tr-shackle,.tr-tick2,.tr-popA,.tr-popB,.trsA .tr-sp,.trsB .tr-sp{{animation:none!important}}.tr-w,.tr-fade{{opacity:1}}.tr-umb,.tr-walker,.tr-tier{{transition:none}}}}
@keyframes sucf{{0%{{transform:translateY(-30px) rotate(0);opacity:0}}12%{{opacity:1}}100%{{transform:translateY(230px) rotate(var(--r));opacity:0}}}}@keyframes suin{{from{{opacity:0;transform:translateX(18px)}}to{{opacity:1;transform:none}}}}@keyframes subA{{0%{{transform:scale(.85);opacity:0}}70%{{transform:scale(1.04)}}100%{{transform:scale(1);opacity:1}}}}@keyframes subB{{0%{{transform:scale(.85);opacity:0}}70%{{transform:scale(1.04)}}100%{{transform:scale(1);opacity:1}}}}
.su-trail{{position:relative;flex:1;max-width:300px;height:34px;display:flex;align-items:center;justify-content:space-between;padding:0 14px;box-sizing:border-box}}.su-line{{position:absolute;left:14px;right:14px;top:50%;margin-top:-2px;height:4px;border-radius:4px;background:#E4E6F2}}.su-dot{{position:relative;width:12px;height:12px;border-radius:50%;border:2px solid #1B2340;box-sizing:border-box;transition:background .3s}}.su-egg{{position:absolute;top:-2px;width:24px;height:28px;margin-left:-12px;transition:left .6s cubic-bezier(.34,1.4,.5,1);pointer-events:none}}.su-egg{{left:calc(14px + (100% - 28px) * var(--p) / 100)}}
.su-page{{animation:suin .4s ease-out}}.su-bubble{{position:relative;flex:1;background:#FFF1C9;border:2px solid #1B2340;border-radius:16px;padding:10px 14px;font-family:'Fredoka',sans-serif;font-size:20px;font-weight:500;line-height:1.25;color:#1B2340}}.su-bubble:before{{content:'';position:absolute;left:-8px;bottom:14px;width:12px;height:12px;background:#FFF1C9;border-left:2px solid #1B2340;border-bottom:2px solid #1B2340;transform:rotate(45deg)}}.su-popA{{animation:subA .35s ease-out}}.su-popB{{animation:subB .35s ease-out}}.su-conf{{position:absolute;top:0;width:9px;height:14px;border-radius:2px;border:2px solid #1B2340;box-sizing:border-box;opacity:0;animation:sucf 2.2s ease-in .2s infinite}}@media(prefers-reduced-motion:reduce){{.su-page,.su-popA,.su-popB,.su-conf{{animation:none!important}}.su-egg{{transition:none}}}}
@keyframes suwig{{0%{{transform:rotate(0) scale(1)}}25%{{transform:rotate(-14deg) scale(1.2)}}55%{{transform:rotate(10deg) scale(1.15)}}100%{{transform:rotate(0) scale(1)}}}}.su-card{{transition:transform .2s cubic-bezier(.34,1.56,.5,1),box-shadow .2s}}.su-card:hover{{transform:translateY(-2px)}}.su-card:active{{transform:scale(.97)}}.su-sel{{transform:translateY(-3px);box-shadow:0 4px 0 #1B2340}}.su-sel:hover{{transform:translateY(-3px)}}.su-ico{{flex:none;width:40px;height:40px;border-radius:50%;border:2px solid #1B2340;display:flex;align-items:center;justify-content:center;box-sizing:border-box}}.su-sel .su-ico{{animation:suwig .6s ease-out;background:#fff!important}}@media(prefers-reduced-motion:reduce){{.su-sel .su-ico{{animation:none!important}}.su-card{{transition:none}}}}
.fslot{{position:relative;display:inline-flex;min-width:38px;height:36px;vertical-align:middle}}@media(hover:hover){{.fchip:not([aria-pressed=true]):hover,.fchip:not([aria-pressed=true]):focus-visible{{position:absolute;left:0;top:0;z-index:5}}}}.fchip{{height:36px;min-width:36px;border:2px solid #1B2340;border-radius:999px;background:var(--pc,#fff);display:inline-flex;align-items:center;padding:0 7px;font-family:'Nunito',sans-serif;font-weight:800;font-size:12.5px;color:#1B2340;cursor:pointer;overflow:hidden;white-space:nowrap;transition:padding .25s,box-shadow .2s,transform .15s;touch-action:manipulation;-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}}.fchip .fi{{flex:none;width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}}.fchip .lb{{max-width:0;opacity:0;overflow:hidden;transition:max-width .3s cubic-bezier(.4,.1,.2,1),opacity .2s,margin .3s}}.fchip:hover .lb,.fchip:focus-visible .lb,.fchip[aria-pressed=true] .lb{{max-width:190px;opacity:1;margin:0 4px 0 7px}}.fchip small{{font-weight:700;opacity:.85}}.fchip[aria-pressed=true]{{background:var(--sc);color:var(--fg);box-shadow:0 3px 0 #1B2340;transform:translateY(-2px)}}.fchip[aria-pressed=true] small{{display:none}}.fchip:active{{transform:scale(.96)}}@media(hover:none){{.fchip .lb{{max-width:190px;opacity:1;margin:0 2px 0 4px;font-size:12px}}.fchip small{{display:none}}.fchip{{padding:0 8px;gap:0}}.fchip .fi{{width:17px;height:17px}}.fgrp{{flex-wrap:nowrap!important;gap:4px!important}}.fgrp .flagl{{display:none}}.fslot{{min-width:0}}}}.sa-off .fslot{{min-width:0}}.sa-off .fchip:hover,.sa-off .fchip:focus-visible{{position:relative!important}}.sa-off .fchip{{padding:0 12px;background:#fff}}.sa-off .fchip .fi{{display:none}}.sa-off .fchip .lb{{max-width:none;opacity:1;margin:0}}.sa-off .fchip small{{display:none}}.sa-off .fchip[aria-pressed=true]{{background:var(--sc)}}.sa-off #sbub{{display:none}}
.sbub{{position:fixed;z-index:400;max-width:270px;background:#FFF1C9;border:2px solid #1B2340;border-radius:14px;padding:8px 12px 9px 48px;box-shadow:3px 3px 0 #1B2340;pointer-events:none;opacity:0;transform:translateY(6px) scale(.95);transition:opacity .18s,transform .22s cubic-bezier(.34,1.56,.5,1);left:0;top:0;font-family:'Nunito',sans-serif;color:#1B2340}}.sbub.on{{opacity:1;transform:none}}.sbub .sav{{position:absolute;left:8px;top:8px;width:30px;height:35px}}.sbub b{{font-family:'Fredoka',sans-serif;font-weight:600;font-size:16px;display:block;line-height:1.2}}.sbub span{{font-size:13.5px;font-weight:700;color:#3A4266;display:block;line-height:1.35}}.sbub:after{{content:'';position:absolute;left:var(--tx,50%);bottom:-8px;width:12px;height:12px;margin-left:-6px;background:#FFF1C9;border-right:2px solid #1B2340;border-bottom:2px solid #1B2340;transform:rotate(45deg)}}.sbub.below:after{{bottom:auto;top:-8px;transform:rotate(225deg)}}@media(prefers-reduced-motion:reduce){{.fchip,.fchip .lb,.sbub{{transition:none}}}}
@media(prefers-reduced-motion:reduce){{.afl-coin{{display:none}}}}.adesc{{min-height:62px;field-sizing:content}}@media(max-width:560px){{.adesc{{min-height:104px}}}}.rfreq{{gap:6px}}.cmpH,.cmpCs{{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;align-items:stretch}}.cmpR{{display:flex;flex-direction:column;gap:3px;padding:4px 0;border-top:1px solid #EFE8D4}}.cmpL{{font-size:12px;font-weight:800;letter-spacing:.5px;color:#5A6385}}.cmpC{{display:flex;flex-direction:column;gap:1px;border:0;background:#F6F1E3;border-radius:10px;padding:5px 9px;min-width:0;overflow-wrap:anywhere}}.cmpV{{font-family:'Fredoka',sans-serif;font-weight:600;font-size:16px;line-height:1.15}}.cmpD{{font-size:11px;font-weight:800;line-height:1.2;min-height:13px}}@media(min-width:860px){{.cmpR{{flex-direction:row;align-items:center;gap:8px}}.cmpL{{flex:0 0 190px;font-size:13px}}.cmpCs{{flex:1 1 auto}}.cmpV{{font-size:18px}}.cmpHW{{margin-left:198px}}}}.rsel{{position:relative;display:block;height:44px;flex:none}}.rsel.rf{{width:96px}}.rsel.ra{{width:130px}}.rselv{{display:flex;align-items:center;justify-content:space-between;gap:4px;height:44px;box-sizing:border-box;border:2px solid #1B2340;border-radius:10px;padding:0 8px;font-weight:800;font-size:13px;color:#1B2340;white-space:nowrap;overflow:hidden;font-family:'Nunito',sans-serif}}.rselv>span:first-child{{overflow:hidden;text-overflow:ellipsis}}.rsel select{{position:absolute;left:0;top:0;width:100%;height:100%;opacity:0;cursor:pointer;font-size:16px;border:0}}@media (max-width:620px){{.rfreq .rsel{{flex:1 1 0;width:auto!important}}}}
@media (max-width:560px){{[data-wiz]{{padding:14px 12px 40px!important}}}}
a{{color:#1B2340}}a:hover{{color:#B3361F}}
button:focus-visible,input:focus-visible,textarea:focus-visible{{outline:3px solid #1B2340;outline-offset:2px}}
</style>
</head>
<body>
<div id="app"></div>
<noscript>This planner needs JavaScript to run. Nothing is sent anywhere: your plan stays in your browser.</noscript>
<script type="text/x-template" id="tpl">
{tpl}
</script>
<script>
{runtime}
</script>
<script>
var DCLogic = window.RetirePlus.DCLogic;
{plan}
window.RetirePlus.start(Component);
</script>
{newver}
</body>
</html>
'''
(root / 'index.html').write_text(html)
(root / 'build.txt').write_text(stamp)
print('built index.html', len(html), 'bytes')
