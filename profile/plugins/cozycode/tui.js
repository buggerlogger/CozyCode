export default {
  id: "cozycode",
  setup(ctx) {
    ctx.keymap.layer(() => ({
      mode: "global",
      commands: [{
        id: "cozycode.about",
        title: "About CozyCode",
        group: "CozyCode",
        palette: true,
        slash: { name: "cozycode" },
        run: () => ctx.ui.dialog.alert({
          title: "CozyCode",
          message: "Use CozyCode for changes and Plan for read-only exploration.\n\nCozyCode groups independent reads and shows progress as it works. Ask for just the answer to skip updates.\n\nLarge personal skill collections use a compact index. Ask for a skill by ID to load its instructions.\n\nFor a reusable script, ask for the file directly. Obvious one-use helpers get a reminder to use a direct tool instead.\n\nYour selected model, project instructions and permissions still apply.",
        }),
      }],
    }))
  },
}
