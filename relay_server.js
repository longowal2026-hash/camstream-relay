const http = require("http");

const PORT = process.env.PORT || 8080;
const TOKEN = process.env.CAM_TOKEN || "19012";
const BOUND = "--csframe";

const cams = new Map();

function getCam(id) {
  let c = cams.get(id);
  if (!c) {
    c = {
      id,
      latestFrame: null,
      frameSeq: 0,
      pendingCmd: "none",
      lastSeen: 0,
      viewers: new Set(),
    };
    cams.set(id, c);
  }
  return c;
}

function broadcast(id, jpg) {
  const cam = getCam(id);
  cam.latestFrame = jpg;
  cam.frameSeq++;
  cam.lastSeen = Date.now();
  for (const res of cam.viewers) {
    try {
      res.write(
        `\r\n${BOUND}\r\nContent-Type: image/jpeg\r\nContent-Length: ${jpg.length}\r\n\r\n`
      );
      res.write(jpg);
    } catch {
      cam.viewers.delete(res);
    }
  }
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url || "/", "http://localhost");
  const urlPath = u.pathname;
  const camId = (u.searchParams.get("id") || "cam1").replace(/[^a-zA-Z0-9_-]/g, "_");
  const prefix = "/" + TOKEN;

  if (urlPath === "/") {
    res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
    return res.end("CamStream Relay OK\n");
  }

  if (!urlPath.startsWith(prefix)) {
    res.writeHead(404, { "Content-Type": "text/plain" });
    return res.end("404");
  }

  const sub = urlPath.slice(prefix.length);

  if (sub === "") {
    res.writeHead(302, { Location: prefix + "/" });
    return res.end();
  }

  if (sub === "/" && req.method === "GET") {
    const html = `<!doctype html><html><head><meta charset='utf-8'>
<meta name='viewport' content='width=device-width,initial-scale=1'>
<title>CamStream Multi</title><style>
*{box-sizing:border-box}
html,body{margin:0;background:#000;color:#7ef;font-family:monospace}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:6px}
.card{background:#091118;border:1px solid #1d3c4d;border-radius:6px;overflow:hidden;display:flex;flex-direction:column}
.card:only-child{grid-column:1/-1}
.card:only-child img.v{max-height:82vh}
.hdr{display:flex;justify-content:space-between;align-items:center;padding:5px 8px;font-size:12px;background:#0d1c28}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:6px;background:#555}
.on{background:#2f6}
img.v{width:100%;aspect-ratio:4/3;object-fit:contain;background:#000;display:block}
.bar{display:flex;gap:6px;padding:6px;flex-wrap:wrap}
a.b,button.b{background:#0a1a26;color:#7ef;border:1px solid #2a5;padding:6px 10px;text-decoration:none;border-radius:5px;font-size:12px;cursor:pointer;font-family:inherit}
.empty{padding:30px;text-align:center;color:#589;grid-column:1/-1}
</style></head><body>
<div id='grid' class='grid'><div class='empty'>Waiting for phones to connect...</div></div>
<script>
const known = new Set();
function addCard(id){
  if(known.has(id)) return;
  if(known.size===0) document.getElementById('grid').innerHTML='';
  known.add(id);
  const d=document.createElement('div');
  d.className='card';
  d.id='card-'+id;
  d.innerHTML=\`
    <div class='hdr'><span><i class='dot' id='dot-\${id}'></i>\${id}</span><span id='st-\${id}'>...</span></div>
    <img class='v' id='v-\${id}' src='stream?id=\${id}' onerror="setTimeout(()=>{this.src='stream?id=\${id}&x='+Date.now()},1500)">
    <div class='bar'>
      <button class='b' onclick="fetch('switch?id=\${id}')">Switch cam</button>
      <a class='b' href='snap?id=\${id}' target='_blank'>Snapshot</a>
      <button class='b' onclick="document.getElementById('v-\${id}').requestFullscreen()">Full</button>
    </div>\`;
  document.getElementById('grid').appendChild(d);
}
async function poll(){
  try{
    const r=await fetch('list',{cache:'no-store'});
    const arr=await r.json();
    for(const c of arr){
      addCard(c.id);
      const dot=document.getElementById('dot-'+c.id);
      const st=document.getElementById('st-'+c.id);
      if(dot) dot.className='dot '+(c.online?'on':'');
      if(st) st.textContent=c.online?'LIVE':'OFFLINE';
    }
  }catch(e){}
}
poll();
setInterval(poll,2500);
</script></body></html>`;
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    return res.end(html);
  }

  if (sub === "/list" && req.method === "GET") {
    const now = Date.now();
    const out = [];
    for (const c of cams.values()) {
      out.push({ id: c.id, online: now - c.lastSeen < 8000 });
    }
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify(out));
  }

  if (sub === "/push" && req.method === "POST") {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const buf = Buffer.concat(chunks);
      if (buf.length > 0) broadcast(camId, buf);
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("ok");
    });
    return;
  }

  if (sub === "/cmd" && req.method === "GET") {
    const cam = getCam(camId);
    cam.lastSeen = Date.now();
    const out = cam.pendingCmd;
    cam.pendingCmd = "none";
    res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    return res.end(out);
  }

  if (sub === "/switch" && req.method === "GET") {
    const cam = getCam(camId);
    cam.pendingCmd = "switch";
    res.writeHead(200, { "Content-Type": "text/plain" });
    return res.end("ok");
  }

  if (sub === "/snap" && req.method === "GET") {
    const cam = getCam(camId);
    if (!cam.latestFrame) {
      res.writeHead(503, { "Content-Type": "text/plain" });
      return res.end("no frame yet");
    }
    res.writeHead(200, {
      "Content-Type": "image/jpeg",
      "Content-Length": cam.latestFrame.length,
      "Cache-Control": "no-store",
    });
    return res.end(cam.latestFrame);
  }

  if (sub === "/stream" && req.method === "GET") {
    const cam = getCam(camId);
    res.writeHead(200, {
      "Content-Type": `multipart/x-mixed-replace; boundary=${BOUND}`,
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      Connection: "close",
    });
    cam.viewers.add(res);
    if (cam.latestFrame) {
      try {
        res.write(
          `\r\n${BOUND}\r\nContent-Type: image/jpeg\r\nContent-Length: ${cam.latestFrame.length}\r\n\r\n`
        );
        res.write(cam.latestFrame);
      } catch {}
    }
    req.on("close", () => cam.viewers.delete(res));
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("404");
});

server.listen(PORT, () => {
  console.log(`CamStream Multi Relay listening on port ${PORT} (token: ${TOKEN})`);
});
