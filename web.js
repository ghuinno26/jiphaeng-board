import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, onSnapshot, getDoc, setDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

/* 혁신지원사업 집행 현황판 — 웹 게시판.
   문서 등록과 수정은 Claude 현황판에서 하고, 거기서 받은 전송 파일을 여기에 올리면 팀이 같은 화면을 본다.
   이 저장소에는 화면 코드만 있다. 프로그램 목록과 등록 문서는 팀 암호로 여는 저장 공간에만 들어간다. */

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
const SALT = "jiphaeng-board|";          // 검토노트와 같은 암호를 넣어도 다른 공간이 된다
const KIND = "ghu-jiphaeng-board";       // Claude 현황판이 만드는 전송 파일 표시
const COLL = "docs";
const PART = 250000;                     // 조각 하나에 담는 글자 수 (문서 하나 1MiB 한도 아래)
const MIN_PASS = 8;
const MAX_FILE = 20 * 1024 * 1024;

const $ = id => document.getElementById(id);
const root = document.documentElement;
const esc = v => String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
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
const TYPE_LABEL = { report: "추진계획 보고", notice: "추진계획 알림", plan: "추진계획", request: "사업비 청구서", expense: "지출결의서", result: "결과보고서" };

let db = null;
let room = "";
let unsub = null;
let started = false;
let head = null;                          // 지금 웹에 반영된 자료의 머리글
let data = { programs: [], docs: [] };    // 지금 웹에 반영된 자료
let loadSeq = 0;
let loadTimer = 0;
let docsCb = null;
let pending = null;                       // 올려서 확인 중인 파일
let busy = false;
let passCode = "";

/* ---------- 화면 조각 ---------- */
function build() {
  const boot = $("wBoot");
  if (boot) boot.remove();

  const gate = document.createElement("section");
  gate.className = "wgate"; gate.id = "wGate"; gate.hidden = true;
  gate.innerHTML = `<div class="wgate-card">
    <div class="wgate-brand"><span class="seal" aria-hidden="true">집행</span><h1>혁신지원사업 집행 현황판</h1></div>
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
    <p class="hint">팀 암호를 아는 사람은 누구나 현황판을 보고, 전송 파일을 올려 내용을 바꿀 수 있습니다.</p>
  </div>`;
  document.body.insertBefore(gate, document.body.firstChild);

  const load = document.createElement("section");
  load.className = "wload"; load.id = "wLoad"; load.hidden = true;
  load.innerHTML = `<p id="wLoadText" role="status">현황판을 불러오는 중입니다.</p><button type="button" class="btn" id="wLoadLeave" hidden>팀 암호 다시 넣기</button>`;
  document.body.insertBefore(load, document.body.firstChild);

  const panel = document.createElement("section");
  panel.className = "wpanel"; panel.id = "wPanel"; panel.setAttribute("aria-label", "웹 반영");
  panel.innerHTML = `<div class="wp-bar">
      <div class="wp-text"><strong id="wpTitle"></strong><span id="wpWhen"></span><span id="wpHelp"></span></div>
      <div class="wp-acts">
        <button type="button" class="btn primary" id="wpPick">전송 파일 올리기</button>
        <button type="button" class="btn" id="wpLeave">이 기기에서 나가기</button>
        <input type="file" id="wpFile" accept="application/json,.json" hidden>
      </div>
    </div>
    <p class="msg crit" id="wpErr" role="alert" hidden></p>
    <div class="wp-pre" id="wpPre" hidden></div>`;
  const cap = $("capture");
  cap.parentNode.insertBefore(panel, cap);

  $("wPassForm").addEventListener("submit", e => { e.preventDefault(); if (!$("wPassBtn").disabled && $("wNew").hidden) tryPass($("wPass").value.trim()); });
  $("wShow").addEventListener("change", e => { $("wPass").type = e.target.checked ? "text" : "password"; });
  $("wStart").addEventListener("click", startTeam);
  $("wRetry").addEventListener("click", () => { passCode = ""; gateState(false, "", false); $("wPass").value = ""; $("wPass").focus(); });
  $("wLoadLeave").addEventListener("click", leave);
  $("wpLeave").addEventListener("click", leave);
  $("wpPick").addEventListener("click", () => $("wpFile").click());
  $("wpFile").addEventListener("change", e => { const f = e.target.files && e.target.files[0]; e.target.value = ""; if (f) takeFile(f); });
  panel.addEventListener("dragover", e => { if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) { e.preventDefault(); panel.classList.add("over"); } });
  panel.addEventListener("dragleave", e => { if (!panel.contains(e.relatedTarget)) panel.classList.remove("over"); });
  panel.addEventListener("drop", e => { e.preventDefault(); panel.classList.remove("over"); const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (f) takeFile(f); });
  $("wpPre").addEventListener("click", e => {
    const b = e.target.closest("button[data-wact]");
    if (!b) return;
    if (b.dataset.wact === "apply") applyPending();
    else if (b.dataset.wact === "cancel") { pending = null; renderPre(); }
  });
}
function mode(m) {
  root.classList.toggle("web-gate", m === "gate");
  root.classList.toggle("web-load", m === "load");
  $("wGate").hidden = m !== "gate";
  $("wLoad").hidden = m !== "load";
}
function note(text) { if (window.__boardApp) window.__boardApp.toast(text); }

