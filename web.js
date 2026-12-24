import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, collection, onSnapshot, getDoc, setDoc, deleteDoc, writeBatch, query, where, updateDoc, serverTimestamp, Timestamp, getCountFromServer } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* 혁신지원사업 집행 현황판 — 웹 현황판.
   팀 암호로 여는 저장 공간에 문서를 한 건씩 저장한다. 캡처·PDF는 중계 서버를 거쳐 Claude가 읽는다.
   Claude 현황판과는 전송 파일로 서로 맞춰 본다(화면의 「Claude 자료 맞춰 보기」·「Claude 현황판으로 보내기」).
   이 저장소에는 화면 코드만 있다. 프로그램 목록과 등록 문서는 저장 공간에만, API 키는 중계 서버에만 있다. */

/* Firebase 웹 설정값: 사이트 코드에 공개로 들어가는 식별 정보다. 접근 제한은 Firestore 보안 규칙이 맡는다.
   검토노트와 같은 프로젝트를 쓰고, 저장 공간은 팀 암호에서 만든 값으로 따로 나뉜다. */
const CFG = {
  apiKey: "AIzaSyBT-sJQI5HzPQUTqQe2E04A3dup10B3CMI",
  authDomain: "review-note-ce4bc.firebaseapp.com",
  projectId: "review-note-ce4bc",
  storageBucket: "review-note-ce4bc.firebasestorage.app",
  messagingSenderId: "1044717602590",
  appId: "1:1044717602590:web:454950ca6b471f77252b0f"
};

const KEY = "jiphaeng-board";
const SALT = "jiphaeng-board|";          // 검토노트와 같은 암호를 넣어도 다른 공간이 된다. 중계 서버도 같은 값을 쓴다.
const MIN_PASS = 4;
const MODEL = "claude-sonnet-5-5";       // 문서 읽기에 쓰는 Claude 모델
const COLLS = ["docs", "deleted", "memos"];       // 현황판 화면이 쓰는 저장 칸

