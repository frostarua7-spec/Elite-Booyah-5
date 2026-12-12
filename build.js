const fs = require("fs");
const path = require("path");

const root = __dirname;
const output = path.join(root, "dist");
const files = ["index.html", "styles.css", "app.js", "supabase-config.js", "manifest.json", "favicon.svg"];

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });

for (const filename of files) {
  fs.copyFileSync(path.join(root, filename), path.join(output, filename));
}

console.log(`Built ${files.length} files into dist/`);
