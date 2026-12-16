/*
 * 혁신지원사업 집행 현황판 — 문서 읽기 중계 서버 (Cloudflare Worker)
 *
 * 웹 현황판(GitHub Pages)이 캡처·PDF를 Claude에게 읽힐 때 이 서버를 거친다.
 * Claude API 키는 이 서버의 비밀값에만 있고, 웹 페이지나 저장 공간에는 두지 않는다.
 *
 * 비밀값(Settings → Variables and Secrets, 종류는 Secret)
 *   ANTHROPIC_API_KEY  Claude Console에서 만든 API 키
 *   TEAM_PASS          웹 현황판의 팀 암호(바꾸면 여기도 같이 바꾼다)
 * 선택 값
 *   ALLOWED_ORIGIN     허용할 사이트 주소. 쉼표로 여러 개. 없으면 https://ghuinno26.github.io
 *
 * 요청 본문은 풀어 보지 않고 그대로 넘긴다(무료 요금제의 CPU 시간 안에 들어가게 하려고).
 * 쓰는 양의 상한은 Claude Console 작업 공간(workspace)의 월 사용 한도로 건다.
 */

const API = "https://api.anthropic.com/v1/messages";
const SALT = "jiphaeng-board|";          // 웹 현황판이 팀 암호에서 팀 코드를 만들 때 쓰는 값과 같아야 한다
const MAX_BYTES = 30 * 1024 * 1024;

function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, x-team-code",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function reply(status, type, message, cors) {
  return new Response(JSON.stringify({ type: "error", error: { type, message, relay: true } }), {
    status,
    headers: Object.assign({ "content-type": "application/json; charset=utf-8" }, cors || {})
  });
}
async function teamCode(pass) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(SALT + String(pass).normalize("NFKC")));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, "0")).join("");
}
function sameText(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let x = 0;
  for (let i = 0; i < a.length; i++) x |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return x === 0;
}

export default {
  async fetch(request, env) {
    const allowed = String(env.ALLOWED_ORIGIN || "https://ghuinno26.github.io").split(",").map(s => s.trim()).filter(Boolean);
    const origin = request.headers.get("Origin") || "";
    const cors = allowed.includes(origin) ? corsHeaders(origin) : null;
    const url = new URL(request.url);

    if (request.method === "OPTIONS") return new Response(null, { status: cors ? 204 : 403, headers: cors || {} });
    if (!cors) return reply(403, "relay_origin", "이 사이트 주소에서 온 요청은 받지 않습니다.", null);
    if (!env.ANTHROPIC_API_KEY || !env.TEAM_PASS) return reply(500, "relay_setup", "중계 서버의 비밀값(ANTHROPIC_API_KEY, TEAM_PASS)이 아직 없습니다.", cors);

    const want = await teamCode(env.TEAM_PASS);
    if (!sameText(request.headers.get("x-team-code") || "", want)) return reply(401, "relay_auth", "팀 암호가 중계 서버에 넣은 값과 다릅니다.", cors);

    // 연결 시험: 팀 암호까지 맞으면 ok
    if (request.method === "GET" && url.pathname === "/ping") {
      return new Response(JSON.stringify({ ok: true }), { headers: Object.assign({ "content-type": "application/json" }, cors) });
    }
    if (request.method !== "POST" || url.pathname !== "/v1/messages") return reply(404, "relay_path", "없는 주소입니다.", cors);

    const len = Number(request.headers.get("content-length") || 0);
    if (!len) return reply(411, "relay_size", "요청 크기를 알 수 없습니다.", cors);
    if (len > MAX_BYTES) return reply(413, "relay_size", "올린 문서가 너무 큽니다.", cors);

    let up;
    try {
      up = await fetch(API, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01" },
        body: request.body
      });
    } catch (e) {
      return reply(502, "relay_upstream", "Claude API에 연결하지 못했습니다.", cors);
    }
    const headers = new Headers(cors);
    headers.set("content-type", up.headers.get("content-type") || "application/json");
    return new Response(up.body, { status: up.status, headers });
  }
};
