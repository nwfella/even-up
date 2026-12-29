/* Assembles index.html from src/. No bundler, no dependencies, no minifier:
   the shipped file is the readable source with the core block spliced in.
   Run: node build.js */
"use strict";
const fs = require("fs");
const path = require("path");
const root = __dirname;
const read = (p) => fs.readFileSync(path.join(root, p), "utf8");

const shell = read("src/shell.html");
const parts = {
  "/*__CORE__*/": "/* CORE-START */\n" + read("src/perft_core.js").trimEnd() + "\n\n" + read("src/even_core.js").trimEnd() + "\n/* CORE-END */",
  "/*__APP__*/": read("src/app.js").trimEnd()
};

let out = shell;
for (const key of Object.keys(parts)) {
  if (out.indexOf(key) < 0) throw new Error("placeholder missing from shell: " + key);
  out = out.replace(key, () => parts[key]);
}
if (out.indexOf("/*__") >= 0) throw new Error("unreplaced placeholder left in output");

fs.writeFileSync(path.join(root, "index.html"), out);
console.log("index.html " + out.length + " bytes (" + out.split("\n").length + " lines)");
