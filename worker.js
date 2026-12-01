const DEFAULT_ADMIN_PASSWORD = "5274100";
const NEIR_API_URL = "https://neir.btrc.gov.bd/services/NEIRPortalService/api/imei-status-check";
const IMEI_INFO_API_URL = "https://dash.imei.info/api/check/0/";
const IMEI_INFO_API_KEY = "f43f0d0c-27b0-408a-abd0-585fabea6adf";

const CHANNEL_URL = "https://t.me/CobraX_Empire";
const CHANNEL_HANDLE = "@CobraX_Expire";
const API_OWNER = "@XrootCodeX";
const DEVELOPER = "@MehediSanix";

const KV_STATE_KEY = "neir_panel_state_v1";

const MEMORY_STATE = {
  apiEnabled: true,
  totalRequests: 0,
  successRequests: 0,
  failedRequests: 0,
  blockedRequests: 0,
  uniqueClients: {},
  channelUsage: {},
  queriedImeis: {},
  recentLogs: []
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const pathname = url.pathname;

    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, x-admin-password"
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders });
    }

    const jsonResponse = (data, status = 200) => {
      return new Response(JSON.stringify(data, null, 2), {
        status,
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "no-store",
          ...corsHeaders
        }
      });
    };

    const htmlResponse = (html, status = 200) => {
      return new Response(html, {
        status,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          ...corsHeaders
        }
      });
    };

    const kv = env && env.API_KV ? env.API_KV : null;
    const adminPass = (env && env.ADMIN_PASSWORD) ? String(env.ADMIN_PASSWORD) : DEFAULT_ADMIN_PASSWORD;
    const imeiInfoKey = (env && env.IMEI_API_KEY) ? String(env.IMEI_API_KEY) : IMEI_INFO_API_KEY;

    if (pathname.startsWith("/photo/") && request.method === "GET") {
      const fileName = pathname.replace("/photo/", "").trim();
      const imeiPart = fileName.replace(/\.jpg$/i, "");
      if (kv && imeiPart) {
        const cachedImg = await kv.get(`neir_photo_${imeiPart}`, { type: "arrayBuffer" });
        if (cachedImg) {
          return new Response(cachedImg, {
            status: 200,
            headers: {
              "Content-Type": "image/jpeg",
              "Cache-Control": "public, max-age=86400",
              ...corsHeaders
            }
          });
        }
      }
      return new Response("Photo not found in cache", { status: 404, headers: corsHeaders });
    }

    const state = await loadState(kv);

    if (pathname === "/admin" && request.method === "GET") {
      return htmlResponse(renderAdminPanelHtml(state.apiEnabled), 200);
    }

    if (pathname.startsWith("/admin/api/")) {
      const providedPass = request.headers.get("x-admin-password") || "";
      let bodyData = {};
      if (request.method === "POST") {
        try {
          bodyData = await request.json();
        } catch {
          bodyData = {};
        }
      }

      const authPass = providedPass || bodyData.password || "";
      if (!authPass || authPass !== adminPass) {
        return jsonResponse({
          status: false,
          error: "ভুল পাসওয়ার্ড! সঠিক এডমিন পাসওয়ার্ড দিন।",
          Api_Owner: API_OWNER,
          Telegram: CHANNEL_HANDLE,
          Developer: DEVELOPER
        }, 401);
      }

      if (pathname === "/admin/api/stats" && request.method === "GET") {
        return jsonResponse({
          apiEnabled: state.apiEnabled,
          storageMode: kv ? "Cloudflare KV (Persistent + Photo Cache)" : "Worker Memory",
          totalRequests: state.totalRequests,
          successRequests: state.successRequests,
          failedRequests: state.failedRequests,
          blockedRequests: state.blockedRequests,
          uniqueClientsCount: Object.keys(state.uniqueClients).length,
          channelsCount: Object.keys(state.channelUsage).length,
          queriedCount: Object.keys(state.queriedImeis).length,
          clients: sortTop(state.uniqueClients, "requests", 40),
          channels: sortTop(state.channelUsage, "requests", 40),
          topImeis: sortTop(state.queriedImeis, "count", 30),
          recentLogs: state.recentLogs.slice(0, 60)
        }, 200);
      }

      if (pathname === "/admin/api/toggle" && request.method === "POST") {
        state.apiEnabled = typeof bodyData.enabled === "boolean" ? bodyData.enabled : !state.apiEnabled;
        await saveState(kv, state);
        return jsonResponse({
          ok: true,
          apiEnabled: state.apiEnabled,
          message: state.apiEnabled ? "API চালু (ONLINE) করা হয়েছে।" : "API বন্ধ (OFFLINE) করা হয়েছে।"
        }, 200);
      }

      if (pathname === "/admin/api/reset" && request.method === "POST") {
        state.totalRequests = 0;
        state.successRequests = 0;
        state.failedRequests = 0;
        state.blockedRequests = 0;
        state.uniqueClients = {};
        state.channelUsage = {};
        state.queriedImeis = {};
        state.recentLogs = [];
        await saveState(kv, state);
        return jsonResponse({ ok: true, message: "সমস্ত স্ট্যাটস ও লগ রিসেট করা হয়েছে।" }, 200);
      }

      return jsonResponse({ error: "Admin endpoint not found." }, 404);
    }

    const clientIp =
      request.headers.get("cf-connecting-ip") ||
      (request.headers.get("x-forwarded-for") || "").split(",")[0].trim() ||
      "unknown";
    const referer = request.headers.get("referer") || "";
    const channelHint = extractChannelHint(url, request.headers, referer);
    const cfInfo = request.cf || {};
    const country = cfInfo.country || "Unknown";
    const isp = cfInfo.asOrganization || "Unknown ISP";

    const imei = (url.searchParams.get("imei") || "").trim();

    if (!state.apiEnabled) {
      state.totalRequests += 1;
      state.blockedRequests += 1;
      recordAnalytics(state, {
        ip: clientIp,
        country,
        isp,
        channelHint,
        imei: imei || "-",
        status: "OFFLINE_BLOCKED"
      });
      await saveState(kv, state);

      const wantsJson =
        url.searchParams.get("format") === "json" ||
        ((request.headers.get("accept") || "").includes("application/json") &&
          !(request.headers.get("accept") || "").includes("text/html"));

      if (wantsJson) {
        return jsonResponse({
          status: false,
          error: "API সাময়িকভাবে বন্ধ রাখা হয়েছে",
          reason: "কপিবাজরা আমাদের API নিয়ে নিজেদের চ্যানেলে ব্যবহার করছিল, যার কারণে এটি সাময়িকভাবে বন্ধ করা হলো।",
          channel: CHANNEL_URL,
          Api_Owner: API_OWNER,
          Telegram: CHANNEL_HANDLE,
          Developer: DEVELOPER
        }, 503);
      }

      return htmlResponse(renderApiDisabledHtml(), 503);
    }

    if (!imei) {
      state.totalRequests += 1;
      state.failedRequests += 1;
      recordAnalytics(state, {
        ip: clientIp,
        country,
        isp,
        channelHint,
        imei: "-",
        status: "MISSING_IMEI"
      });
      await saveState(kv, state);

      return jsonResponse({
        status: false,
        message: "IMEI parameter missing",
        Api_Owner: API_OWNER,
        Telegram: CHANNEL_HANDLE,
        Developer: DEVELOPER
      }, 400);
    }

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      const neirResp = await fetch(NEIR_API_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "User-Agent": "Mozilla/5.0"
        },
        body: JSON.stringify({ imei }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);

      const httpCode = neirResp.status;
      const rawText = await neirResp.text();

      let neirData = {};
      try {
        neirData = JSON.parse(rawText);
      } catch {
        neirData = {};
      }

      const code = (neirData && neirData.replyMessage && neirData.replyMessage.msg)
        ? String(neirData.replyMessage.msg).trim()
        : "UNKNOWN";

      let statusText = "Unknown";
      let statusMsg = "ডিভাইস স্ট্যাটাস অজানা";

      if (code === "WL") {
        statusText = "Registered";
        statusMsg = "এই ডিভাইসটি বাংলাদেশে বৈধভাবে রেজিস্টার্ড আছে";
      } else if (code === "NF") {
        statusText = "Not Registered";
        statusMsg = "এই ডিভাইসটি বাংলাদেশে রেজিস্টার্ড নয় / নিবন্ধিত না";
      }

      let brand = null;
      let model = null;
      let photoUrl = null;
      const deviceSpecs = {};

      try {
        const infoUrl = `${IMEI_INFO_API_URL}?imei=${encodeURIComponent(imei)}&API_KEY=${encodeURIComponent(imeiInfoKey)}`;
        const infoResp = await fetch(infoUrl, {
          method: "GET",
          headers: {
            "User-Agent": "okhttp/4.9.2",
            "Accept": "application/json"
          }
        });
        if (infoResp.ok) {
          const infoJson = await infoResp.json();
          const header = (infoJson && infoJson.result && infoJson.result.header) ? infoJson.result.header : null;
          const items = (infoJson && infoJson.result && Array.isArray(infoJson.result.items)) ? infoJson.result.items : [];

          if (header) {
            brand = header.brand || null;
            model = header.model || null;
            photoUrl = header.photo || null;
          }

          for (const item of items) {
            if (item && item.role === "item" && item.title) {
              const k = String(item.title).trim();
              let v = item.content;
              if (v === "True") v = "Yes";
              if (v === "False") v = "No";
              deviceSpecs[k] = v;
            }
          }
        }
      } catch {
      }

      let finalPhoto = photoUrl;
      if (photoUrl && kv) {
        const kvPhotoKey = `neir_photo_${imei}`;
        const existingPhoto = await kv.get(kvPhotoKey, { type: "arrayBuffer" });
        if (existingPhoto) {
          finalPhoto = `${url.origin}/photo/${encodeURIComponent(imei)}.jpg`;
        } else {
          try {
            const imgResp = await fetch(photoUrl);
            if (imgResp.ok) {
              const imgBuf = await imgResp.arrayBuffer();
              await kv.put(kvPhotoKey, imgBuf);
              finalPhoto = `${url.origin}/photo/${encodeURIComponent(imei)}.jpg`;
            }
          } catch {
            finalPhoto = photoUrl;
          }
        }
      }

      const reportText = [
        `NEIR IMEI REPORT`,
        `IMEI: ${imei}`,
        `Status: ${statusText} (${code})`,
        `Details: ${statusMsg}`,
        brand ? `Brand: ${brand}` : null,
        model ? `Model: ${model}` : null,
        finalPhoto ? `Photo: ${finalPhoto}` : null
      ].filter(Boolean).join("\n");

      const payload = {
        status: true,
        http_code: httpCode,
        imei: imei,
        device_status_code: code,
        device_status: statusText,
        device_status_message: statusMsg,
        brand: brand,
        model: model,
        photo: finalPhoto,
        report: reportText,
        specs: deviceSpecs,
        success: Boolean(neirData && neirData.success),
        Api_Owner: API_OWNER,
        Telegram: CHANNEL_HANDLE,
        Developer: DEVELOPER
      };

      state.totalRequests += 1;
      state.successRequests += 1;
      recordAnalytics(state, {
        ip: clientIp,
        country,
        isp,
        channelHint,
        imei,
        status: code
      });
      await saveState(kv, state);

      return jsonResponse(payload, 200);

    } catch (error) {
      state.totalRequests += 1;
      state.failedRequests += 1;
      recordAnalytics(state, {
        ip: clientIp,
        country,
        isp,
        channelHint,
        imei,
        status: "FETCH_ERROR"
      });
      await saveState(kv, state);

      return jsonResponse({
        status: false,
        error: error && error.name === "AbortError" ? "Request timeout" : (error.message || "Request failed"),
        Api_Owner: API_OWNER,
        Telegram: CHANNEL_HANDLE,
        Developer: DEVELOPER
      }, 500);
    }
  }
};

