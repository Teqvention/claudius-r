#!/usr/bin/env tsx

import { spawn, execSync } from "node:child_process"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { parseArgs } from "node:util"
import * as p from "@clack/prompts"
import pc from "picocolors"

// ─── Config ──────────────────────────────────────────────────────────────────

const OWNER = "Teqvention"
const REPO = "user-flow"

const SENTINELS = {
  issueComplete: "<promise>ISSUE_COMPLETE</promise>",
  allComplete: "<promise>COMPLETE</promise>",
} as const

const LABELS = {
  todo: "todo",
  inProgress: "in-progress",
  inReview: "in-review",
  done: "done",
} as const

const RALPH_DIR = import.meta.dirname
const PROMPT_DIR = join(RALPH_DIR, "prompt")
const LOGS_DIR = join(RALPH_DIR, "logs")
const PROGRESS_PATH = join(process.cwd(), "progress.txt")
const RATE_LIMIT_RETRY_MS = 5 * 60 * 60 * 1000 // 5 hour fallback

// ─── CLI ─────────────────────────────────────────────────────────────────────

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    auto: { type: "boolean", short: "a", default: false },
    review: { type: "boolean", short: "r", default: false },
  },
})

const autoMode = values.auto!
const reviewOnly = values.review!
const iterations = reviewOnly ? 1 : Number(positionals[0])
const issueId = reviewOnly ? positionals[0] : positionals[1]

if (!reviewOnly && (!iterations || iterations < 1)) {
  console.error("Usage: pnpm ralph [-a|--auto] <iterations> [prd_id]")
  console.error("       pnpm ralph -r [prd_id]")
  process.exit(1)
}

// ─── Template engine ─────────────────────────────────────────────────────────

function load(path: string): string {
  try {
    return readFileSync(path, "utf-8")
  } catch {
    return ""
  }
}

function hydrate(tpl: string, vars: Record<string, string>): string {
  return Object.entries(vars).reduce(
    (out, [k, v]) => out.replaceAll(`{{${k}}}`, v),
    tpl
  )
}

function buildVars(issueId?: string): Record<string, string> {
  const progress = load(PROGRESS_PATH)
  return {
    BRAIN: load(join(PROMPT_DIR, "brain.md")),
    PROGRESS: progress ? `<progress>\n${progress}\n</progress>` : "",
    OWNER,
    REPO,
    ISSUE_REF: issueId
      ? `Reference GitHub issue #${issueId} — this is the PRD with context.`
      : "",
    LABEL_TODO: LABELS.todo,
    LABEL_IN_PROGRESS: LABELS.inProgress,
    LABEL_IN_REVIEW: LABELS.inReview,
    LABEL_DONE: LABELS.done,
    ISSUE_COMPLETE_SENTINEL: SENTINELS.issueComplete,
    ALL_COMPLETE_SENTINEL: SENTINELS.allComplete,
  }
}

// ─── Logging ─────────────────────────────────────────────────────────────────

function writeLog(iteration: number, phase: string, output: string) {
  mkdirSync(LOGS_DIR, { recursive: true })
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-")
  const filename = `${timestamp}_iter${iteration}_${phase}.md`
  writeFileSync(join(LOGS_DIR, filename), output)
}

// ─── Rate limit handling ─────────────────────────────────────────────────────

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

class RateLimitError extends Error {
  constructor(public resetsAt: number) {
    super("Rate limit hit")
  }
}

// ─── Agent runner ────────────────────────────────────────────────────────────

type TaskLog = ReturnType<typeof p.taskLog>
type AgentResult = { output: string; messages: string[] }

