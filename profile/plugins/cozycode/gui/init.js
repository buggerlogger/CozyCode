const plugin = require("@opencode/plugin")

module.exports = plugin.defineWindow((ctx) => {
  const title = "CozyCode"
  const show = () => ctx.GetService("Dialog").AlertAsync({
    title,
    body: "Use CozyCode for changes and Plan for read-only exploration.\n\nCozyCode groups independent reads and shows progress as it works. Ask for just the answer to skip updates.\n\nLarge personal skill collections use a compact index. Ask for a skill by ID to load its instructions.\n\nFor a reusable script, ask for the file directly. Obvious one-use helpers get a reminder to use a direct tool instead.\n\nYour selected model, project instructions and permissions still apply.",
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