async function loadState(kv) {
  if (kv) {
    try {
      const saved = await kv.get(KV_STATE_KEY, { type: "json" });
      if (saved && typeof saved === "object") {
        return {
          apiEnabled: typeof saved.apiEnabled === "boolean" ? saved.apiEnabled : true,
          totalRequests: Number(saved.totalRequests) || 0,
          successRequests: Number(saved.successRequests) || 0,
          failedRequests: Number(saved.failedRequests) || 0,
          blockedRequests: Number(saved.blockedRequests) || 0,
          uniqueClients: saved.uniqueClients && typeof saved.uniqueClients === "object" ? saved.uniqueClients : {},
          channelUsage: saved.channelUsage && typeof saved.channelUsage === "object" ? saved.channelUsage : {},
          queriedImeis: saved.queriedImeis && typeof saved.queriedImeis === "object" ? saved.queriedImeis : {},
          recentLogs: Array.isArray(saved.recentLogs) ? saved.recentLogs : []
        };
      }
    } catch {
    }
  }
  return MEMORY_STATE;
}

async function saveState(kv, state) {
  MEMORY_STATE.apiEnabled = state.apiEnabled;
  MEMORY_STATE.totalRequests = state.totalRequests;
  MEMORY_STATE.successRequests = state.successRequests;
  MEMORY_STATE.failedRequests = state.failedRequests;
  MEMORY_STATE.blockedRequests = state.blockedRequests;
  MEMORY_STATE.uniqueClients = state.uniqueClients;
  MEMORY_STATE.channelUsage = state.channelUsage;
  MEMORY_STATE.queriedImeis = state.queriedImeis;
  MEMORY_STATE.recentLogs = state.recentLogs.slice(0, 60);

  if (kv) {
    try {
      await kv.put(KV_STATE_KEY, JSON.stringify(MEMORY_STATE));
    } catch {
    }
  }
}