const $ = id => document.getElementById(id);
const root = document.documentElement;
const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
const lsSet = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 저장 못 해도 계속 쓴다 */ } };
const clone = v => JSON.parse(JSON.stringify(v));
const won = n => Number(n || 0).toLocaleString("ko-KR");
const pad = n => String(n).padStart(2, "0");
function when(iso) {
  const d = new Date(iso);
  if (isNaN(d)) return "";
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const newId = () => "w" + Date.now().toString(36) + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join("");
/* 저장이 서버에 닿았는지 지켜본다. 인터넷이 끊기면 Firebase는 저장을 쥐고 있다가 다시 연결될 때 보내므로,
   오래 기다리게 하지 않고 '밀린 저장'으로 알린다. 그동안 창을 닫으면 다른 사람은 볼 수 없으므로 닫기 전에 묻는다. */
let sending = 0, late = 0, newVer = "", verHidden = false;
async function sent(job) {
  sending++;
  let isLate = false, over = false, timer = 0;
  const p = job.then(() => { over = true; }, e => { over = true; throw e; });
  p.catch(e => { if (isLate) { console.error("[현황판] 밀린 저장 실패", e); note("밀려 있던 저장 가운데 서버가 받지 않은 것이 있습니다. 방금 넣은 내용을 확인해 주세요."); return true; } })
    .then(bad => { sending--; if (isLate) { late--; if (!late && !bad) note("밀려 있던 저장을 모두 마쳤습니다."); } renderNet(); });
  const wait = new Promise(done => { timer = setTimeout(done, late || navigator.onLine === false ? 300 : 7000); });
  await Promise.race([p, wait]);
  clearTimeout(timer);
  if (!over) { isLate = true; late++; renderNet(); }
}
function renderNet() {
  const el = $("wNet");
  if (!el) return;
  const off = navigator.onLine === false, c = clash[0];
  const back = outOk ? " 창을 닫아도 이 컴퓨터에서 다시 열면 저장됩니다." : " 이 창을 닫지 마세요.";
  let text = "", warn = true, acts = "";
  if (!started) text = "";
  else if (late) text = `인터넷 연결이 고르지 않아 ${late}건이 아직 저장되지 않았습니다. 연결되면 저절로 저장됩니다.${back}`;
  else if (c) {
    text = `지난번에 ${c.data ? "저장하지 못한" : "지우려던"} 문서를 그 사이 다른 사람이 ${c.cur ? "고쳤습니다" : "지웠습니다"}: ${String((c.data || c.cur || {}).title || "제목 없는 문서").slice(0, 60)}`;
    acts = `<button type="button" class="btn sm primary" data-clash="mine">${c.data ? "내가 고친 것으로" : "그래도 지우기"}</button><button type="button" class="btn sm" data-clash="theirs">지금 것 그대로</button>`;
  } else if (waiting.length && (off || slow)) text = `저장소에 연결되지 않았습니다. 지난번에 저장하지 못한 ${waiting.length}건은 연결되면 저장합니다.`;
  else if (off || slow) text = `${off ? "인터넷이 끊겼습니다." : "저장소에 연결되지 않았습니다."} 지금 보이는 자료는 ${seenAt ? when(seenAt) + "에" : "마지막으로"} 받은 것입니다.`;
  else if (newVer && !verHidden) {
    text = "현황판이 새로 고쳐졌습니다. 새로고침하면 바뀐 화면을 씁니다."; warn = false;
    acts = '<button type="button" class="btn sm primary" id="wReload">새로고침</button><button type="button" class="btn sm ghost" id="wLater">나중에</button>';
  }
  if ((el.dataset.t || "") === text) return;
  el.dataset.t = text;
  el.hidden = !text;
  el.classList.toggle("warn", warn);
  el.innerHTML = text ? "<span></span>" + acts : "";
  if (text) el.firstChild.textContent = text;
}
/* 저장소와 이어져 있는지. 잠깐 끊긴 것은 알리지 않고 8초가 지나면 알린다. */
let linked = false, slow = false, seenAt = 0, linkTimer = 0;
function setLink(on) {
  if (on || linked) seenAt = Date.now();
  linked = on;
  if (on) { clearTimeout(linkTimer); linkTimer = 0; slow = false; outSend(); }
  else if (!linkTimer) linkTimer = setTimeout(() => { slow = true; renderNet(); }, 8000);
  renderNet();
}
/* 새 버전 확인: 10분마다, 그리고 이 창으로 돌아올 때(2분에 한 번까지) */
const MYV = (import.meta.url.match(/[?&]v=([0-9a-f]+)/) || [])[1] || "";
let verAt = Date.now();
async function checkVersion() {
  if (!MYV || newVer || document.visibilityState !== "visible" || navigator.onLine === false || Date.now() - verAt < 12e4) return;
  verAt = Date.now();
  try {
    const r = await fetch(location.pathname + "?t=" + verAt, { cache: "no-store" });
    const v = r.ok ? (((await r.text()).match(/web\.js\?v=([0-9a-f]+)/) || [])[1] || "") : "";
    if (v && v !== MYV) { newVer = v; renderNet(); }
  } catch (e) { /* 다음에 다시 본다 */ }
}
const denied = e => !!e && (e.code === "permission-denied" || e.code === "unauthenticated");

let db = null;
let room = "";
let started = false;
let passCode = "";
const unsubs = [];
const live = { docs: null, deleted: null, memos: null };      // 저장 칸별 최근 내용(Map id → data)
const cbs = { docs: [], deleted: [], memos: [] };            // 현황판 화면이 걸어 둔 받기 함수
let programs = null;                              // null: 아직 못 읽음
let programsAt = "";
let config = {};
let configLoaded = false;
let migrating = false;
let loadTimer = 0;

/* ---------- 화면 조각 ---------- */
function build() {
  const boot = $("wBoot");
  if (boot) boot.remove();

  const gate = document.createElement("section");
  gate.className = "wgate"; gate.id = "wGate"; gate.hidden = true;
  gate.innerHTML = `<div class="wgate-card">
    <div class="wgate-brand"><h1>혁신지원사업 집행 현황판</h1></div>
    <p>팀 암호를 넣으면 현황판이 열립니다. 이 기기에서는 한 번만 넣으면 됩니다.</p>
    <form id="wPassForm" class="wgate-form" autocomplete="off">
      <label for="wPass">팀 암호</label>
      <div class="wgate-row"><input class="in" id="wPass" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"><button type="submit" class="btn primary" id="wPassBtn">들어가기</button></div>
      <label class="wgate-show"><input type="checkbox" id="wShow"> 암호 보기</label>
    </form>
    <p class="msg crit" id="wErr" role="alert" hidden></p>
    <div class="wgate-new" id="wNew" hidden>
      <p>이 암호로 연 현황판이 아직 없습니다. 암호를 잘못 넣었다면 다시 입력해 주세요. 처음 여는 것이라면 이 암호로 새 현황판을 시작할 수 있습니다.</p>
      <div class="wgate-acts"><button type="button" class="btn primary" id="wStart">이 암호로 새 현황판 시작</button><button type="button" class="btn" id="wRetry">다시 입력</button></div>
    </div>
    <p class="hint">팀 암호를 아는 사람은 누구나 현황판을 보고 문서를 등록·수정·삭제할 수 있습니다.</p>
  </div>`;
  document.body.insertBefore(gate, document.body.firstChild);

  const load = document.createElement("section");
  load.className = "wload"; load.id = "wLoad"; load.hidden = true;
  load.innerHTML = `<p id="wLoadText" role="status">현황판을 불러오는 중입니다.</p><button type="button" class="btn" id="wLoadLeave" hidden>팀 암호 다시 넣기</button>`;
  document.body.insertBefore(load, document.body.firstChild);

  const net = document.createElement("div");
  net.className = "net"; net.id = "wNet"; net.hidden = true; net.setAttribute("role", "status");
  document.body.append(net);
  net.addEventListener("click", e => {
    if (e.target.id === "wReload") location.replace(location.pathname + "?r=" + newVer + location.hash);
    if (e.target.id === "wLater") { verHidden = true; renderNet(); }
    if (e.target.dataset.clash) clashEnd(e.target.dataset.clash === "mine");
  });
  for (const t of ["online", "offline"]) window.addEventListener(t, renderNet);
  window.addEventListener("beforeunload", e => { if (sending) { e.preventDefault(); e.returnValue = ""; } });
  document.addEventListener("visibilitychange", checkVersion);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && started && live.docs && Date.now() - checkedAt > 108e5) countCheck(); });
  setInterval(checkVersion, 6e5);

  const panel = document.createElement("section");
  panel.className = "wpanel"; panel.id = "wPanel"; panel.setAttribute("aria-label", "웹 현황판 상태");
  panel.innerHTML = `<div class="wp-bar">
      <div class="wp-text"><strong id="wpTitle"></strong><span id="wpHelp"></span></div>
    </div>
    <p class="msg crit" id="wpErr" role="alert" hidden></p>
    <div class="wp-set" id="wpSetBox" hidden>
      <h3>자동 읽기 설정</h3>
      <p>캡처·PDF를 Claude가 읽게 하려면 중계 서버 주소를 넣습니다. 주소는 이 팀 암호로 여는 모든 기기에 함께 적용됩니다. API 키는 중계 서버에만 두고 여기에는 넣지 않습니다.</p>
      <label for="wpRelay">중계 서버 주소</label>
      <div class="wgate-row"><input class="in" id="wpRelay" type="url" placeholder="https://jiphaeng-reader.○○○.workers.dev" autocomplete="off" spellcheck="false"><button type="button" class="btn" id="wpTest">연결 시험</button><button type="button" class="btn primary" id="wpSave">저장</button></div>
      <p class="wp-res" id="wpRes" role="status"></p>
      <div class="wgate-acts"><button type="button" class="btn sm" id="wpClose">닫기</button></div>
      <p class="hint">주소를 비우고 저장하면 자동 읽기가 꺼집니다. 그때는 캡처·PDF를 띄워 두고 직접 입력합니다.</p>
    </div>`;
  // 자주 쓰지 않는 단추는 오른쪽 위 메뉴에 둔다. 위쪽 띠는 처음 여는 때·오류·읽기 설정에서만 보인다(web.css).
  document.querySelector(".mast-side").insertAdjacentHTML("beforeend", `<button type="button" class="btn" id="wpSet" aria-expanded="false">읽기 설정<span class="wp-read" id="wpRead"></span></button><button type="button" class="btn" id="wpLeave">이 기기에서 나가기</button>`);
  const cap = $("capMain") || $("capture");
  cap.parentNode.insertBefore(panel, cap);

  $("wPassForm").addEventListener("submit", e => { e.preventDefault(); if (!$("wPassBtn").disabled && $("wNew").hidden) tryPass($("wPass").value.trim()); });
  $("wShow").addEventListener("change", e => { $("wPass").type = e.target.checked ? "text" : "password"; });
  $("wStart").addEventListener("click", startTeam);
  $("wRetry").addEventListener("click", () => { passCode = ""; gateState(false, "", false); $("wPass").value = ""; $("wPass").focus(); });
  $("wLoadLeave").addEventListener("click", leave);
  $("wpLeave").addEventListener("click", leave);
  $("wpSet").addEventListener("click", () => {
    const box = $("wpSetBox"), open = box.hidden;
    box.hidden = !open; $("wpSet").setAttribute("aria-expanded", String(open));
    if (open) { window.scrollTo(0, 0); $("wpRelay").value = config.relayUrl || ""; $("wpRes").textContent = ""; $("wpRelay").focus(); }
  });
  $("wpClose").addEventListener("click", () => $("wpSet").click());
  $("wpTest").addEventListener("click", () => testRelay(cleanUrl($("wpRelay").value)));
  $("wpSave").addEventListener("click", saveRelay);
}
function mode(m) {
  root.classList.toggle("web-gate", m === "gate");
  root.classList.toggle("web-load", m === "load");
  $("wGate").hidden = m !== "gate";
  $("wLoad").hidden = m !== "load";
}
function note(text) { if (window.__boardApp) window.__boardApp.toast(text); }

