// Call a /api/sync/package endpoint from inside the web container (used by scripts/sync-data.sh):
//   docker compose exec -T web node - METHOD PATH [BODY_FILE] < scripts/package-api.cjs
// Authenticates with the container's own AUTH_SECRET; prints the response body. Plain http without a timeout:
// building or importing a large package can take longer than fetch() waits for response headers.
const http = require("node:http");
const fs = require("node:fs");
const [method, path, bodyFile] = process.argv.slice(2);
const body = bodyFile ? fs.readFileSync(bodyFile) : null;
const req = http.request(
  { host: "127.0.0.1", port: process.env.PORT || 3000, method, path, headers: { "x-internal-key": process.env.AUTH_SECRET, ...(body ? { "content-type": "application/json", "content-length": body.length } : {}) } },
  (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (res.statusCode >= 400) {
        let msg = text;
        try { msg = JSON.parse(text).error || text; } catch {}
        process.stderr.write(`${msg}\n`);
        process.exit(res.statusCode === 400 ? 3 : 1);
      }
      process.stdout.write(text);
    });
  },
);
req.on("error", (e) => { process.stderr.write(`${e.message}\n`); process.exit(1); });
req.setTimeout(0);
if (body) req.write(body);
req.end();