function extractChannelHint(urlObj, headers, referer) {
  const explicit =
    urlObj.searchParams.get("channel") ||
    urlObj.searchParams.get("source") ||
    urlObj.searchParams.get("ref") ||
    headers.get("x-channel") ||
    "";

  if (explicit.trim()) {
    return explicit.trim().slice(0, 80);
  }

  if (referer) {
    try {
      const refUrl = new URL(referer);
      return `${refUrl.hostname}${refUrl.pathname}`.slice(0, 80);
    } catch {
      return referer.slice(0, 80);
    }
  }

  return "Direct / Bot Request";
}

function recordAnalytics(state, info) {
  const nowIso = new Date().toISOString();

  if (!state.uniqueClients[info.ip]) {
    state.uniqueClients[info.ip] = {
      ip: info.ip,
      country: info.country,
      isp: info.isp,
      requests: 0,
      lastSeen: nowIso,
      lastChannel: info.channelHint
    };
  }
  state.uniqueClients[info.ip].requests += 1;
  state.uniqueClients[info.ip].lastSeen = nowIso;
  state.uniqueClients[info.ip].lastChannel = info.channelHint;
  if (info.country && info.country !== "Unknown") state.uniqueClients[info.ip].country = info.country;
  if (info.isp && info.isp !== "Unknown ISP") state.uniqueClients[info.ip].isp = info.isp;

  if (!state.channelUsage[info.channelHint]) {
    state.channelUsage[info.channelHint] = {
      channel: info.channelHint,
      requests: 0,
      lastUsed: nowIso
    };
  }
  state.channelUsage[info.channelHint].requests += 1;
  state.channelUsage[info.channelHint].lastUsed = nowIso;

  if (info.imei && info.imei !== "-") {
    if (!state.queriedImeis[info.imei]) {
      state.queriedImeis[info.imei] = {
        imei: info.imei,
        count: 0,
        lastStatus: info.status,
        lastSeen: nowIso
      };
    }
    state.queriedImeis[info.imei].count += 1;
    state.queriedImeis[info.imei].lastStatus = info.status;
    state.queriedImeis[info.imei].lastSeen = nowIso;
  }

  state.recentLogs.unshift({
    time: nowIso,
    ip: info.ip,
    country: info.country,
    channel: info.channelHint,
    imei: info.imei || "-",
    status: info.status
  });
  if (state.recentLogs.length > 60) {
    state.recentLogs.length = 60;
  }
}