/* ---------- 팀 암호 ---------- */
/* 암호 자체는 저장하지 않고, 암호에서 만든 값(팀 코드)만 이 기기에 둔다. 중계 서버도 같은 방법으로 팀 코드를 확인한다. */
async function keyOf(pass) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SALT + pass.normalize("NFKC")));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
}
function gateState(isBusy, err, ask) {
  $("wPassBtn").disabled = isBusy; $("wPass").disabled = isBusy || ask;
  $("wPassBtn").textContent = isBusy ? "확인 중" : "들어가기";
  $("wErr").textContent = err || ""; $("wErr").hidden = !err;
  $("wNew").hidden = !ask;
  $("wStart").disabled = isBusy; $("wRetry").disabled = isBusy;
}
async function tryPass(pass) {
  if (pass.length < MIN_PASS) { gateState(false, `팀 암호는 ${MIN_PASS}자 이상입니다. 다시 확인해 주세요.`, false); $("wPass").focus(); return; }
  gateState(true, "", false);
  try {
    const code = await keyOf(pass);
    const snap = await getDoc(doc(db, "rooms", code, "meta", "info"));
    if (snap.exists()) { gateState(false, "", false); join(code); }
    else { passCode = code; gateState(false, "", true); }
  } catch (e) {
    console.error("[현황판] 암호 확인 실패", e);
    gateState(false, "현황판에 연결하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.", false);
  }
}
async function startTeam() {
  if (!passCode) return;
  gateState(true, "", true);
  try {
    await setDoc(doc(db, "rooms", passCode, "meta", "info"), { created: Date.now() });
    const c = passCode;
    gateState(false, "", false);
    join(c);
  } catch (e) {
    console.error("[현황판] 새 현황판 시작 실패", e);
    gateState(false, denied(e) ? "저장 공간에 쓸 권한이 없어 새 현황판을 시작하지 못했습니다. 사이트를 만든 사람에게 알려 주세요." : "새 현황판을 시작하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.", true);
  }
}
function join(code) { passCode = ""; $("wPass").value = ""; lsSet(KEY + "-team", code); enter(code); }
let leaveArm = 0;
async function leave() {
  const n = sending + waiting.length + clash.length;
  if (n && Date.now() - leaveArm > 8000) { leaveArm = Date.now(); note(`아직 저장되지 않은 ${n}건이 있습니다. 한 번 더 누르면 버리고 나갑니다.`); return; }
  left = true; lsSet(KEY + "-team", null);
  window.__leaving = true; try { sessionStorage.removeItem("jiphaeng-seen"); } catch (e) { /* 남아 있어도 문서 내용은 없다 */ }
  await Promise.all([cacheClear(), Promise.race([outDo("readwrite", s => s.clear()), new Promise(r => setTimeout(r, 1500))])]);
  sending = 0;
  location.reload();
}

/* ---------- 저장 공간 ---------- */
const ref = (coll, id) => doc(db, "rooms", room, coll, id);
async function enter(code) {
  room = code;
  mode("load");
  setLink(false);
  const kept = await cacheLoad();
  await outLoad();
  if (kept) maybeStart();
  $("wLoadText").textContent = "현황판을 불러오는 중입니다.";
  $("wLoadLeave").hidden = true;
  clearTimeout(loadTimer);
  if (!started) loadTimer = setTimeout(() => { if (!started) loadFail("아직 불러오지 못했습니다. 인터넷 연결을 확인해 주세요. 연결되면 바로 열립니다."); }, 12000);
  const fail = what => err => {
    console.error("[현황판] " + what + " 읽기 실패", err);
    loadFail(denied(err) ? "이 현황판의 자료를 읽을 권한이 없습니다. 사이트를 만든 사람에게 알려 주세요." : "현황판 자료를 읽지 못했습니다. 인터넷 연결을 확인하고 새로 고쳐 주세요.");
  };
  unsubs.push(onSnapshot(ref("meta", "programs"), snap => {
    if (!snap.exists() && snap.metadata && snap.metadata.fromCache) return;      // 연결 전의 "없음"은 믿지 않는다
    reads++;
    const was = programsAt;
    const d = snap.exists() ? snap.data() : null;
    let list = [];
    if (d && typeof d.json === "string") { try { list = JSON.parse(d.json); } catch (e) { list = []; } }
    programs = Array.isArray(list) ? list : [];
    programsAt = d ? String(d.updatedAt || "") : "";
    cacheSoon();
    if (started) { if (!was || was !== programsAt) window.__boardApp.setPrograms(clone(programs)); renderPanel(); } else maybeStart();
  }, fail("프로그램 목록")));
  unsubs.push(onSnapshot(ref("meta", "config"), snap => {
    if (!snap.exists() && snap.metadata && snap.metadata.fromCache) return;
    reads++;
    const before = config.relayUrl || "";
    config = snap.exists() ? (snap.data() || {}) : {};
    configLoaded = true;
    if (started) { renderPanel(); if ((config.relayUrl || "") !== before) window.__boardApp.refreshReading(); } else maybeStart();
  }, fail("설정")));
  for (const c of COLLS) if (c !== "docs") {
    unsubs.push(onSnapshot(collection(db, "rooms", room, c), snap => {
      const old = !!(snap.metadata && snap.metadata.fromCache);
      if (old && !snap.docs.length && live[c]) return;      // 연결 전에 오는 빈 답은 넘긴다
      if (!old) reads += snap.docChanges().filter(x => x.type !== "removed").length;
      const m = new Map();
      for (const d of snap.docs) m.set(d.id, plain(d.data()));
      live[c] = m;
      if (c === "deleted") dropDeleted(snap.docs);
      push(c, old);
      cacheSoon();
      if (started) renderPanel(); else maybeStart();
    }, () => { live[c] = live[c] || new Map(); maybeStart(); }));
  }
  if (live.docs) { listenDocs(true); if (Date.now() - fullAt > FULL_EVERY) readAll(); }
  else readAll(fail("등록 문서"));
}

/* ---------- 바뀐 문서만 받기 ----------
   열 때마다 문서를 모두 읽으면 저장 공간의 하루 읽기 한도를 금방 쓴다. 그래서 받은 문서를 이 기기에 두고,
   다음부터는 마지막으로 받은 뒤에 바뀐 것(syncAt)과 지워진 것(deleted)만 받는다.
   서버의 문서 수와 견주어 다르거나 이레가 지나면 한 번 모두 다시 읽는다.
   다른 프로그램이 이 저장 공간에 문서를 직접 쓸 때도 syncAt에 서버 시각을 넣어야 바로 보인다. */
