import { isle } from "./api.mjs";

/* /api/* -> uygulama sunucusu; /sunger ve /plaka -> app.html; gerisi statik dosya */
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname.startsWith("/api/")) return isle(req, env);
    if (u.pathname === "/sunger" || u.pathname === "/plaka") {
      let r = await env.ASSETS.fetch(new Request(new URL("/app.html", u), { headers: req.headers }));
      for (let i = 0; i < 3 && r.status >= 300 && r.status < 400 && r.headers.get("location"); i++) {
        r = await env.ASSETS.fetch(new Request(new URL(r.headers.get("location"), u), { headers: req.headers }));
      }
      return r;
    }
    return env.ASSETS.fetch(req);
  },
};
