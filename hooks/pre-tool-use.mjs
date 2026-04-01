// .claude/hooks/pre-tool-use.mjs

import { createInterface } from "node:readline";

const input = JSON.parse(
  await new Promise((resolve) => {
    let data = "";
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => resolve(data));
  }),
);

const { tool_name, tool_input } = input;
const command = tool_input?.command ?? "";

const DANGEROUS = [
  "db:push",
  "db:migrate",
  "drizzle-kit push",
  "drizzle-kit migrate",
];
const isDangerous = DANGEROUS.some((cmd) => command.includes(cmd));

if (tool_name !== "bash" || !isDangerous) process.exit(0);

// Print to stderr so Claude sees it, prompt on stdout
process.stderr.write(`\n⚠️  Agent wants to run: ${command}\nProceed? (y/n): `);

const rl = createInterface({ input: process.stdin, output: process.stdout });
const answer = await new Promise((resolve) => rl.question("", resolve));
rl.close();

if (answer.toLowerCase() !== "y") {
  process.stderr.write("Cancelled.\n");
  process.exit(1); // exit 1 blocks the agent from running the command
}
