import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const BASE = "/chief-hyrox-app/";
const DIST = new URL("../dist", import.meta.url).pathname;
const CACHE = "chiefs-hyrox-v3";

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

const files = walk(DIST)
  .map((file) => relative(DIST, file).split("\\").join("/"))
  .filter((file) => file !== "sw.js")
  .sort();

const precache = [
  BASE,
  BASE + "index.html",
  ...files.map((file) => BASE + file),
];

const unique = [...new Set(precache)];

const source = `const CACHE = ${JSON.stringify(CACHE)};
const BASE = ${JSON.stringify(BASE)};
const ASSETS = ${JSON.stringify(unique, null, 2)};

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(BASE)) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req).then((cached) => cached || caches.match(BASE + "index.html") || caches.match(BASE))
      )
  );
});
`;

writeFileSync(join(DIST, "sw.js"), source);
console.log(`Wrote dist/sw.js with ${unique.length} precache entries under ${BASE}`);