const STAMP = "syncAt", FIRST = Date.UTC(2026, 0, 1), FULL_EVERY = 7 * 864e5, CACHE_V = 1;
let stamps = new Map(), cursor = 0, fullAt = 0, checkedAt = 0, reads = 0, left = false, docsUnsub = null, fullUnsub = null, cacheTimer = 0;
const busy = new Map();                                    // 아직 서버에 닿지 않은 이 기기의 저장
const plain = d => { const o = Object.assign({}, d); delete o[STAMP]; return o; };
const msOf = d => (d && d[STAMP] && d[STAMP].toMillis ? d[STAMP].toMillis() : 0);
const docsRef = () => collection(db, "rooms", room, "docs");
const same = (a, b) => { const f = v => JSON.stringify(v, (k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.keys(x).sort().reduce((o, i) => { o[i] = x[i]; return o; }, {}) : x)); return f(a) === f(b); };
function docsMoved(old) { push("docs", !!old); cacheSoon(); if (started) renderPanel(); else maybeStart(); }
function take(id, raw) {
  const ms = msOf(raw), wait = busy.get(id);
  if (wait) { if (ms) wait.raw = raw; return false; }      // 서버 답을 확인한 뒤에 넣는다
  const d = plain(raw), changed = !live.docs.has(id) || !same(live.docs.get(id), d);
  live.docs.set(id, d);
  stamps.set(id, ms);
  return changed;
}
function moveCursor() {
  let top = 0;
  for (const [id, ms] of stamps) if (!busy.has(id) && ms > top) top = ms;
  // 방금 저장된 것과 같은 때에 저장된 다른 문서를 놓치지 않게, 얼마 지나지 않았으면 2초 앞에서부터 다시 받는다
  if (top) cursor = Math.max(cursor, Date.now() - top > 6e5 ? top : top - 2000);
}
function listenDocs(check) {
  if (docsUnsub) docsUnsub();
  let first = true;
  docsUnsub = onSnapshot(query(docsRef(), where(STAMP, ">", Timestamp.fromMillis(cursor))), { includeMetadataChanges: true }, snap => {
    const old = !!(snap.metadata && snap.metadata.fromCache);
    let moved = false;
    for (const ch of snap.docChanges()) {
      if (ch.type === "removed") { if (!busy.has(ch.doc.id)) lookAgain(ch.doc.id); continue; }
      if (!old) reads++;
      moved = take(ch.doc.id, ch.doc.data()) || moved;
    }
    setLink(!old);
    if (old) { if (moved) docsMoved(true); return; }
    moveCursor();
    if (moved || first) docsMoved(false); else cacheSoon();
    if (first && check) countCheck();
    first = false;
  }, err => {
    console.error("[현황판] 바뀐 문서 받기 실패", err);
    if (started) loadFail("바뀐 문서를 받지 못했습니다. 지금 보이는 자료는 마지막으로 받은 것입니다. 새로 고침해 주세요.");
  });
}
// 목록에서 빠진 문서: 지워졌는지, 시각 없이 저장된 것인지 그 문서만 다시 읽어 본다
async function lookAgain(id) {
  try {
    const d = await getDoc(ref("docs", id));
    reads++;
    if (busy.has(id)) return;
    if (!d.exists()) { stamps.delete(id); if (live.docs.delete(id)) docsMoved(false); return; }
    if (take(id, d.data())) docsMoved(false);
    if (!msOf(d.data())) await updateDoc(ref("docs", id), { [STAMP]: serverTimestamp() });
  } catch (e) { console.error("[현황판] 문서 다시 읽기 실패", id, e); }
}
// 다른 기기에서 지운 문서를 뺀다. 지운 뒤에 다시 등록한 문서는 그대로 둔다.
function dropDeleted(tombs) {
  if (!live.docs) return;
  let moved = false;
  for (const t of tombs) {
    const id = t.id, d = t.data();
    if (!live.docs.has(id) || busy.has(id)) continue;
    if ((msOf(d) || Date.parse(d.at) || 0) > (stamps.get(id) || 0)) { live.docs.delete(id); stamps.delete(id); moved = true; }
  }
  if (moved) docsMoved(false);
}
async function countCheck(again) {
  if (busy.size) return;
  checkedAt = Date.now();
  try {
    const n = (await getCountFromServer(docsRef())).data().count;
    reads++;
    if (busy.size || n === live.docs.size) return;
    if (!again) { setTimeout(() => countCheck(true), 4000); return; }
    console.info("[현황판] 문서 수가 달라 모두 다시 읽습니다", n, live.docs.size);
    readAll();
  } catch (e) { /* 견주지 못하면 이레마다 모두 읽는 것으로 맞춘다 */ }
}
function readAll(onErr) {
  if (fullUnsub) return;
  let over = false;
  fullUnsub = onSnapshot(docsRef(), { includeMetadataChanges: true }, snap => {
    if (over || (snap.metadata && snap.metadata.fromCache)) return;    // 서버가 준 전체만 쓴다
    over = true;
    setLink(true);
    const stop = fullUnsub; fullUnsub = null;
    setTimeout(() => stop && stop(), 0);
    reads += snap.docs.length;
    const m = new Map(), st = new Map(), bare = [];
    for (const d of snap.docs) {
      const raw = d.data(), ms = msOf(raw);
      m.set(d.id, plain(raw)); st.set(d.id, ms);
      if (!ms && !busy.has(d.id)) bare.push(d.id);
    }
    for (const id of busy.keys()) { if (live.docs && live.docs.has(id)) m.set(id, live.docs.get(id)); else m.delete(id); }
    live.docs = m; stamps = st; fullAt = checkedAt = Date.now();
    moveCursor();
    if (bare.length * 2 > m.size) cursor = Math.max(cursor, FIRST);   // 곧 넣을 옛 시각을 다시 받지 않게
    checkLegacy(m);
    docsMoved(false);
    listenDocs(false);
    if (bare.length) stampAll(bare, m.size);
  }, err => {
    fullUnsub = null;
    if (onErr) onErr(err); else console.error("[현황판] 전체 읽기 실패", err);
  });
}
// 시각이 없는 문서에 시각을 넣는다. 처음 옮길 때는 옛 시각을 넣어 다른 기기가 모두 다시 받지 않게 한다.
async function stampAll(ids, total) {
  const old = ids.length * 2 > total ? FIRST : 0, at = old ? Timestamp.fromMillis(old) : serverTimestamp();
  for (let i = 0; i < ids.length; i += 400) {
    const b = writeBatch(db);
    for (const id of ids.slice(i, i + 400)) b.update(ref("docs", id), { [STAMP]: at });
    try { await b.commit(); if (old) for (const id of ids.slice(i, i + 400)) if (!stamps.get(id)) stamps.set(id, old); } catch (e) { console.error("[현황판] 저장 시각 넣기 실패", e); }
  }
  if (old) { moveCursor(); cacheSoon(); }
}
// 이 기기에서 저장·삭제한 것은 서버 답을 기다리지 않고 바로 보여 주고, 서버가 받지 않으면 되돌린다
function localWrite(id, data, job) {
  const had = live.docs && live.docs.has(id), before = had ? live.docs.get(id) : null, key = {};
  busy.set(id, key);
  if (live.docs) { if (data) live.docs.set(id, plain(data)); else live.docs.delete(id); docsMoved(false); }
  job.then(() => { if (busy.get(id) !== key) return; busy.delete(id); if (!data) stamps.delete(id); else if (key.raw && take(id, key.raw)) docsMoved(false); cacheSoon(); },
    () => { if (busy.get(id) !== key) return; busy.delete(id); if (live.docs) { if (had) live.docs.set(id, before); else live.docs.delete(id); docsMoved(false); } });
  return job;
}

