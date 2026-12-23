import fs from "node:fs"
import { summarize } from "./report.mjs"

const data = JSON.parse(fs.readFileSync(new URL("./results.json", import.meta.url), "utf8"))
summarize(data)
const icon = fs.readFileSync(new URL("../assets/cozycode.svg", import.meta.url), "utf8")
const page = fs.readFileSync(new URL("./viewer.template.html", import.meta.url), "utf8")
  .replace("<!--VERSION-->", () => (data.cozyVersion || "0.1.0") + (data.profileCommit ? " candidate " + data.profileCommit.slice(0, 7) : ""))
  .replace("<!--ICON-->", () => icon)
  .replace("<!--DATA-->", () => JSON.stringify(data).replaceAll("<", "\\u003c"))
const target = process.argv[2] ?? "CozyCode-benchmark.html"
fs.writeFileSync(target, page, { flag: "wx" })
console.log("Wrote", target)