/* ---------- 팀 암호 ---------- */
/* 암호 자체는 저장하지 않고, 암호에서 만든 값만 이 기기에 둔다 */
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
function leave() { lsSet(KEY + "-team", null); location.reload(); }
const denied = e => !!e && (e.code === "permission-denied" || e.code === "unauthenticated");

/* ---------- 저장 공간에서 읽기 ---------- */
const ref = id => doc(db, "rooms", room, COLL, id);
function enter(code) {
  room = code;
  if (!started) {
    mode("load");
    $("wLoadText").textContent = "현황판을 불러오는 중입니다.";
    $("wLoadLeave").hidden = true;
    clearTimeout(loadTimer);
    loadTimer = setTimeout(() => { if (!started) loadFail("아직 불러오지 못했습니다. 인터넷 연결을 확인해 주세요. 연결되면 바로 열립니다."); }, 12000);
  }
  if (unsub) unsub();
  unsub = onSnapshot(ref("head"), snap => onHead(snap.exists() ? snap.data() : null), err => {
    console.error("[현황판] 자료 읽기 실패", err);
    loadFail(denied(err) ? "이 현황판의 자료를 읽을 권한이 없습니다. 사이트를 만든 사람에게 알려 주세요." : "현황판 자료를 읽지 못했습니다. 인터넷 연결을 확인하고 새로 고쳐 주세요.");
  });
}
function loadFail(text) {
  if (started) { $("wpErr").textContent = text; $("wpErr").hidden = false; return; }
  $("wLoadText").textContent = text;
  $("wLoadLeave").hidden = false;
}
async function onHead(h) {
  const seq = ++loadSeq;
  if (!h) { head = null; data = { programs: [], docs: [] }; show(); return; }
  if (head && head.snap === h.snap) { head = h; renderPanel(); return; }
  try {
    const n = Math.max(0, Math.min(200, Number(h.parts) || 0));
    const got = await Promise.all(Array.from({ length: n }, (_, i) => getDoc(ref("p-" + h.snap + "-" + i))));
    if (seq !== loadSeq) return;
    if (!n || got.some(g => !g.exists())) throw new Error("자료 조각이 없습니다");
    const o = JSON.parse(got.map(g => String(g.data().text || "")).join(""));
    head = h;
    data = { programs: Array.isArray(o.programs) ? o.programs : [], docs: Array.isArray(o.docs) ? o.docs : [] };
    show();
  } catch (e) {
    if (seq !== loadSeq) return;
    console.error("[현황판] 자료 읽기 실패", e);
    loadFail(denied(e) ? "이 현황판의 자료를 읽을 권한이 없습니다. 사이트를 만든 사람에게 알려 주세요." : "현황판 자료를 읽지 못했습니다. 잠시 뒤 다시 읽습니다.");
    setTimeout(() => { if (seq === loadSeq) onHead(h); }, 4000);
  }
}
function show() {
  clearTimeout(loadTimer);
  $("wpErr").hidden = true;
  root.classList.toggle("web-empty", !head);
  mode("app");
  renderPanel();
  if (pending) { pending.diff = diffOf(data, pending.data); renderPre(); }
  if (!started) { started = true; window.__boardApp.start(); }
  else { window.__boardApp.setPrograms(clone(data.programs)); pushDocs(); }
}
function pushDocs() {
  if (!docsCb) return;
  const docs = clone(data.docs).map(d => { const id = d.id; delete d.id; return { id, data: () => d }; });
  docsCb({ docs, metadata: { fromCache: false } });
}
function renderPanel() {
  const t = $("wpTitle"), w = $("wpWhen"), hp = $("wpHelp");
  if (!head) {
    t.textContent = "아직 반영된 자료가 없습니다";
    w.textContent = "Claude 현황판에서 「웹 현황판으로 보내기」로 받은 전송 파일을 올려 주세요.";
    hp.textContent = "";
    return;
  }
  t.textContent = `${when(head.exportedAt)} 기준`;
  w.textContent = `Claude 현황판에서 이 시각에 내보낸 자료입니다. 등록 문서 ${won(head.nDocs)}건 · 웹 반영 ${when(head.appliedAt)}`;
  hp.textContent = "문서 등록과 수정은 Claude 현황판에서 합니다. 거기서 받은 전송 파일을 올리면 이 화면이 그 파일과 같아집니다.";
}