function sortTop(obj, key, limit) {
  return Object.values(obj)
    .sort((a, b) => (b[key] || 0) - (a[key] || 0))
    .slice(0, limit);
}

function renderApiDisabledHtml() {
  return `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Notice • API সাময়িকভাবে বন্ধ রাখা হয়েছে</title>
  <style>
    body { font-family: sans-serif; background: #05080b; color: #eef6f1; display:flex; align-items:center; justify-content:center; min-height:100vh; margin:0; padding:20px; }
    .card { max-width:440px; width:100%; background:#0b1214; border:1px solid rgba(245,178,53,0.4); border-radius:20px; padding:28px; text-align:center; }
    h1 { font-size:22px; margin-bottom:12px; }
    p { font-size:14px; color:#c8d8cf; line-height:1.6; margin-bottom:18px; }
    a.btn { display:inline-block; padding:12px 18px; border-radius:12px; background:#f5b235; color:#151003; text-decoration:none; font-weight:bold; }
  </style>
</head>
<body>
  <div class="card">
    <h1>API সাময়িকভাবে বন্ধ রাখা হয়েছে</h1>
    <p>কপিবাজরা আমাদের API নিয়ে নিজেদের চ্যানেলে ব্যবহার করছিল, যার কারণে এটি সাময়িকভাবে বন্ধ করা হলো।</p>
    <a class="btn" href="${CHANNEL_URL}" target="_blank" rel="noopener noreferrer">অফিসিয়াল চ্যানেলে জয়েন করুন</a>
  </div>
</body>
</html>`;
}

