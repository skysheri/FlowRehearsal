import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

const read = (file) => readFileSync(file, "utf8");
const { outputFiles } = await build({
  entryPoints: ["web/app.js"],
  bundle: true,
  minify: true,
  write: false,
  target: "es2022",
  loader: { ".svg": "text" },
  legalComments: "none",
});
const js = outputFiles[0].text;
const hash = createHash("sha256").update(js).digest("base64");
const inter = "node_modules/@fontsource-variable/inter/";
const css =
  ["latin", "cyrillic"]
    .map((subset) => {
      const file = readFileSync(inter + "files/inter-" + subset + "-wght-normal.woff2").toString(
        "base64",
      );
      return (
        "@font-face{font-family:Inter;src:url(data:font/woff2;base64," +
        file +
        ") format('woff2');font-weight:100 900;font-display:swap;" +
        (subset === "cyrillic" ? "unicode-range:U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116;" : "") +
        "}"
      );
    })
    .join("") + read("web/style.css");
const html = read("web/index.html")
  .replace("__ICON__", encodeURIComponent(read("web/mark.svg")))
  .replace("__HASH__", hash)
  .replace("/*CSS*/", () => css)
  .replace(/<script>\s*\/\*JS\*\/\s*<\/script>/, () => "<script>" + js + "</script>");
const notices = ["LICENSE", inter + "LICENSE", "node_modules/lucide/LICENSE"]
  .map(read)
  .join("\n\n");
mkdirSync("dist", { recursive: true });
const standalone = html + "\n<!--\n" + notices.replaceAll("--", "–") + "\n-->\n";
writeFileSync("dist/FlowRehearsal-offline.html", standalone);
writeFileSync("dist/index.html", standalone.replace("<body>", '<body data-view="live">'));