/* ---------- 보내지 못한 저장 ----------
   저장을 시작하면 이 기기에 적어 두고, 서버가 받으면 지운다. 끊긴 채 창을 닫아도 다음에 열 때 이어서 보낸다.
   그 사이 다른 사람이 같은 문서를 고쳤으면 덮어쓰지 않고 어느 쪽을 둘지 묻는다. */
const TAB = newId(), OUT = KEY + "-out", outNow = new Map();
let outOk = false, outDb = null, outBusy = false, waiting = [], clash = [];
const tabLock = !navigator.locks ? Promise.resolve() : new Promise(held => { navigator.locks.request(OUT + "-" + TAB, () => { held(); return new Promise(() => {}); }).catch(held); });
const outOpen = () => outDb || (outDb = new Promise(done => {
  let q;
  try { q = indexedDB.open(OUT, 1); } catch (e) { done(null); return; }
  q.onupgradeneeded = () => q.result.createObjectStore("out");
  q.onerror = q.onblocked = () => done(null);
  q.onsuccess = () => { outOk = true; done(q.result); };
}));
async function outDo(how, work) {
  const d = await outOpen();
  if (!d) return null;
  return new Promise(done => {
    try {
      const t = d.transaction("out", how), q = work(t.objectStore("out"));
      t.oncomplete = () => done(q ? q.result : null);
      t.onerror = t.onabort = () => done(null);
    } catch (e) { done(null); }
  });
}
const outKey = (coll, id) => [room, coll, id].join("/");
const outDrop = e => outDo("readwrite", s => s.delete(outKey(e.coll, e.id)));
// was: 고치기 전 내용들. 서버의 내용이 이 가운데 하나면 그 사이 아무도 고치지 않은 것이다.
function keep(coll, id, data, job) {
  const key = outKey(coll, id), prev = outNow.get(key), mark = { was: (prev ? prev.was : []).concat([(live[coll] && live[coll].get(id)) || null]) };
  outNow.set(key, mark);
  const kept = outDo("readwrite", s => s.put({ room, coll, id, data, was: mark.was, tab: TAB, at: Date.now() }, key));
  const end = () => kept.then(() => { if (outNow.get(key) === mark) { outNow.delete(key); outDrop({ coll, id }); } });
  job.then(end, end);
}
async function outLoad() {
  await tabLock;
  const find = async () => {
    const all = (await outDo("readonly", s => s.getAll())) || [];
    // 지금 열려 있는 다른 창이 보내고 있는 것은 건드리지 않는다
    const open = navigator.locks ? new Set((await navigator.locks.query()).held.map(l => l.name)) : null;
    const mine = all.filter(e => e.room === room && (open ? !open.has(OUT + "-" + e.tab) : Date.now() - e.at > 12e4));
    if (mine.length) await outDo("readwrite", s => { for (const e of mine) s.put(Object.assign({}, e, { tab: TAB }), outKey(e.coll, e.id)); });
    return mine;
  };
  try { waiting = await Promise.race([navigator.locks ? navigator.locks.request(OUT, find) : find(), new Promise(r => setTimeout(() => r([]), 3000))]); } catch (e) { console.error("[현황판] 밀린 저장 찾기 실패", e); waiting = []; }
  for (const e of waiting) {
    const m = live[e.coll];
    if (!m) continue;
    if (e.data) m.set(e.id, e.data); else m.delete(e.id);
    if (e.coll === "docs") busy.set(e.id, {});
  }
}
function outFree(e, cur) {      // 화면에 미리 보여 준 것을 서버의 내용으로 돌려놓는다
  if (e.coll !== "docs" || !live.docs) return;
  busy.delete(e.id);
  if (cur) live.docs.set(e.id, cur); else { live.docs.delete(e.id); stamps.delete(e.id); }
}
const outPush = e => { const x = wref(e.coll, e.id); return e.data ? x.set(e.data) : x.delete(); };
async function outSend() {
  if (outBusy || !waiting.length) return;
  outBusy = true;
  let ok = 0;
  waiting.sort((a, b) => (a.coll === "docs" ? 0 : 1) - (b.coll === "docs" ? 0 : 1));
  while (waiting.length) {
    const e = waiting[0];
    try {
      if (e.coll === "deleted") {
        const c = clash.find(x => x.id === e.id);
        if (c) c.tomb = e; else { await outPush(e); }
      } else {
        const s = await getDoc(ref(e.coll, e.id));
        reads++;
        const cur = s.exists() ? plain(s.data()) : null, was = e.was || [null];
        outFree(e, cur);
        if (e.data ? cur && same(cur, e.data) : !cur) { await outDrop(e); ok++; }                    // 지난번에 이미 닿았다
        else if (e.coll === "docs" && !was.some(x => (x && cur ? same(x, cur) : !x && !cur))) clash.push(Object.assign(e, { cur }));
        else if (e.coll === "memos" && !cur && was[0]) await outDrop(e);                              // 다른 사람이 뗀 메모
        else { await outPush(e); ok++; }
      }
      waiting.shift();
    } catch (err) {
      if (!denied(err) && err.code !== "invalid_argument") { console.warn("[현황판] 밀린 저장은 다시 연결되면 보냅니다", err); break; }
      waiting.shift(); await outDrop(e);
      note("지난번에 저장하지 못한 것 가운데 서버가 받지 않은 것이 있습니다.");
    }
  }
  outBusy = false;
  if (live.docs) docsMoved(false);
  if (ok) note(`지난번에 저장하지 못했던 ${ok}건을 저장했습니다.`);
  renderNet();
  if (!waiting.length) countCheck();
}
async function clashEnd(mine) {
  const c = clash.shift();
  renderNet();
  if (!c) return;
  if (!mine) { await outDrop(c); if (c.tomb) await outDrop(c.tomb); return; }
  try { await outPush(c); if (c.tomb) await outPush(c.tomb); note("내가 고친 내용으로 저장했습니다."); }
  catch (e) { note("저장하지 못했습니다. 문서를 열어 다시 고쳐 주세요."); }
}