/* ---------- 전송 파일 올리기 ---------- */
function stable(v) {
  if (Array.isArray(v)) return "[" + v.map(stable).join(",") + "]";
  if (v && typeof v === "object") return "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}";
  return JSON.stringify(v === undefined ? null : v);
}
function diffOf(cur, next) {
  const a = new Map(cur.docs.map(d => [d.id, d])), b = new Map(next.docs.map(d => [d.id, d]));
  const added = [], changed = [], removed = [];
  let same = 0;
  for (const [id, d] of b) { const o = a.get(id); if (!o) added.push(d); else if (stable(o) !== stable(d)) changed.push(d); else same++; }
  for (const [id, d] of a) if (!b.has(id)) removed.push(d);
  const pa = new Map(cur.programs.map(p => [p.code, p])), pb = new Map(next.programs.map(p => [p.code, p]));
  let pAdd = 0, pChg = 0, pDel = 0;
  for (const [c, p] of pb) { const o = pa.get(c); if (!o) pAdd++; else if (stable(o) !== stable(p)) pChg++; }
  for (const c of pa.keys()) if (!pb.has(c)) pDel++;
  return { added, changed, removed, same, pAdd, pChg, pDel, any: !!(added.length || changed.length || removed.length || pAdd || pChg || pDel) };
}
function readTransfer(text) {
  const bad = m => Object.assign(new Error(m), { shown: true });
  let o;
  try { o = JSON.parse(text); } catch (e) { throw bad("이 파일을 읽지 못했습니다. Claude 현황판의 「웹 현황판으로 보내기」로 받은 파일인지 확인해 주세요."); }
  if (!o || o.kind !== KIND || !Array.isArray(o.programs) || !Array.isArray(o.docs)) throw bad("현황판 전송 파일이 아닙니다. Claude 현황판의 「웹 현황판으로 보내기」로 받은 파일을 올려 주세요.");
  if (o.version !== 1) throw bad("이 사이트가 아직 읽지 못하는 형식의 전송 파일입니다. 사이트를 새로 고친 뒤 다시 올려 주세요.");
  if (isNaN(Date.parse(o.exportedAt))) throw bad("내보낸 시각이 없는 파일입니다. Claude 현황판에서 전송 파일을 다시 받아 주세요.");
  const programs = o.programs.filter(p => p && typeof p === "object" && typeof p.code === "string" && p.code);
  if (!programs.length) throw bad("프로그램 목록이 비어 있는 파일입니다. Claude 현황판에서 전송 파일을 다시 받아 주세요.");
  const seen = new Set();
  const docs = [];
  for (const d of o.docs) {
    if (!d || typeof d !== "object" || typeof d.id !== "string" || !d.id || seen.has(d.id)) continue;
    seen.add(d.id);
    const c = Object.assign({}, d); delete c.imageId; delete c.createdBy;
    docs.push(c);
  }
  return { exportedAt: new Date(o.exportedAt).toISOString(), programs, docs, skipped: o.docs.length - docs.length };
}
async function takeFile(file) {
  if (busy) return;
  $("wpErr").hidden = true;
  try {
    if (file.size > MAX_FILE) throw Object.assign(new Error("너무 큰 파일입니다. Claude 현황판에서 받은 전송 파일인지 확인해 주세요."), { shown: true });
    const got = readTransfer(await file.text());
    pending = { name: file.name, data: got, diff: diffOf(data, got), err: "" };
    renderPre();
    $("wpPre").scrollIntoView({ block: "nearest" });
  } catch (e) {
    pending = null; renderPre();
    $("wpErr").textContent = e && e.shown ? e.message : "이 파일을 읽지 못했습니다.";
    $("wpErr").hidden = false;
  }
}
function docLine(d) {
  const title = d.title || "(제목 없음)";
  return `<li><span class="wp-d">${esc(d.date || "일자 없음")}</span> <span class="wp-t">${esc(TYPE_LABEL[d.type] || "문서")}</span> ${esc(title)} <span class="num">${won(d.amount)}원</span></li>`;
}
function listBlock(label, list) {
  if (!list.length) return "";
  const more = list.length > 30 ? `<li class="muted">그 밖에 ${list.length - 30}건</li>` : "";
  return `<details class="wp-det"><summary>${esc(label)} ${list.length}건 보기</summary><ul>${list.slice(0, 30).map(docLine).join("")}${more}</ul></details>`;
}
function renderPre() {
  const box = $("wpPre");
  if (!pending) { box.hidden = true; box.innerHTML = ""; return; }
  const p = pending, d = p.diff;
  const older = !!(head && p.data.exportedAt < head.exportedAt);
  const sameTime = !!(head && p.data.exportedAt === head.exportedAt);
  const prog = !head ? `프로그램 목록 ${p.data.programs.length}개`
    : (d.pAdd || d.pChg || d.pDel) ? `프로그램 목록 ${p.data.programs.length}개 (내용 바뀜 ${d.pChg}개, 새로 생김 ${d.pAdd}개, 없어짐 ${d.pDel}개)`
    : `프로그램 목록 ${p.data.programs.length}개 (지금 웹과 같음)`;
  const msgs = [];
  if (older) msgs.push(`<p class="msg warn">지금 웹에 반영된 자료(${esc(when(head.exportedAt))})보다 먼저 내보낸 파일입니다. 반영하면 그 뒤에 등록한 내용이 웹에서 빠집니다.</p>`);
  if (head && !d.any) msgs.push(`<p class="msg info">${sameTime ? "지금 웹에 반영된 것과 같은 파일입니다. 다시 반영할 필요가 없습니다." : "문서와 프로그램 목록이 지금 웹과 같습니다. 반영하면 기준 시각만 바뀝니다."}</p>`);
  if (p.data.skipped) msgs.push(`<p class="msg warn">문서 ${p.data.skipped}건은 번호가 없거나 겹쳐서 뺐습니다.</p>`);
  if (p.err) msgs.push(`<p class="msg crit" role="alert">${esc(p.err)}</p>`);
  box.hidden = false;
  box.innerHTML = `<h3>올린 파일 확인</h3>
    <p class="wp-file">${esc(p.name)} · ${esc(when(p.data.exportedAt))}에 내보낸 자료 · 등록 문서 ${p.data.docs.length}건</p>
    <ul class="wp-diff">
      <li>새로 들어오는 문서 <b>${d.added.length}건</b></li>
      <li>내용이 바뀌는 문서 <b>${d.changed.length}건</b></li>
      <li${d.removed.length ? ' class="hot"' : ""}>웹에서 빠지는 문서 <b>${d.removed.length}건</b></li>
      <li>그대로인 문서 <b>${d.same}건</b></li>
      <li class="wide">${esc(prog)}</li>
    </ul>
    ${listBlock("새로 들어오는 문서", d.added)}${listBlock("내용이 바뀌는 문서", d.changed)}${listBlock("웹에서 빠지는 문서", d.removed)}
    ${msgs.join("")}
    <div class="wp-pre-acts">
      <button type="button" class="btn primary" data-wact="apply"${busy || (sameTime && !d.any) ? " disabled" : ""}>${busy ? "반영하는 중" : older ? "그래도 웹에 반영" : "웹에 반영"}</button>
      <button type="button" class="btn" data-wact="cancel"${busy ? " disabled" : ""}>취소</button>
    </div>`;
}
/* 글자 수로 나누되, 한 글자를 이루는 짝이 둘로 갈리지 않게 한다 */
function split(text, size) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    let j = Math.min(text.length, i + size);
    if (j < text.length) { const c = text.charCodeAt(j - 1); if (c >= 0xD800 && c <= 0xDBFF) j--; }
    out.push(text.slice(i, j));
    i = j;
  }
  return out;
}
async function applyPending() {
  const p = pending;
  if (!p || busy) return;
  busy = true; p.err = ""; renderPre();
  const text = JSON.stringify({ v: 1, exportedAt: p.data.exportedAt, programs: p.data.programs, docs: p.data.docs });
  const parts = split(text, PART);
  const snap = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const old = head;
  try {
    await Promise.all(parts.map((t, i) => setDoc(ref("p-" + snap + "-" + i), { kind: "part", snap, i, text: t })));
    await setDoc(ref("head"), { kind: "head", snap, parts: parts.length, exportedAt: p.data.exportedAt, appliedAt: new Date().toISOString(), nDocs: p.data.docs.length, nPrograms: p.data.programs.length });
  } catch (e) {
    console.error("[현황판] 반영 실패", e);
    busy = false;
    p.err = denied(e) ? "저장 공간에 쓸 권한이 없어 반영하지 못했습니다. 사이트를 만든 사람에게 알려 주세요." : "반영하지 못했습니다. 인터넷 연결을 확인하고 다시 눌러 주세요.";
    if (pending === p) renderPre();
    return;
  }
  busy = false;
  if (pending === p) pending = null;
  renderPre();
  note(`웹 현황판에 반영했습니다. 등록 문서 ${p.data.docs.length}건.`);
  /* 앞선 자료 조각은 더 쓰지 않으므로 지운다. 못 지워도 화면에는 영향이 없다. */
  if (old && old.snap && old.snap !== snap) for (let i = 0; i < (Number(old.parts) || 0); i++) deleteDoc(ref("p-" + old.snap + "-" + i)).catch(() => {});
}

/* ---------- 현황판 화면이 쓰는 기능 ---------- */
const MIME = { xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", csv: "text/csv;charset=utf-8", json: "application/json" };
/* 웹 게시판에서는 문서를 고치지 않는다. 고치는 길이 불려도 저장하지 않고 실패로 돌려준다. */
const refuse = async () => { throw Object.assign(new Error("웹 게시판은 보기 전용입니다"), { code: "not_granted" }); };
const noWrite = { set: refuse, delete: refuse };
const shim = {
  user: { id: async () => "web", can: async () => false },
  db: {
    collection: () => ({ onSnapshot(cb) { docsCb = cb; pushDocs(); return () => { docsCb = null; }; }, doc: () => noWrite }),
    doc: () => noWrite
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
window.claude = { use: name => Promise.resolve(shim[name] || null) };
window.__board = { programs: () => clone(data.programs) };

/* ---------- 시작 ---------- */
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