function runAgent(prompt: string, log: TaskLog): Promise<AgentResult> {
  const cols = process.stdout.columns || 80
  const maxLen = cols - 6

  return new Promise<AgentResult>((res, rej) => {
    const proc = spawn(
      "claude",
      [
        "--print",
        "--dangerously-skip-permissions",
        "--output-format", "stream-json",
        "--verbose",
        "--include-partial-messages",
      ],
      { stdio: ["pipe", "pipe", "inherit"] }
    )

    proc.stdin.write(prompt)
    proc.stdin.end()

    let fullText = ""
    let lineBuf = ""
    let jsonBuf = ""
    let rateLimitResetsAt = 0
    let pendingLines: string[] = []
    const persistentMessages: string[] = []

    proc.stdout.on("data", (chunk: Buffer) => {
      jsonBuf += chunk.toString()
      const lines = jsonBuf.split("\n")
      jsonBuf = lines.pop()!

      for (const raw of lines) {
        if (!raw.trim()) continue
        try {
          const msg = JSON.parse(raw)

          // Text deltas — accumulate
          if (msg.type === "stream_event" && msg.event?.type === "content_block_delta") {
            const text = msg.event.delta?.text
            if (text) {
              fullText += text
              lineBuf += text
              const parts = lineBuf.split("\n")
              lineBuf = parts.pop()!
              for (const line of parts) {
                const trimmed = line.trimEnd()
                if (trimmed) pendingLines.push(trimmed)
              }
            }
          }

          // Text block finished — store for post-run display
          if (msg.type === "stream_event" && msg.event?.type === "content_block_stop") {
            if (lineBuf.trim()) {
              pendingLines.push(lineBuf.trimEnd())
              lineBuf = ""
            }
            if (pendingLines.length > 0) {
              const combined = pendingLines.join("\n").trim()
              if (combined) {
                persistentMessages.push(combined)
                // Only show in viewport if it's a substantial status update
                const preview = combined.replace(/[#*`]/g, "").split("\n").find(l => l.trim()) || ""
                if (preview.length > 30) {
                  log.message(pc.white(preview.slice(0, maxLen)))
                }
              }
              pendingLines = []
            }
          }

          // Tool use — only show if it has meaningful detail
          if (msg.type === "stream_event" && msg.event?.type === "content_block_start") {
            const block = msg.event.content_block
            if (block?.type === "tool_use") {
              const input = block.input || {}
              const detail =
                input.file_path || input.pattern || input.command?.slice(0, 50) ||
                input.query?.slice(0, 50) || ""
              if (detail) {
                log.message(pc.dim(`${block.name} ${detail}`.slice(0, maxLen)))
              }
            }
          }

          // Full assistant messages
          if (msg.type === "assistant" && msg.message?.content) {
            for (const block of msg.message.content) {
              if (block.type === "text" && block.text) {
                fullText = block.text
              }
            }
          }

          // Rate limit detection
          if (msg.type === "rate_limit_event") {
            const info = msg.rate_limit_info
            if (info?.status !== "allowed") {
              rateLimitResetsAt = info?.resetsAt || 0
            }
          }

          // Final result text (fallback)
          if (msg.type === "result" && msg.result) {
            if (!fullText) fullText = msg.result
          }
        } catch {}
      }
    })

    proc.on("error", rej)
    proc.on("close", (code) => {
      if (lineBuf.trim()) log.message(lineBuf.trimEnd().slice(0, maxLen))

      // Rate limit — agent exited because it couldn't make API calls
      if (rateLimitResetsAt && code !== 0) {
        return rej(new RateLimitError(rateLimitResetsAt))
      }

      code === 0
        ? res({ output: fullText, messages: persistentMessages })
        : rej(new Error(`Agent exited with code ${code}`))
    })
  })
}

// ─── Rate-limited agent runner (auto mode) ───────────────────────────────────

async function runAgentWithRetry(
  prompt: string,
  log: TaskLog,
  phase: string
): Promise<AgentResult> {
  while (true) {
    try {
      return await runAgent(prompt, log)
    } catch (e) {
      if (!(e instanceof RateLimitError) || !autoMode) throw e

      const now = Date.now()
      const resetsAtMs = e.resetsAt * 1000
      const waitMs = resetsAtMs > now
        ? resetsAtMs - now + 5000 // 5s buffer
        : RATE_LIMIT_RETRY_MS

      const waitMin = Math.ceil(waitMs / 60000)
      log.message(pc.yellow(`Rate limit hit — sleeping ${waitMin}m until reset...`))
      p.log.warn(
        `Rate limit hit during ${phase}. Retrying in ${pc.cyan(`${waitMin}m`)} ` +
        `(${new Date(now + waitMs).toLocaleTimeString()})`
      )

      await sleep(waitMs)
      log.message(pc.green("Retrying..."))
    }
  }
}

// ─── Result parsing ──────────────────────────────────────────────────────────

function parseCommit(output: string): string | undefined {
  const match = output.match(/(?:feat|fix|refactor|chore|docs):\s*.+/i)
  return match?.[0]?.slice(0, 80)
}

function parseSection(output: string, heading: string): string {
  const regex = new RegExp(`## ${heading}\\n([\\s\\S]*?)(?=\\n## |\\n<promise>|\\n<review>|$)`)
  const match = output.match(regex)
  if (!match) return ""
  return match[1].trim()
}

function showAgentMessages(messages: string[]) {
  for (const msg of messages) {
    // Skip summary/verify — shown via showSummary
    if (msg.includes("## Summary") || msg.includes("## Verify")) continue
    // Only show substantial messages (>80 chars, likely a real status update)
    const clean = msg.replace(/\*\*/g, "").replace(/^#+\s*/gm, "").trim()
    if (clean.length > 80) {
      // Truncate to first 2 lines
      const lines = clean.split("\n").filter(l => l.trim()).slice(0, 2)
      p.log.message(lines.join("\n"))
    }
  }
}

function showSummary(output: string, phase: string) {
  const summary = parseSection(output, "Summary")
  const verify = parseSection(output, "Verify")

  if (summary) {
    p.box(summary, `${phase} Summary`)
  }
  if (verify) {
    p.box(verify, "Verify")
  }
}

function runChecks(): string {
  const agentResults: string[] = []
  const lines: string[] = []
  const names = ["typecheck", "lint", "test", "db schema", "git tree"]

  // Initialize all as pending
  for (const name of names) lines.push(pc.dim(`·  ${name}`))

  let lastHeight = 0

  function render() {
    // Move cursor up to clear previous box, then redraw
    if (lastHeight > 0) {
      process.stdout.write(`\x1b[${lastHeight}A\x1b[0J`)
    }
    const content = lines.join("\n")
    // Manually build the box to count lines
    const cols = Math.min(process.stdout.columns || 80, 90)
    const inner = cols - 4
    const top = `┌─Checks${"─".repeat(Math.max(0, inner - 6))}┐`
    const bot = `└${"─".repeat(inner)}┘`
    const body = lines.map(l => {
      // Strip ANSI for length calculation
      const stripped = l.replace(/\x1b\[[0-9;]*m/g, "")
      const pad = Math.max(0, inner - stripped.length)
      return `│ ${l}${" ".repeat(pad)}│`
    })
    const output = [top, ...body, bot].join("\n")
    lastHeight = body.length + 2
    process.stdout.write(output + "\n")
  }

  render()

  // Feedback loops
  const cmds = ["pnpm typecheck", "pnpm lint", "pnpm test"]
  for (let i = 0; i < 3; i++) {
    lines[i] = pc.cyan(`◌  ${names[i]}`)
    render()

    try {
      const out = execSync(cmds[i], { encoding: "utf-8", stdio: ["pipe", "pipe", "pipe"] })
      const warnings = (out.match(/warning/gi) || []).length
      agentResults.push(`## ${names[i]}\nPASS`)
      lines[i] = warnings > 0
        ? pc.yellow(`!  ${names[i]}  ${warnings} warning${warnings > 1 ? "s" : ""}`)
        : pc.dim(`✓  ${names[i]}`)
    } catch (e: any) {
      const out = (e.stdout || "") + (e.stderr || "")
      const errors = (out.match(/error/gi) || []).length || 1
      const warnings = (out.match(/warning/gi) || []).length
      agentResults.push(`## ${names[i]}\nFAIL\n${out.slice(-2000)}`)
      const parts = [`✗  ${names[i]}  ${errors} error${errors > 1 ? "s" : ""}`]
      if (warnings > 0) parts[0] += `  ${warnings} warning${warnings > 1 ? "s" : ""}`
      lines[i] = pc.red(parts[0])
    }
    render()
  }

  // DB migration check
  lines[3] = pc.cyan("◌  db schema")
  render()
  try {
    const diff = execSync("git diff HEAD~1 --name-only", {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    })
    if (diff.includes("lib/db/") && diff.includes("-schema.ts")) {
      agentResults.push(
        "## db\nSchema files changed in last commit. " +
        "Ensure `pnpm db:generate` and `pnpm db:push` were run."
      )
      lines[3] = pc.yellow("!  db schema  migrations needed")
    } else {
      lines[3] = pc.dim("✓  db schema")
    }
  } catch {
    lines[3] = pc.dim("✓  db schema")
  }
  render()

  // Dirty tree check
  lines[4] = pc.cyan("◌  git tree")
  render()
  try {
    const status = execSync("git status --short", {
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    })
    const dirty = status
      .split("\n")
      .filter((l) => l.trim() && !l.includes("progress.txt"))
    if (dirty.length > 0) {
      const count = dirty.length
      agentResults.push(`## dirty tree\nUncommitted changes:\n${dirty.join("\n")}`)
      lines[4] = pc.red(`✗  git tree  ${count} uncommitted file${count > 1 ? "s" : ""}`)
    } else {
      lines[4] = pc.dim("✓  git tree")
    }
  } catch {
    lines[4] = pc.dim("✓  git tree")
  }
  render()

  return agentResults.join("\n\n")
}

function formatTime(ms: number): string {
  const s = Math.floor(ms / 1000)
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`
}

// ─── Main ────────────────────────────────────────────────────────────────────

async function main() {
  const implementTpl = load(join(PROMPT_DIR, "implement.md"))
  const reviewTpl = load(join(PROMPT_DIR, "review.md"))

  const mode = reviewOnly ? pc.yellow("review only") : autoMode ? pc.green("auto (AFK)") : pc.dim("manual (HITL)")

  p.intro(pc.bgCyan(pc.black(" ralph ")))
  p.box(
    [
      `Issue:       ${issueId ? pc.cyan(`#${issueId}`) : pc.dim("auto")}`,
      ...(reviewOnly ? [] : [`Iterations:  ${pc.cyan(`${iterations}`)}`]),
      `Mode:        ${mode}`,
      `Logs:        ${pc.dim("." + LOGS_DIR.slice(process.cwd().length).replace(/\\/g, "/"))}`,
    ].join("\n"),
    "Config"
  )

  // ── Review-only mode ─────────────────────────────────────────────────
  if (reviewOnly) {
    const vars = buildVars(issueId)

    const checksOutput = runChecks()
    const reviewVars = { ...vars, CHECKS: `<checks>\n${checksOutput}\n</checks>` }

    const reviewLog = p.taskLog({
      title: pc.yellow("review") + pc.dim(" — checking..."),
      limit: 5,
    })
    const reviewStart = Date.now()

    let result: AgentResult
    try {
      result = await runAgentWithRetry(hydrate(reviewTpl, reviewVars), reviewLog, "review")
    } catch (e) {
      reviewLog.error(pc.red("review failed"))
      p.log.error(String(e))
      process.exit(1)
    }

    const reviewTime = formatTime(Date.now() - reviewStart)
    writeLog(1, "review", result.output)

    if (result.output.includes("<review>NEEDS_FIXES</review>")) {
      reviewLog.success(pc.yellow("review: fixed bugs") + pc.dim(` (${reviewTime})`))
    } else {
      reviewLog.success(pc.green("review: approved") + pc.dim(` (${reviewTime})`))
    }
    showAgentMessages(result.messages)
    showSummary(result.output, "Review")

    p.outro(pc.green("Review complete."))
    process.exit(0)
  }

  for (let i = 1; i <= iterations; i++) {
    p.log.step(pc.bold(`Iteration ${i}/${iterations}`))
    const vars = buildVars(issueId)

    // ── Implement ────────────────────────────────────────────────────────
    const implLog = p.taskLog({
      title: pc.cyan("implement") + pc.dim(" — working..."),
      limit: 5,
    })
    const implStart = Date.now()

    let implResult: AgentResult
    try {
      implResult = await runAgentWithRetry(hydrate(implementTpl, vars), implLog, "implement")
    } catch (e) {
      implLog.error(pc.red("implement failed"))
      p.log.error(String(e))
      process.exit(1)
    }

    const implTime = formatTime(Date.now() - implStart)
    writeLog(i, "implement", implResult.output)

    implLog.success(
      pc.green("implement complete") + pc.dim(` (${implTime})`)
    )
    showAgentMessages(implResult.messages)
    showSummary(implResult.output, "Implement")

    // ── All done? ────────────────────────────────────────────────────────
    if (implResult.output.includes(SENTINELS.allComplete)) {
      p.outro(pc.green("All issues complete."))
      process.exit(0)
    }

    // ── HITL after implement ─────────────────────────────────────────────
    const hasIssueComplete = implResult.output.includes(SENTINELS.issueComplete)
    let action: string | symbol = "review"

    if (!autoMode) {
      action = await p.select({
        message: hasIssueComplete
          ? "Issue complete. Next?"
          : "Iteration done (no sentinel). Next?",
        options: [
          { value: "review", label: "Continue to review", hint: "verify + refactor" },
          { value: "skip", label: "Skip review", hint: "next iteration" },
          { value: "stop", label: "Stop" },
        ],
      })

      if (p.isCancel(action) || action === "stop") {
        p.outro("Stopped.")
        process.exit(0)
      }
    } else {
      p.log.info(pc.dim("Auto mode — proceeding to review"))
    }

    // ── Review ─────────────────────────────────────────────────────────
    if (action === "review") {
      p.log.step(pc.bold("Checks"))
      const checksOutput = runChecks()
      const reviewVars = { ...vars, CHECKS: `<checks>\n${checksOutput}\n</checks>` }

      const reviewLog = p.taskLog({
        title: pc.yellow("review") + pc.dim(" — checking..."),
        limit: 5,
      })
      const reviewStart = Date.now()

      let reviewResult: AgentResult
      try {
        reviewResult = await runAgentWithRetry(hydrate(reviewTpl, reviewVars), reviewLog, "review")
      } catch (e) {
        reviewLog.error(pc.red("review failed"))
        p.log.error(String(e))
        process.exit(1)
      }

      const reviewTime = formatTime(Date.now() - reviewStart)
      writeLog(i, "review", reviewResult.output)

      if (reviewResult.output.includes("<review>NEEDS_FIXES</review>")) {
        reviewLog.success(
          pc.yellow("review: fixed bugs") + pc.dim(` (${reviewTime})`)
        )
      } else {
        reviewLog.success(
          pc.green("review: approved") + pc.dim(` (${reviewTime})`)
        )
      }
      showAgentMessages(reviewResult.messages)
      showSummary(reviewResult.output, "Review")
    }

    // ── HITL before next iteration ─────────────────────────────────────
    if (i < iterations && !autoMode) {
      const cont = await p.confirm({
        message: "Continue to next iteration?",
      })
      if (p.isCancel(cont) || !cont) {
        p.outro("Stopped.")
        process.exit(0)
      }
    }
  }

  p.outro(pc.green(`Completed ${iterations} iteration${iterations > 1 ? "s" : ""}.`))
}

main().catch((e) => {
  p.log.error(String(e))
  process.exit(1)
})
