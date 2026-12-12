const http = require("http");
const fs = require("fs");
const path = require("path");

const root = process.env.NODE_ENV === "production"
  ? path.join(__dirname, "dist")
  : __dirname;
const types = {
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};

http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, "http://localhost").pathname);
  if (pathname === "/favicon.ico") {
    res.writeHead(302, { "Location": "/favicon.svg" });
    res.end();
    return;
  }
  const requested = pathname === "/" ? "/index.html" : pathname;
  const file = path.resolve(root, "." + requested);
  const relative = path.relative(root, file);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    res.writeHead(403).end("Forbidden");
    return;
  }
  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
}).listen(process.env.PORT || 3000, "0.0.0.0", () => {
  console.log(`Elite Booyah running at http://localhost:${process.env.PORT || 3000}`);
});