function renderAdminPanelHtml(initialEnabled) {
  return `<!DOCTYPE html>
<html lang="bn">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Admin Panel • NEIR IMEI API</title>
  <style>
    body { font-family: sans-serif; background: #050811; color: #e8eeff; padding: 18px; margin: 0; }
    .wrap { max-width: 1000px; margin: 0 auto; }
    .panel { background: #0c1222; border: 1px solid rgba(0,229,255,0.25); border-radius: 16px; padding: 18px; margin-bottom: 16px; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    input { flex: 1; min-width: 180px; padding: 10px; border-radius: 8px; border: 1px solid #334155; background: #080c18; color: #fff; }
    button { padding: 10px 14px; border: none; border-radius: 8px; font-weight: bold; cursor: pointer; }
    .btn-p { background: #00d4ff; color: #051018; }
    .btn-on { background: #00e676; color: #04180c; }
    .btn-off { background: #ff4757; color: #fff; }
    .btn-g { background: #1e293b; color: #fff; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th, td { text-align: left; padding: 8px; border-bottom: 1px solid #1e293b; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="panel">
      <h2>NEIR IMEI API ADMIN PANEL (${CHANNEL_HANDLE})</h2>
      <div class="row">
        <input type="password" id="adminPass" placeholder="Admin Password দিন..." />
        <button class="btn-p" onclick="loadStats()">Login & Refresh</button>
        <button id="toggleBtn" class="${initialEnabled ? 'btn-off' : 'btn-on'}" onclick="toggleApi()">
          ${initialEnabled ? 'API বন্ধ করুন (OFF)' : 'API চালু করুন (ON)'}
        </button>
        <button class="btn-g" onclick="resetStats()">Reset Stats</button>
      </div>
      <div id="summaryText">Status: ${initialEnabled ? 'ONLINE' : 'OFFLINE'} | Total: 0 | Success: 0 | Failed: 0 | Blocked: 0</div>
    </div>
    <div class="panel">
      <h3>Recent Logs</h3>
      <table>
        <thead><tr><th>Time</th><th>IP</th><th>IMEI</th><th>Channel</th><th>Status</th></tr></thead>
        <tbody id="logsBody"></tbody>
      </table>
    </div>
  </div>
  <script>
    function getPass() { return document.getElementById("adminPass").value.trim(); }
    async function loadStats() {
      const pass = getPass();
      if (!pass) return alert("Password দিন");
      const res = await fetch("/admin/api/stats", { headers: { "x-admin-password": pass } });
      const data = await res.json();
      if (!res.ok) return alert(data.error || "Error");
      document.getElementById("summaryText").textContent =
        "Status: " + (data.apiEnabled ? "ONLINE" : "OFFLINE") +
        " | Total: " + data.totalRequests +
        " | Success: " + data.successRequests +
        " | Failed: " + data.failedRequests +
        " | Blocked: " + data.blockedRequests;
      const tb = document.getElementById("logsBody");
      tb.innerHTML = (data.recentLogs || []).map(l =>
        "<tr><td>" + (l.time || "").slice(0, 19) + "</td><td>" + l.ip + "</td><td>" + l.imei + "</td><td>" + l.channel + "</td><td>" + l.status + "</td></tr>"
      ).join("") || "<tr><td colspan='5'>No logs</td></tr>";
    }
    async function toggleApi() {
      const pass = getPass();
      if (!pass) return alert("Password দিন");
      await fetch("/admin/api/toggle", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": pass }, body: "{}" });
      loadStats();
    }
    async function resetStats() {
      const pass = getPass();
      if (!pass) return alert("Password দিন");
      await fetch("/admin/api/reset", { method: "POST", headers: { "Content-Type": "application/json", "x-admin-password": pass }, body: "{}" });
      loadStats();
    }
  </script>
</body>
</html>`;
}