/* 이 기기에 두는 자료(IndexedDB). 「이 기기에서 나가기」를 누르면 지운다. 쓸 수 없는 브라우저에서는 열 때마다 모두 읽는다. */
const idb = work => new Promise(done => {
  let q;
  try { q = indexedDB.open(KEY, 1); } catch (e) { done(null); return; }
  q.onupgradeneeded = () => q.result.createObjectStore("rooms");
  q.onerror = q.onblocked = () => done(null);
  q.onsuccess = () => {
    const d = q.result;
    try {
      const t = d.transaction("rooms", "readwrite"), r = work(t.objectStore("rooms"));
      t.oncomplete = () => { d.close(); done(r ? r.result : null); };
      t.onerror = t.onabort = () => { d.close(); done(null); };
    } catch (e) { d.close(); done(null); }
  };
});
const cacheClear = () => Promise.race([idb(st => st.clear()), new Promise(r => setTimeout(r, 1500))]);
async function cacheLoad() {
  const c = await Promise.race([idb(st => st.get(room)), new Promise(r => setTimeout(() => r(null), 3000))]);
  if (!c || c.v !== CACHE_V || !Array.isArray(c.docs) || !Array.isArray(c.programs) || !c.programs.length) return false;
  live.docs = new Map(c.docs); stamps = new Map(c.stamps); cursor = c.cursor || 0; fullAt = c.fullAt || 0;
  live.deleted = new Map(c.deleted); live.memos = new Map(c.memos);
  seenAt = c.seenAt || c.fullAt || 0;
  programs = c.programs; programsAt = c.programsAt || ""; config = c.config || {}; configLoaded = true;
  return true;
}
function cacheSoon() {
  clearTimeout(cacheTimer);
  cacheTimer = setTimeout(() => {
    if (left || busy.size || !live.docs || !fullAt || programs === null) return;
    const c = { v: CACHE_V, seenAt: linked ? Date.now() : seenAt, docs: [...live.docs], stamps: [...stamps], cursor, fullAt, deleted: [...(live.deleted || [])], memos: [...(live.memos || [])], programs, programsAt, config };
    idb(st => { st.clear(); return st.put(c, room); });
  }, 1500);
}
function loadFail(text) {
  if (started) { $("wpErr").textContent = text; $("wpErr").hidden = false; return; }
  $("wLoadText").textContent = text;
  $("wLoadLeave").hidden = false;
}
function maybeStart() {
  if (started || programs === null || !configLoaded || !live.docs || !live.deleted) return;
  started = true;
  clearTimeout(loadTimer);
  mode("app");
  renderPanel();
  window.__boardApp.start();
  renderNet();
}
// 예전 방식(전송 파일을 통째로 조각내 담던 것)의 자료가 남아 있으면 문서별로 옮긴다.
const isLegacy = (id, d) => (id === "head" && d && d.kind === "head") || (/^p-/.test(id) && d && d.kind === "part");
function visible(c) {
  const out = [];
  for (const [id, d] of live[c] || []) if (!(c === "docs" && isLegacy(id, d))) out.push({ id, data: () => clone(d) });
  return out;
}
function push(c, fromCache) {
  const snap = { docs: visible(c), metadata: { fromCache } };
  for (const cb of cbs[c]) cb(snap);
}
async function checkLegacy(m) {
  const head = m.get("head");
  if (migrating || !head || head.kind !== "head") return;
  migrating = true;
  try {
    const n = Math.max(0, Math.min(200, Number(head.parts) || 0));
    const parts = [];
    for (let i = 0; i < n; i++) {
      const p = m.get("p-" + head.snap + "-" + i) || (await getDoc(ref("docs", "p-" + head.snap + "-" + i))).data();
      if (!p) throw new Error("자료 조각이 없습니다");
      parts.push(String(p.text || ""));
    }
    const o = JSON.parse(parts.join(""));
    if (Array.isArray(o.programs) && o.programs.length && !(programs && programs.length)) await savePrograms(o.programs);
    const docs = (Array.isArray(o.docs) ? o.docs : []).filter(d => d && typeof d.id === "string" && d.id && !d.id.includes("/") && !isLegacy(d.id, d));
    for (let i = 0; i < docs.length; i += 400) {
      const b = writeBatch(db);
      for (const d of docs.slice(i, i + 400)) { const x = Object.assign({}, d); delete x.id; delete x.imageId; x[STAMP] = serverTimestamp(); b.set(ref("docs", d.id), x); }
      await b.commit();
    }
    const b = writeBatch(db);
    for (const id of m.keys()) if (isLegacy(id, m.get(id))) b.delete(ref("docs", id));
    await b.commit();
    note(`예전 방식으로 올렸던 문서 ${docs.length}건을 새 방식으로 옮겼습니다.`);
  } catch (e) {
    console.error("[현황판] 예전 자료 옮기기 실패", e);
    migrating = false;
  }
}
async function savePrograms(list) {
  const clean = list.map(p => { const o = {}; for (const k of Object.keys(p)) if (k[0] !== "_") o[k] = p[k]; return o; });
  await sent(setDoc(ref("meta", "programs"), { json: JSON.stringify(clean), updatedAt: new Date().toISOString(), count: clean.length }));
}

/* ---------- 자율혁신계획 내용 ----------
   세부 프로그램 화면을 처음 열 때 한 번만 읽는다. 목록처럼 저장 공간(meta/plan)에만 두고 이 저장소에는 올리지 않는다. */
let planGet = null;
function getPlan() {
  if (!planGet) {
    planGet = getDoc(ref("meta", "plan")).then(s => {
      reads++;
      const d = s.exists() ? s.data() : null;
      return d && typeof d.json === "string" ? JSON.parse(d.json) : null;
    });
    planGet.catch(() => { planGet = null; });      // 못 읽었으면 다음에 다시 읽는다
  }
  return planGet;
}
async function savePlan(o) {
  await sent(setDoc(ref("meta", "plan"), { json: JSON.stringify(o), updatedAt: new Date().toISOString() }));
  planGet = Promise.resolve(o);
}

