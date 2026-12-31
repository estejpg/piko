// Zips only the files Chrome needs, ready for the Web Store or sharing.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const { version } = JSON.parse(fs.readFileSync("manifest.json", "utf8"));
const output = `dist/piko-${version}.zip`;
fs.mkdirSync("dist", { recursive: true });
fs.rmSync(output, { force: true });
execFileSync("zip", ["-qr", output, "manifest.json", "popup.html", "options.html", "icons", "src", "styles", "-x", "*.DS_Store"]);
console.log(output);
