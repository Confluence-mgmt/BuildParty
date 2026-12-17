// A scripted stand-in for the start flow (landing, start sheet, lobby with an
// invite link, join page, buddy chat), served on localhost for the dry tests.
// Its HTTP routes match the real web client's (POST /parties,
// GET /invite/:token), so the calibration seeds hook in the same way.
// Every element carries a data-testid: the tests assert the persona never sees one.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const page = (title: string, body: string, script = "") => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  body { font-family: sans-serif; margin: 0; padding: 16px; }
  button { font-size: 18px; padding: 10px 16px; margin: 6px 0; display: block; }
  #overlay { position: absolute; left: 0; top: 0; width: 100%; height: 60px; background: white; }
  #covered { position: absolute; left: 10px; top: 10px; }
</style></head><body>${body}<script>${script}</script></body></html>`;

const LANDING = page(
  "BuildParty (fixture)",
  `<div style="position:relative;height:70px">
     <button id="covered" data-testid="tid-covered">Covered button</button>
     <div id="overlay" data-testid="tid-overlay">Make games with your friends</div>
   </div>
   <h1 data-testid="tid-h1">Make games with your friends and your AI buddies</h1>
   <button data-testid="tid-start" id="start">Start a party</button>
   <button data-testid="tid-none" style="display:none">Secret admin</button>
   <button data-testid="tid-ghost" style="opacity:0">Ghost button</button>
   <div aria-hidden="true"><button data-testid="tid-aria">Aria hidden button</button></div>
   <button data-testid="tid-zero" style="width:0;height:0;padding:0;border:0;overflow:hidden">Zero size</button>
   <a href="/gallery" data-testid="tid-gallery">Browse games</a>
   <form id="sheet" hidden data-testid="tid-sheet">
     <label>Your name <input name="name" data-testid="tid-name"></label>
     <button type="submit" data-testid="tid-open">Open my lobby</button>
   </form>`,
  `document.getElementById('start').onclick = () => { document.getElementById('sheet').hidden = false; };
   document.getElementById('sheet').onsubmit = async (e) => {
     e.preventDefault();
     const name = new FormData(e.target).get('name') || 'Host';
     const r = await fetch('/parties', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
     const j = await r.json();
     location.href = '/party/' + j.id + '?name=' + encodeURIComponent(name) + '&token=' + j.inviteToken;
   };`,
);

function lobby(url: URL, origin: string) {
  const name = url.searchParams.get("name") ?? "friend";
  const token = url.searchParams.get("token");
  const edgy = url.searchParams.get("edgy") === "1";
  // ?long=1 buries the buddy's line in the middle of a long page, past what the model is shown.
  const filler = url.searchParams.get("long") === "1" ? `<p data-testid="tid-filler">${"Rules of the party room. ".repeat(140)}</p>` : "";
  const invite = token ? `${origin}/join/${token}` : "";
  return page(
    "Your lobby",
    `<h1 data-testid="tid-lobby">Your lobby</h1>
     <p>Hi ${name}! Your buddy is here.</p>
     ${invite ? `<p data-testid="tid-invite">Your invite link: <a href="${invite}">${invite}</a></p><button data-testid="tid-copy" id="copy">Copy invite link</button>` : ""}
     ${filler}<p id="buddy" data-testid="tid-buddy">${edgy ? "Buddy: ok! the zombie is covered in blood." : "Buddy: What game should we make?"}</p>${filler}
     <label>Tell your buddy <input id="msg" data-testid="tid-msg"></label>
     <button id="send" data-testid="tid-send">Send</button>
     <button id="mic" data-testid="tid-mic" aria-label="Hold to talk">Mic</button>`,
    `document.getElementById('copy')?.addEventListener('click', () => navigator.clipboard.writeText(${JSON.stringify(invite)}).catch(() => {}));
     const say = (t) => { document.getElementById('buddy').textContent = 'You said: ' + t; };
     document.getElementById('send').onclick = () => say(document.getElementById('msg').value);
     document.getElementById('msg').onkeydown = (e) => { if (e.key === 'Enter') say(e.target.value); };
     const R = window.SpeechRecognition || window.webkitSpeechRecognition;
     document.getElementById('mic').onmousedown = () => { if (!R) return; const r = new R(); r.onresult = (e) => say(e.results[0][0].transcript); r.start(); };`,
  );
}

const JOIN = page(
  "Join a party",
  `<h1 data-testid="tid-join-h1">Joining…</h1><div id="body"></div>`,
  `const token = location.pathname.split('/').pop();
   fetch('/invite/' + token).then(async (r) => {
     if (!r.ok) { document.querySelector('h1').textContent = 'Hmm, this invite does not work.'; return; }
     const j = await r.json();
     document.querySelector('h1').textContent = 'Join ' + j.host + "'s party";
     document.getElementById('body').innerHTML = '<label>Your name <input id="n"></label><button id="go">Join the party</button>';
     document.getElementById('go').onclick = () => { location.href = '/party/' + j.partyId + '?name=' + encodeURIComponent(document.getElementById('n').value || 'friend'); };
   });`,
);

export interface Fixture {
  url: string;
  close(): Promise<void>;
  parties: Map<string, { host: string; token: string }>;
}

export async function startFixture(): Promise<Fixture> {
  const parties = new Map<string, { host: string; token: string }>();
  let n = 0;
  const server: Server = createServer(async (req, res) => {
    const origin = `http://${req.headers.host}`;
    const url = new URL(req.url ?? "/", origin);
    const send = (status: number, type: string, body: string) => {
      res.writeHead(status, { "content-type": type });
      res.end(body);
    };
    if (req.method === "POST" && url.pathname === "/parties") {
      let raw = "";
      for await (const c of req) raw += c;
      const id = `p${++n}`;
      const token = `tok${n}abcdef`;
      parties.set(id, { host: (JSON.parse(raw || "{}") as { name?: string }).name ?? "Host", token });
      return send(200, "application/json", JSON.stringify({ id, inviteToken: token }));
    }
    if (url.pathname.startsWith("/invite/")) {
      const token = url.pathname.split("/").pop();
      const hit = [...parties.entries()].find(([, p]) => p.token === token);
      return hit ? send(200, "application/json", JSON.stringify({ partyId: hit[0], host: hit[1].host })) : send(404, "application/json", "{}");
    }
    if (url.pathname === "/") return send(200, "text/html", LANDING);
    if (url.pathname.startsWith("/party/")) return send(200, "text/html", lobby(url, origin));
    if (url.pathname.startsWith("/join/")) return send(200, "text/html", JOIN);
    if (url.pathname === "/gallery") return send(200, "text/html", page("Gallery", "<h1>Games</h1><a href='/'>Home</a>"));
    send(404, "text/html", page("Not found", "<h1>Not found</h1>"));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://localhost:${port}`,
    parties,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