/* ---------- 위쪽 띠 ---------- */
function renderPanel() {
  const t = $("wpTitle"), hp = $("wpHelp");
  let n = 0;
  for (const [id, d] of live.docs || []) if (!isLegacy(id, d)) n++;
  const empty = !(programs && programs.length);
  root.classList.toggle("web-empty", empty);
  $("wpRead").textContent = config.relayUrl ? "켜짐" : "꺼짐";
  const reading = config.relayUrl ? "자동 읽기 켜짐" : "자동 읽기 꺼짐(읽기 설정에서 켭니다)";
  if (empty) {
    t.textContent = "아직 프로그램 목록이 없습니다";
    hp.textContent = "Claude 현황판에서 「웹 현황판으로 보내기」로 받은 파일을 오른쪽 위 메뉴의 「Claude 자료 맞춰 보기」로 올리면 프로그램 목록과 문서가 들어옵니다.";
    return;
  }
  t.textContent = `등록 문서 ${won(n)}건 · ${reading}`;
  hp.textContent = `캡처·PDF를 올려 바로 등록할 수 있습니다. Claude 현황판과는 「Claude 자료 맞춰 보기」·「Claude 현황판으로 보내기」로 서로 맞춥니다.${programsAt ? ` 프로그램 목록 ${when(programsAt)} 기준.` : ""}`;
}

/* ---------- 읽기 설정 ---------- */
function cleanUrl(v) {
  const s = String(v || "").trim().replace(/\/+$/, "");
  if (!s) return "";
  return /^https:\/\/[^\s/?#]+(\/[^\s?#]*)?$/.test(s) ? s : null;
}
async function testRelay(url) {
  const res = $("wpRes");
  if (url === null) { res.textContent = "주소가 올바르지 않습니다. https://로 시작하는 주소를 넣어 주세요."; return false; }
  if (!url) { res.textContent = "주소를 넣어 주세요."; return false; }
  res.textContent = "연결해 보는 중입니다.";
  try {
    const r = await fetch(url + "/ping", { headers: { "x-team-code": room } });
    let j = null; try { j = await r.json(); } catch (e) { j = null; }
    if (r.ok && j && j.ok) { res.textContent = "연결됐습니다. 「저장」을 누르면 자동 읽기가 켜집니다."; return true; }
    res.textContent = relayError(r.status, j).userMessage;
  } catch (e) {
    res.textContent = "중계 서버에 연결하지 못했습니다. 주소가 맞는지, 중계 서버를 배포했는지 확인해 주세요.";
  }
  return false;
}
async function saveRelay() {
  const url = cleanUrl($("wpRelay").value);
  if (url === null) { $("wpRes").textContent = "주소가 올바르지 않습니다. https://로 시작하는 주소를 넣어 주세요."; return; }
  if (url && !(await testRelay(url))) return;
  try {
    await sent(setDoc(ref("meta", "config"), Object.assign({}, config, { relayUrl: url, updatedAt: new Date().toISOString() })));
    $("wpRes").textContent = url ? "저장했습니다. 이제 캡처·PDF를 올리면 Claude가 읽습니다." : "자동 읽기를 껐습니다.";
  } catch (e) {
    $("wpRes").textContent = denied(e) ? "저장 공간에 쓸 권한이 없어 저장하지 못했습니다." : "저장하지 못했습니다. 다시 눌러 주세요.";
  }
}

/* ---------- Claude에게 읽히기(중계 서버) ---------- */
function relayError(status, j) {
  const e = (j && j.error) || {};
  const msg = String(e.message || "");
  const out = (userMessage, code) => Object.assign(new Error(userMessage), { userMessage, code: code || "relay" });
  if (e.relay) {
    if (e.type === "relay_auth") return out("중계 서버에 넣은 팀 암호(TEAM_PASS)가 지금 팀 암호와 다릅니다. Cloudflare의 비밀값을 확인해 주세요.");
    if (e.type === "relay_origin") return out("중계 서버가 이 사이트 주소를 허용하지 않습니다. 중계 서버의 ALLOWED_ORIGIN 값을 확인해 주세요.");
    if (e.type === "relay_setup") return out("중계 서버 설정이 끝나지 않았습니다. Cloudflare에 ANTHROPIC_API_KEY와 TEAM_PASS 비밀값을 넣어 주세요.");
    if (e.type === "relay_size") return out("문서가 너무 커서 보내지 못했습니다. PDF는 쪽을 나눠 읽거나 캡처로 올려 주세요.");
    return out("Claude API에 연결하지 못했습니다. 잠시 뒤 다시 읽기를 눌러 주세요.");
  }
  if (status === 401 || status === 403 || e.type === "authentication_error" || e.type === "permission_error") return out("중계 서버의 API 키가 맞지 않거나 쓸 수 없는 키입니다. Cloudflare의 ANTHROPIC_API_KEY를 확인해 주세요.");
  if (/credit balance/i.test(msg)) return out("API 크레딧이 떨어졌습니다. 다음 달 크레딧이 들어오면 다시 읽을 수 있습니다. 그동안은 직접 입력해 주세요.");
  if (/usage limit|spend limit/i.test(msg)) return out("이번 달 API 사용 한도에 닿았습니다. 다음 달에 다시 읽거나, Claude Console에서 한도를 올려 주세요. 그동안은 직접 입력해 주세요.");
  if (status === 404 || e.type === "not_found_error") return out("문서 읽기에 쓰는 모델을 찾지 못했습니다. 사이트를 만든 사람에게 알려 주세요.");
  if (status === 413 || /too large|exceeds/i.test(msg)) return out("문서가 너무 커서 읽지 못했습니다. PDF는 쪽을 나눠 읽거나 캡처로 올려 주세요.");
  if (status === 400 && /image/i.test(msg)) return Object.assign(new Error(msg), { code: "image_rejected" });
  if (status === 429 || e.type === "rate_limit_error") return Object.assign(new Error(msg), { code: "rate_limited" });
  if (status === 529 || e.type === "overloaded_error" || status >= 500) return out("Claude가 지금 바쁩니다. 잠시 뒤 다시 읽기를 눌러 주세요.");
  return out("문서를 읽지 못했습니다(" + status + "). 다시 읽기를 누르거나 직접 입력해 주세요.");
}
const toB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1] || ""); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });
// Claude API가 받는 그림: PNG·JPEG·WEBP·GIF, 한 장 5MB 아래. 크거나 다른 형식이면 JPEG로 다시 만든다.
async function fitImage(blob) {
  if (/^image\/(png|jpeg|webp|gif)$/.test(blob.type) && blob.size <= 3.6e6) return blob;
  const bmp = await createImageBitmap(blob);
  let w = bmp.width, h = bmp.height;
  const k = Math.min(1, 4000 / Math.max(w, h));
  w = Math.round(w * k); h = Math.round(h * k);
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); g.drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  for (const q of [0.9, 0.8, 0.65]) {
    const b = await new Promise(r => c.toBlob(r, "image/jpeg", q));
    if (b && b.size <= 3.6e6) return b;
  }
  throw Object.assign(new Error("too big"), { code: "image_rejected" });
}
function parseLoose(text) {
  const t = String(text || "").replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
  try { return JSON.parse(t); } catch (e) { /* 아래에서 다시 */ }
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* 아래 */ } }
  throw Object.assign(new Error("invalid json"), { code: "invalid_json" });
}
async function askClaude(prompt, opts) {
  const o = opts || {};
  const url = config.relayUrl;
  if (!url) throw Object.assign(new Error("off"), { userMessage: "자동 읽기가 꺼져 있습니다. 「읽기 설정」에서 중계 서버 주소를 넣어 주세요." });
  const content = [];
  for (const b of o.images || []) {
    const f = await fitImage(b);
    content.push({ type: "image", source: { type: "base64", media_type: f.type, data: await toB64(f) } });
  }
  content.push({ type: "text", text: prompt });
  const body = JSON.stringify({ model: MODEL, max_tokens: 4096, messages: [{ role: "user", content }] });
  // 중계 서버가 대답하지 않으면 끝없이 기다리지 않는다
  let r, slow = false;
  const ctl = new AbortController(), stop = () => ctl.abort(), limit = setTimeout(() => { slow = true; stop(); }, 150000);
  if (o.signal) { if (o.signal.aborted) stop(); else o.signal.addEventListener("abort", stop); }
  const tooSlow = () => Object.assign(new Error("timeout"), { userMessage: "문서를 읽는 데 너무 오래 걸려 멈췄습니다. 다시 읽기를 누르거나 직접 입력해 주세요." });
  try {
    r = await fetch(url + "/v1/messages", { method: "POST", headers: { "content-type": "application/json", "x-team-code": room }, body, signal: ctl.signal });
  } catch (e) {
    clearTimeout(limit);
    if (slow) throw tooSlow();
    if (o.signal && o.signal.aborted) throw { code: "cancelled" };
    throw Object.assign(new Error("network"), { userMessage: "중계 서버에 연결하지 못했습니다. 인터넷 연결과 「읽기 설정」의 주소를 확인한 뒤 다시 읽기를 눌러 주세요." });
  }
  let j = null;
  try { j = await r.json(); } catch (e) { j = null; }
  clearTimeout(limit);
  if (o.signal) o.signal.removeEventListener("abort", stop);
  if (slow) throw tooSlow();
  if (o.signal && o.signal.aborted) throw { code: "cancelled" };
  if (!r.ok) throw relayError(r.status, j);
  if (!j) throw { code: "empty_completion" };
  if (j.stop_reason === "refusal") throw { code: "refused" };
  const text = (j.content || []).filter(c => c && c.type === "text").map(c => c.text).join("");
  if (!text.trim()) throw { code: "empty_completion" };
  return parseLoose(text);
}

