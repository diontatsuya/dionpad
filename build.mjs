import { build } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";

const out = await build({
  entryPoints: ["src/app.js"], bundle: true, minify: true, format: "iife",
  platform: "browser", write: false, logLevel: "info",
});
const js = out.outputFiles[0].text.replaceAll("</script", "<\\/script");
const html = readFileSync("src/index.html", "utf8").replace("/*__BUNDLE__*/", () => js);
writeFileSync("dist/index.html", html);
console.log("dist/index.html", html.length, "bytes");
