const plugin = require("@opencode/plugin")

module.exports = plugin.defineWindow((ctx) => {
  const title = "CozyCode"
  const show = () => ctx.GetService("Dialog").AlertAsync({
    title,
    body: "Plan changes with /plan followed by your task. Review, edit or decline before switching to Build.\n\nUse /skill-settings to manage skills, /usage to inspect token costs and /rewind to summarize part of a conversation.\n\nUse /verify for configured checks and /updates to check GitHub releases.\n\nBuild reports findings and skipped retries. Quote full paths with spaces. Three skipped lookups of the same missing path stop that turn. Ask for just the answer to skip progress. Normal permissions apply.",
    okLabel: "Got it",
  })
  ctx.AddTitlebarItem({
    id: "cozycode",
    alwaysInTitlebar: true,
    show: () => ({ icon: "code", label: title, title: "About CozyCode" }),
    run: show,
  })
  ctx.AddCommand({
    id: "about",
    title: "About CozyCode",
    description: "See tool, skill and file handling preferences",
    group: title,
    slash: { name: "cozycode" },
    run: show,
  })
})
