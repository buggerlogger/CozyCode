import { assistantText, modes, labels } from "./skills.js"
import { selection, turnsOf } from "./rewind.js"
import { usageReport } from "./usage.js"
import { loadCheck } from "./verification.js"
import { checkUpdates, releases, version } from "./updates.js"

const choice = (key, title, options, description) => ({
  type: "string",
  key,
  title,
  required: true,
  custom: false,
  ...(description && { description }),
  options: options.map(([value, label, detail]) => ({ value, label, ...(detail && { description: detail }) })),
})
const edit = (key, title, value, extra) => ({ type: "string", key, title, ...(value && { default: value }), ...extra })
const plain = text =>
  text
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .trim()
    .slice(0, 82)
const onlyWhen = (key, value) => [{ key, op: "eq", value }]
const last = history => history.findLast(m => m.type === "assistant" || m.type === "user")

// Answers are bound to one pending server-generated form and session. Text
// in the conversation (including a model saying "approved") is never a reply.
export async function commands(ctx, turns, skills, rewind) {
  if (!ctx.command?.transform || !ctx.event?.subscribe || !ctx.session.form) return {}
  const handlers = new Map(),
    plans = new Map(),
    requested = new Set()
  const abort = new AbortController()
  const events = ctx.event.subscribe({ types: ["form.replied", "form.cancelled"], signal: abort.signal })
  const show = async (sessionID, title, fields, reply) => {
    const info = await ctx.session.form.create({ sessionID, title, fields, metadata: { source: "cozycode" } })
    if (reply) handlers.set(info.id, { sessionID, reply })
    return info.id
  }
  const notice = (sessionID, title, text) =>
    show(sessionID, title, [choice("close", "CozyCode", [["close", "Close"]], text)])
  async function listen() {
    for await (const { type, data } of events) {
      if (abort.signal.aborted) break
      const handler = handlers.get(data.id)
      if (!handler || handler.sessionID !== data.sessionID) continue
      handlers.delete(data.id)
      if (plans.get(data.sessionID) === data.id) plans.delete(data.sessionID)
      if (type !== "form.replied") continue
      void handler.reply(data.answer).catch(error => {
        if (!abort.signal.aborted)
          void notice(data.sessionID, "Action stopped", error.message || "Try again.").catch(() => {})
      })
    }
  }
  const watching = listen().catch(() => {
    handlers.clear()
  })
  async function cancel(sessionID) {
    const formID = plans.get(sessionID)
    if (!formID) return
    plans.delete(sessionID)
    handlers.delete(formID)
    await ctx.session.form.cancel({ sessionID, formID }).catch(() => {})
  }
  async function review(sessionID) {
    if (plans.has(sessionID)) return true
    const session = await ctx.session.get({ sessionID })
    if (session.agent !== "plan" || session.parentID) return
    const history = await ctx.session.context({ sessionID })
    const proposal = last(history)
    if (proposal?.type !== "assistant" || proposal.error) return
    const text = assistantText([proposal])
    if (!text) return
    const id = await show(
      sessionID,
      "Review plan",
      [
        choice("action", "Next step", [
          ["stay", "Reject and keep planning", "Close without implementing."],
          ["revise", "Request changes", "Send feedback to Plan."],
          ["approve", "Approve and build", "Review and edit before submitting. Normal permissions still apply."],
        ]),
        edit("feedback", "What should change?", "", {
          required: true,
          minLength: 1,
          when: onlyWhen("action", "revise"),
        }),
        edit("plan", "Plan to implement", text, { required: true, minLength: 1, when: onlyWhen("action", "approve") }),
      ],
      async answer => {
        if (answer.action === "stay") return
        const current = await ctx.session.get({ sessionID })
        if (
          current.agent !== "plan" ||
          current.parentID ||
          last(await ctx.session.context({ sessionID }))?.id !== proposal.id
        )
          throw new Error("The plan has changed. Review the latest reply with /plan.")
        if (answer.action === "revise" && answer.feedback?.trim()) {
          requested.add(sessionID)
          await ctx.session.prompt({ sessionID, text: answer.feedback.trim() })
          return
        }
        if (answer.action !== "approve" || !answer.plan?.trim()) return
        await ctx.session.switchAgent({ sessionID, agent: "build" })
        try {
          await ctx.session.prompt({
            sessionID,
            text: "Implement this approved plan, including my edits. Verify the result.\n\n" + answer.plan.trim(),
          })
        } catch (error) {
          await ctx.session.switchAgent({ sessionID, agent: "plan" })
          throw error
        }
      },
    )
    plans.set(sessionID, id)
    return true
  }
  async function chooseSkill(sessionID, filter = "") {
    await skills.init()
    const rows = skills.rows().filter(row => row.id.toLowerCase().includes(filter.toLowerCase()))
    if (!rows.length) return notice(sessionID, "Skill visibility", "No matching skills.")
    const options = rows.map(({ id, mode, tokens }) => [
      id,
      id + "  ·  ~" + tokens + "  ·  " + labels[modes.indexOf(mode)],
    ])
    return show(
      sessionID,
      "Skill visibility",
      [
        choice(
          "id",
          "Skill · largest descriptions first",
          options,
          "Estimated tokens for the full listing. Changes apply to this workspace. Use /skill-settings with part of a name to filter.",
        ),
        choice(
          "mode",
          "Show to the model",
          modes.map((m, i) => [m, labels[i]]),
        ),
      ],
      async ({ id, mode }) => {
        await skills.set(id, mode)
        await notice(
          sessionID,
          "Skill saved",
          id +
            " · " +
            labels[modes.indexOf(mode)] +
            ". New requests use this setting. Previously sent text can remain in the current session.",
        )
      },
    )
  }
  async function chooseRange(sessionID) {
    const history = await ctx.session.context({ sessionID })
    const prompts = turnsOf(history)
    if (!prompts.length) return notice(sessionID, "Rewind", "No active prompts to summarize.")
    const choices = prompts.map((m, i) => [String(i + 1), i + 1 + ". " + (plain(m.text) || "Attached input")])
    return show(
      sessionID,
      "Rewind context",
      [
        choice(
          "direction",
          "Action",
          [
            ["from", "Summarize from the selected prompt", "Keep earlier turns."],
            ["after", "Summarize after the selected turn", "Keep the selected prompt, its reply and earlier turns."],
            ["before", "Summarize before the selected prompt", "Keep the selected prompt and later turns."],
            ["restore", "Restore the original context", "Remove the selective summary. No model call."],
          ],
          "Summarizing uses one model request. It replaces the previous selection and leaves files and history intact.",
        ),
        { ...choice("turn", "Prompt", choices), when: [{ key: "direction", op: "neq", value: "restore" }] },
        edit("focus", "Optional summary focus", "", {
          maxLength: 1000,
          when: [{ key: "direction", op: "neq", value: "restore" }],
        }),
      ],
      async ({ direction, turn, focus }) => {
        if (direction === "restore") {
          await rewind.run(sessionID)
          return notice(sessionID, "Rewind", "Selective summary removed.")
        }
        const range = selection(history, direction, Number(turn))
        const summary = await rewind.run(sessionID, range, focus)
        await notice(sessionID, "Context summarized", summary)
      },
    )
  }
  await ctx.command.transform(editor => {
    function add(name, description, action) {
      editor.add({
        name,
        description,
        execute: async ({ sessionID, prompt }) => {
          await action(sessionID, prompt.text?.trim() || "")
        },
      })
    }
    add("plan", "Plan a task or review the latest plan", async (sessionID, task) => {
      const session = await ctx.session.get({ sessionID })
      if (session.parentID) throw new Error("Start planning in the parent session.")
      if (session.agent !== "plan") await ctx.session.switchAgent({ sessionID, agent: "plan" })
      if (task) {
        requested.add(sessionID)
        await ctx.session.prompt({ sessionID, text: task })
      } else if (session.agent !== "plan" || !(await review(sessionID))) requested.add(sessionID)
    })
    add("skill-settings", "Sort skills by estimated tokens and change visibility [filter]", chooseSkill)
    add("rewind", "Summarize selected turns or restore the original context", chooseRange)
    add("usage", "Inspect recorded tokens and estimated tool context", async sessionID =>
      notice(sessionID, "Token usage", await usageReport(ctx, sessionID)),
    )
    add("verify", "Inspect the completion check for this workspace", async sessionID => {
      const config = await loadCheck(ctx.location.directory)
      const status = turns.get(sessionID)?.lastCheck || "No result this turn"
      return notice(
        sessionID,
        "Completion verification",
        config
          ? [
              status,
              "When · " + config.when,
              "Retry limit · " + config.retries,
              "Timeout · " + config.timeoutMs + " ms",
            ].join("\n")
          : "No check configured. See the verification guide in the CozyCode repository.",
      )
    })
    add("updates", "Check for newer CozyCode releases", async sessionID => {
      const result = await checkUpdates({ force: true })
      return notice(
        sessionID,
        "CozyCode v" + version,
        result.message ||
          (result.disabled
            ? "Update checks are off."
            : result.failed
              ? "GitHub is unavailable."
              : "No newer release found.") +
            "\n" +
            releases,
      )
    })
  })
  return {
    cancel,
    ready(sessionID) {
      // Unattended --agent plan calls have no interactive form client.
      if (requested.delete(sessionID)) return review(sessionID)
    },
    close() {
      abort.abort()
      handlers.clear()
      plans.clear()
      requested.clear()
      return watching
    },
  }
}
