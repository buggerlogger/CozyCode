import { basename } from "node:path"
import { checkUpdates } from "./updates.js"

export default {
  id: "cozycode",
  setup(ctx) {
    if (/^(?:cozycode|opencode-cli)(?:\.exe)?$/i.test(basename(process.execPath))) {
      void checkUpdates({ compact: true })
        .then(({ message }) => {
          if (message) ctx.ui.toast?.show({ title: "CozyCode update", message, variant: "info", duration: 12000 })
        })
        .catch(() => {})
    }
    ctx.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "cozycode.about",
          title: "About CozyCode",
          group: "CozyCode",
          palette: true,
          slash: { name: "cozycode" },
          run: () =>
            ctx.ui.dialog.alert({
              title: "CozyCode",
              message:
                "Plan changes with /plan followed by your task. Review, edit or decline before switching to Build.\n\nUse /skill-settings to manage skills, /usage to inspect token costs and /rewind to summarize part of a conversation.\n\nUse /verify for configured checks and /updates to check GitHub releases.\n\nAsk for just the answer to skip progress. Name a script explicitly when you want to keep it. Your model, instructions and permissions still apply.",
            }),
        },
      ],
    }))
  },
}