/* ---------- 현황판 화면이 쓰는 기능 ---------- */
// 현황판 화면은 Claude 안에서 쓰는 기능(claude.use)을 부른다. 웹에서는 같은 모양으로 이 저장 공간과 중계 서버를 이어 준다.
function wref(coll, id, isNew) {
  if (!COLLS.includes(coll) || !id || String(id).includes("/")) throw Object.assign(new Error("bad path"), { code: "invalid_argument" });
  return {
    async set(data) {
      const d = clone(data || {});
      delete d.imageId;          // 원본 그림은 웹에 두지 않는다
      if (isNew && coll === "docs" && !d.source) d.source = "web";   // 웹에서 새로 등록한 문서 표시
      const body = coll === "memos" ? d : Object.assign({}, d, { [STAMP]: serverTimestamp() });
      const job = setDoc(ref(coll, id), body);
      keep(coll, id, d, job);
      try { await sent(coll === "docs" ? localWrite(id, d, job) : job); } catch (e) { throw Object.assign(e, { code: denied(e) ? "invalid_argument" : e.code }); }
    },
    async delete() {
      const job = deleteDoc(ref(coll, id));
      keep(coll, id, null, job);
      try { await sent(coll === "docs" ? localWrite(id, null, job) : job); } catch (e) { throw Object.assign(e, { code: denied(e) ? "invalid_argument" : e.code }); }
    }
  };
}
const MIME = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv;charset=utf-8", json: "application/json" };
const shim = {
  user: { id: async () => "web", can: async () => true },
  db: {
    collection(name) {
      return {
        onSnapshot(cb) {
          if (!cbs[name]) { cbs[name] = []; }
          cbs[name].push(cb);
          if (live[name]) push(name, false);
          return () => { cbs[name] = cbs[name].filter(x => x !== cb); };
        },
        doc: id => (id ? wref(name, id) : wref(name, newId(), true))
      };
    },
    doc(path) { const [c, id] = String(path).split("/"); return wref(c, id); }
  },
  downloads: {
    async save({ filename, data: body }) {
      const ext = String(filename).split(".").pop().toLowerCase();
      const blob = new Blob([body], { type: MIME[ext] || "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = filename; a.hidden = true;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
      return { status: "saved" };
    }
  }
};
const sampleNs = { limits: async () => ({ images: { maxCount: 8 } }), json: askClaude };
window.claude = { use: name => Promise.resolve(name === "sample" ? (config.relayUrl ? sampleNs : null) : (shim[name] || null)) };
window.__board = { programs: () => clone(programs || []), savePrograms, plan: getPlan, savePlan, stat: () => ({ reads, docs: live.docs ? live.docs.size : 0, cursor, fullAt, busy: busy.size, stamped: [...stamps.values()].filter(Boolean).length }) };

/* 머리줄의 업무노트 옆에 사업비 지침 챗봇 바로가기를 둔다. index.html은 만들어져 나오는 파일이라 여기서 붙인다.
   머리줄이 정해진 칸으로 나뉘어 있어, 두 링크를 한 칸으로 묶는다. index.html에 이미 들어 있으면 그대로 둔다. */
function guideLink() {
  const a = document.querySelector(".side .sibling"), url = "https://ghuinno26.github.io/jichim-chatbot/";
  if (!a || document.querySelector(`a[href="${url}"]`)) return;
  const box = document.createElement("span");
  box.className = "w-sibs";
  a.replaceWith(box);
  box.append(a);
  a.insertAdjacentHTML("afterend", `<a class="sibling" href="${url}" target="_blank" rel="noopener" title="사업비 지침 챗봇 (새 탭)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 6.5C10 5 7 4.5 3.5 4.5v13c3.5 0 6.5.5 8.5 2 2-1.5 5-2 8.5-2v-13C17 4.5 14 5 12 6.5zM12 6.5v13"/></svg>지침 챗봇</a>`);
}

/* ---------- 시작 ---------- */
guideLink();
if (/^\?r=[0-9a-f]+$/.test(location.search)) history.replaceState(null, "", location.pathname + location.hash);   // 새로고침 안내로 다시 연 주소는 원래대로
build();
try {
  db = getFirestore(initializeApp(CFG));
  const saved = lsGet(KEY + "-team");
  if (saved && /^[0-9a-f]{64}$/.test(saved)) enter(saved);
  else { mode("gate"); gateState(false, "", false); $("wPass").focus(); }
} catch (e) {
  console.error("[현황판] 시작 실패", e);
  mode("gate");
  gateState(true, "현황판을 열지 못했습니다. 새로 고쳐 주세요.", false);
}
