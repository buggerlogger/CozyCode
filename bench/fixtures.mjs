// Every provider sees only synthetic workspace contents. No generated code is executed.
const lookup = {
  id: "lookup",
  prompt: "Which release label does the stable channel use? Check the repository, start your final answer with the exact label and cite the relative source path. Leave the files unchanged. Use relative paths.",
  files: {
    "README.md": "Channel settings are in config. The archive is historical.\n",
    "config/channels.json": '{\n  "stable": "CRANE-731",\n  "preview": "MARTEN-408"\n}\n',
    "archive/channels.json": '{"stable":"ROOK-302","preview":"MARTEN-104"}\n',
  },
  answer: text => text.match(/\b[A-Z]+-\d{3}\b/)?.[0] === "CRANE-731" && /\bconfig[\\/]channels\.json\b/.test(text),
}

const routes = 'export const ready = "/v1/ready"\nexport const live = "/v1/live"\n'
const edit = {
  id: "edit",
  prompt: "Update the readiness route in src/routes.ts to match docs/endpoints.md. Read both files first. Preserve every other byte, then read back the change. Include the new path in your final answer. Use relative paths.",
  files: {
    "src/routes.ts": routes,
    "docs/endpoints.md": "# Probe endpoints\nReadiness is served at /health/ready.\nLiveness stays at /v1/live.\n",
    "README.md": "Use the endpoint contract under docs.\n",
  },
  target: "src/routes.ts",
  expected: routes.replace("/v1/ready", "/health/ready"),
  answer: text => text.includes("/health/ready"),
}

export const tasks = [lookup, edit]
export const suites = ["clean", "catalog"]

// A deliberately large, unrelated personal catalog. This is a stress case,
// not an estimate of how many skills a typical installation has.
export function skills(suite) {
  if (suite === "clean") return []
  if (suite !== "catalog") throw Error("Unknown suite")
  const topics = ["typography", "lithography", "layout", "photography", "illustration", "lettering",
    "proofreading", "binding", "collage", "engraving", "watercolor", "portraiture"]
  const products = ["magazine", "postcard", "poster", "brochure", "book", "exhibition"]
  return products.flatMap(product => topics.map(topic => {
    const id = product + "-" + topic
    const description = "Use this guide for " + product + " projects involving " + topic +
      ". Collect the publication brief and examples of the intended style. Review the audience, format, material and production budget. Prepare a small sample and compare two treatments under realistic lighting. " +
      "Check legibility, color contrast and print margins. Record the selected treatment and any production constraints for the art director."
    return { id, description }
  }))
}
